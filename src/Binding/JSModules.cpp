/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSModules.h"
#include "Binding/JSModuleLoader.h"
#include "Binding/TypeScript.h"

#include <stdio.h>
#include <stdlib.h>
#include <stdbool.h>
#include <string.h>
#include <unistd.h>
#include <dlfcn.h>
#include <sys/types.h>

#include <algorithm>

#include <json/json.h>
#include "Binding/JSApi.h"
#include <nl_timers_next.h>

#include "Binding/NidiumJS.h"
#include "Binding/JSUtils.h"
#include "Binding/ThreadLocalContext.h"
#include "IO/Stream.h"

#ifdef NIDIUM_PRODUCT_FRONTEND
#include "Frontend/NML.h"
#endif

#define NIDIUM_MODULES_PATHS_COUNT 2
#define NIDIUM_MODULES_EXTENSION_COUNT 9

using Nidium::IO::Stream;
using Nidium::Core::Path;
using Nidium::Core::PtrAutoDelete;

namespace Nidium {
namespace Binding {

typedef bool (*register_module_t)(v8::Isolate *cx, v8::Local<v8::Object> exports);
static const char *extensions[] = { NULL, ".js", ".ts", ".mts", ".tsx", DSO_EXTENSION, ".json", ".nc", ".nts" };
// {{{ Preamble
#define DPRINT(...) (void)0

static bool nidium_modules_require(v8::Isolate *cx, JSCallArgs &args);

/* module.exports of the scope of a JS module, undefined when a script replaced "module" */
static bool ModuleExports(v8::Isolate *cx,
                          v8::Local<v8::Object> scope,
                          v8::Local<v8::Value> *out)
{
    v8::Local<v8::Value> module;

    *out = v8::Undefined(cx);

    if (!JSUtils::GetProperty(cx, scope, "module", &module)) {
        return false;
    }

    /* A script can replace "module" by anything */
    if (!module->IsObject()) {
        return true;
    }

    return JSUtils::GetProperty(cx, module.As<v8::Object>(), "exports", out);
}

/*
    Whether a file gives another value to the |module| it was given, as
    "module = 5" does. One that declares its own (const module = ...) doesn't.
*/
static bool ReplacesModule(const char *source, size_t len)
{
    static const std::string_view kName("module");
    std::string_view code(source, len);

    auto isWord = [](char c) {
        return isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '$';
    };
    auto isSpace = [](char c) {
        return c == ' ' || c == '\t' || c == '\n' || c == '\r';
    };

    for (size_t at = code.find(kName); at != std::string_view::npos;
         at        = code.find(kName, at + kName.size())) {
        size_t end = at + kName.size();

        while (end < len && isSpace(code[end])) end++;

        if (end >= len || code[end] != '='
            || (end + 1 < len && (code[end + 1] == '=' || code[end + 1] == '>'))
            || (at > 0 && (isWord(code[at - 1]) || code[at - 1] == '.'))) {
            continue;
        }

        size_t before = at;

        while (before > 0 && isSpace(code[before - 1])) before--;

        std::string_view head = code.substr(0, before);
        bool declared         = false;

        for (std::string_view keyword : { "const", "let", "var" }) {
            size_t start = head.size() - std::min(head.size(), keyword.size());

            if (before != at && head.substr(start) == keyword
                && (start == 0 || !isWord(head[start - 1]))) {
                declared = true;
            }
        }

        if (!declared) {
            return true;
        }
    }

    return false;
}

/*
    Runs a CommonJS file : a function whose arguments are what |scope| has
    (require, exports and module), so that the engine knows what every other
    name is. The ones that can't be such a function see |scope| as with()
    shows it, as every file did until 2026-12-22 : the ones that replace
    |module| (what they export is read from there), and the ones that declare
    one of the three names at their top level (a SyntaxError for an argument).
*/
static bool RunCommonJS(v8::Isolate *cx,
                        const char *path,
                        const char *source,
                        size_t len,
                        v8::Local<v8::Object> scope)
{
    static const char *const kNames[] = { "require", "exports", "module" };
    v8::Local<v8::Value> args[3];
    v8::Local<v8::Function> fn;
    v8::Local<v8::Value> rval;

    if (!ReplacesModule(source, len)) {
        v8::TryCatch tc(cx);

        fn = JSUtils::CompileFunction(cx, path, source, len,
                                      v8::Local<v8::Object>(), 1, true,
                                      { kNames[0], kNames[1], kNames[2] });
    }

    if (fn.IsEmpty()) {
        /* What isn't valid throws its SyntaxError here */
        fn = JSUtils::CompileFunction(cx, path, source, len, scope, 1, true);

        return !fn.IsEmpty()
               && JSUtils::CallFunctionValue(cx, scope, fn, JSCallValues(),
                                             &rval);
    }

    for (int i = 0; i < 3; i++) {
        if (!JSUtils::GetProperty(cx, scope, kNames[i], &args[i])) {
            return false;
        }
    }

    return JSUtils::CallFunctionValue(cx, scope, fn, args, &rval);
}
// }}}

// {{{ JSModule
JSModule::JSModule(v8::Isolate *cx,
                   JSModules *modules,
                   JSModule *parent,
                   const char *name)
    : m_AbsoluteDir(nullptr), m_FilePath(nullptr), m_Name(strdup(name)),
      m_ModuleType(JSModule::kModuleType_None), m_Cached(false),
      m_Parent(parent), m_Modules(modules), m_Cx(cx)
{
}

/*
    A function has no place for a pointer : it's given the number of its
    module, which JSModules::byId() finds again
*/
v8::Local<v8::Function> JSModule::newRequire()
{
    v8::Local<v8::Function> fun;

    if (m_Id < 0) {
        m_Id = m_Modules->own(this);
    }

    if (!v8::Function::New(m_Cx->GetCurrentContext(),
                           JSNativeCall<nidium_modules_require>,
                           v8::Integer::New(m_Cx, m_Id), 1)
             .ToLocal(&fun)) {
        return v8::Local<v8::Function>();
    }

    fun->SetName(JSUtils::Name(m_Cx, "require"));

    return fun;
}

bool JSModule::initMain()
{
    free(m_Name);
    m_Name = strdup("__MAIN__");

    v8::HandleScope scope(m_Cx);
    v8::Local<v8::Object> global  = m_Cx->GetCurrentContext()->Global();
    v8::Local<v8::Function> fun   = this->newRequire();

    if (fun.IsEmpty()) {
        return false;
    }

    // Main module is not a real module, thus no exports
    return JSUtils::SetProperty(m_Cx, global, "require", fun);
}

bool JSModule::init()
{
    if (!m_Name || !m_Parent || strlen(m_Name) == 0) return false;
    DPRINT("JSModule init name = %s", m_Name);

    if (!this->findModulePath()) {
        // Module not found
        return false;
    }

    DPRINT("filepath = %s", m_FilePath->path());
    DPRINT("name = %s", m_Name);

    DPRINT("absolute dir for %s", m_AbsoluteDir);

    return true;
}

bool JSModule::initNative()
{
    v8::HandleScope scope(m_Cx);
    v8::Local<v8::Object> exports = JSUtils::NewObject(m_Cx);

    if (exports.IsEmpty()) {
        return false;
    }

    m_DLModule = dlopen(m_FilePath->path(), RTLD_LAZY);
    if (!m_DLModule) {
        ndm_logf(NDM_LOG_ERROR, "JSModule", "Failed to open module : %s\n", dlerror());
        return false;
    }

    register_module_t registerModule = reinterpret_cast<register_module_t>(
        dlsym(m_DLModule, "__NidiumRegisterModule"));
    if (registerModule && !registerModule(m_Cx, exports)) {
        ndm_logf(NDM_LOG_ERROR, "JSModule", "Failed to register module\n");
        return false;
    }

    m_Exports.Reset(m_Cx, exports);

    return true;
}

bool JSModule::initNativeEmbedded()
{
    JSModules::EmbeddedCallback registerCallback
        = JSModules::FindEmbedded(m_Name);

    v8::HandleScope scope(m_Cx);
    /* One of nidium, or one linked into the application (the object import and nativeModule() give) */
    v8::Local<v8::Object> obj = registerCallback
                                    ? registerCallback(m_Cx)
                                    : JSModuleLoader::MakeLinked(m_Cx, m_Name);
    if (obj.IsEmpty()) return false;

    m_Exports.Reset(m_Cx, obj);

    return true;
}

bool JSModule::initJS()
{
    v8::HandleScope scope(m_Cx);
    /* What the code of the module finds before the global object */
    v8::Local<v8::Object> gbl     = JSUtils::NewObject(m_Cx);
    v8::Local<v8::Object> exports = JSUtils::NewObject(m_Cx);
    v8::Local<v8::Object> module  = JSUtils::NewObject(m_Cx);
    v8::Local<v8::Function> fun   = this->newRequire();
    v8::Local<v8::String> id      = JSUtils::NewString(m_Cx, m_Name);

    if (gbl.IsEmpty() || exports.IsEmpty() || module.IsEmpty() || fun.IsEmpty()
        || id.IsEmpty()) {
        return false;
    }

    if (!JSUtils::SetProperty(m_Cx, gbl, "require", fun)
        || !JSUtils::SetProperty(m_Cx, gbl, "exports", exports)
        || !JSUtils::SetProperty(m_Cx, gbl, "module", module)
        || !JSUtils::SetProperty(m_Cx, module, "id", id)
        || !JSUtils::SetProperty(m_Cx, module, "exports", exports)) {
        return false;
    }

    m_Exports.Reset(m_Cx, gbl);

    return true;
}

bool JSModule::require(const char *name, v8::Local<v8::Value> *out)
{
    v8::Isolate *cx = m_Cx;
    JSModule *cmodule;
    bool isMain = this == m_Modules->m_Main;
    /*
        What the resolution depends on : the directory of the application,
        the file require() was called from (the main module is the one of
        every script loaded without require()) or the module, and the name
    */
    const char *cwd = Path::GetCwd();
    char *filename  = isMain ? JSUtils::CurrentJSCaller(cx) : nullptr;
    std::string key = cwd ? cwd : "";

    key += '\n';
    if (isMain) {
        key += filename ? filename : "";
    } else {
        key += std::to_string(m_Id);
    }
    key += '\n';
    key += name;

    *out = v8::Undefined(cx);

    JSModule *cached = nullptr;
    auto resolved    = m_Modules->m_Resolved.find(key);

    if (resolved != m_Modules->m_Resolved.end()) {
        free(filename);
        cached  = resolved->second;
        cmodule = cached;
    } else {
        // require() have been called from the main module
        if (isMain) {
            // The main module is attached to all the script loaded without
            // require(), so here we need to find out the real path & name of
            // the caller to know where to look for the module
            delete m_FilePath;
            m_FilePath = nullptr;
            free(m_AbsoluteDir);

            if (filename) {
                m_FilePath    = new Path(filename, true);
                m_AbsoluteDir = strdup(m_FilePath->dir() ? m_FilePath->dir()
                                                          : Path::GetCwd());
                free(filename);
            } else {
                m_AbsoluteDir = strdup(Path::GetCwd());
                DPRINT("Global scope loading");
            }
        } else {
            DPRINT("Module scope loading");
        }

        DPRINT("[JSModule] Module %s require(%s)", m_Name, name);

        JSModule *tmp = new JSModule(cx, m_Modules, this, name);
        if (!tmp->init()) {
            delete tmp;
            return JSUtils::ReportError(cx, "Module %s not found\n", name);
        }

        // Let's see if the module is in the cache
        cached = m_Modules->find(tmp);
        if (!cached) {
            DPRINT("Module is not cached");
            cmodule = tmp;
        } else {
            DPRINT("Module is cached %s", cached->m_FilePath->path());
            cmodule = cached;
            delete tmp;
            m_Modules->m_Resolved[key] = cached;
        }
    }

    // Is there is a cyclic dependency
    for (JSModule *m = cmodule->m_Parent;;) {
        if (!m || m->m_Exports.IsEmpty() || !m->m_FilePath) break;

        // Found a cyclic dependency
        if (strcmp(cmodule->m_FilePath->path(), m->m_FilePath->path()) == 0) {
            if (!cached) {
                delete cmodule;
            }

            return ModuleExports(cx, m->m_Exports.Get(cx), out);
        }

        m = m->m_Parent;
    }

    if (!cached) {
        if (!m_Modules->init(cmodule)) {
            JSUtils::ReportError(cx, "Failed to initialize module %s\n",
                                 cmodule->m_Name);
            if (cmodule->m_Id < 0) {
                delete cmodule;
            }
            return false;
        }

        m_Modules->m_Resolved[key] = cmodule;

        if (cmodule->m_ModuleType == JSModule::kModuleType_JSON
            || cmodule->m_ModuleType == JSModule::kModuleType_JS
            || cmodule->m_ModuleType == JSModule::kModuleType_NidiumComponent) {
            size_t filesize;
            char *data;

            if (!JSModules::GetFileContent(cmodule->m_FilePath, &data,
                                           &filesize)
                || data == NULL) {
                return JSUtils::ReportError(cx, "Failed to open module %s\n",
                                            cmodule->m_Name);
            }

            Core::PtrAutoDelete<> npad(data, free);

            if (filesize == 0) {
                if (!cmodule->m_Exports.IsEmpty()) {
                    *out = cmodule->m_Exports.Get(cx);
                }
                return true;
            }

            if (cmodule->m_ModuleType == JSModule::kModuleType_NidiumComponent) {
#ifdef NIDIUM_PRODUCT_FRONTEND
                v8::Local<v8::Object> gbl = cx->GetCurrentContext()->Global();
                v8::Local<v8::Value> requireVal;
                v8::Local<v8::Value> loader;

                if (!JSUtils::GetProperty(cx, gbl, "require", &requireVal)) {
                    return false;
                }

                if (!requireVal->IsObject()) {
                    return JSUtils::ReportError(
                        cx, "Invalid environement, require() not available");
                }

                if (!JSUtils::GetProperty(cx, requireVal.As<v8::Object>(),
                                          "ComponentLoader", &loader)) {
                    return false;
                }

                if (!JSUtils::IsCallable(loader)) {
                    return JSUtils::ReportError(cx, "No ComponentLoader defined.");
                }

                /* The path of the component, not the one of the module requiring it */
                const char *componentPath = cmodule->m_FilePath->path();
                v8::Local<v8::Value> filename;
                v8::Local<v8::Value> args[2];

                if (!JSUtils::StrToJsval(cx, componentPath, strlen(componentPath),
                                         &filename, "utf-8")) {
                    return false;
                }

                v8::Local<v8::Object> lst = Frontend::NML::BuildLST(cx, data);

                if (lst.IsEmpty()) {
                    return JSUtils::ReportError(cx, "Failed to load component %s",
                                                cmodule->m_FilePath->path());
                }

                args[0] = filename;
                args[1] = lst;

                v8::Local<v8::Object> thisObj = cmodule->m_Exports.IsEmpty()
                                                    ? gbl
                                                    : cmodule->m_Exports.Get(cx);

                return JSUtils::CallFunctionValue(cx, thisObj, loader, args, out);
#else
                return JSUtils::ReportError(cx, "Unsupported operation.");
#endif
            } else if (cmodule->m_ModuleType == JSModule::kModuleType_JS) {
                std::string transpiled;
                const char *srcData = data;
                size_t srcLen       = filesize;
                const char *fpath   = cmodule->m_FilePath->path();
                v8::Local<v8::Object> expObj = cmodule->m_Exports.Get(cx);

                if (IsTypeScriptPath(fpath)) {
                    if (!TranspileTypeScript(cx, data, filesize, fpath,
                                             &transpiled)) {
                        return false;
                    }
                    srcData = transpiled.data();
                    srcLen  = transpiled.size();
                }

                /*
                    Node-22-style require(esm): if a required .ts / .mts / .js /
                    .mjs file uses ES module syntax (export / import), compile
                    and evaluate it synchronously through JSModuleLoader and
                    return its module namespace object.
                */
                if (JSModuleLoader::HasESMSyntax(srcData, srcLen)) {
                    NidiumJS *njs = NidiumJS::GetObject(cx);
                    JSModuleLoader *loader = njs ? njs->getModuleLoader() : nullptr;
                    if (loader) {
                        v8::Local<v8::Value> ns;
                        v8::Local<v8::Value> moduleVal;

                        if (!loader->requireSync(data, filesize, fpath, &ns)) {
                            return false;
                        }

                        if (!JSUtils::GetProperty(cx, expObj, "module", &moduleVal)) {
                            return false;
                        }

                        if (moduleVal->IsObject()
                            && !JSUtils::SetProperty(cx, moduleVal.As<v8::Object>(),
                                                     "exports", ns)) {
                            return false;
                        }

                        *out = ns;

                        return true;
                    }
                }

                if (!RunCommonJS(cx, fpath, srcData, srcLen, expObj)) {
                    return false;
                }
            } else {
                v8::Local<v8::Value> jsonData;
                v8::Local<v8::String> json
                    = JSUtils::NewStringWithEncoding(cx, data, filesize, "utf8");

                /* What isn't JSON throws a SyntaxError */
                if (json.IsEmpty()
                    || !v8::JSON::Parse(cx->GetCurrentContext(), json)
                            .ToLocal(&jsonData)) {
                    return false;
                }

                if (!jsonData->IsObject()) {
                    return JSUtils::ReportError(cx, "%s must contain an object",
                                                cmodule->m_Name);
                }

                cmodule->m_Exports.Reset(cx, jsonData.As<v8::Object>());
            }
        }
    }

    switch (cmodule->m_ModuleType) {
        case JSModule::kModuleType_JS:
            return ModuleExports(cx, cmodule->m_Exports.Get(cx), out);
        case JSModule::kModuleType_JSON:
        case JSModule::kModuleType_Native:
        case JSModule::kModuleType_NativeEmbedded:
            if (!cmodule->m_Exports.IsEmpty()) {
                *out = cmodule->m_Exports.Get(cx);
            }
            break;
    }

    return true;
}

static int close_module(void *arg)
{
    dlclose(arg);
    return 0;
}

JSModule::~JSModule()
{
    if (m_FilePath && m_Cached) {
        m_Modules->remove(this);
    }

    m_Exports.Reset();

    if (m_DLModule) {
        nl_global *net = (nl_global *)NidiumJS::GetContextPrivate(m_Cx);
        timer_dispatch_async(close_module, m_DLModule);
    }

    free(m_Name);
    free(m_AbsoluteDir);
    delete m_FilePath;
}
// }}}

// {{{ JSModules
bool JSModules::init()
{
    char *paths = getenv("NIDIUM_REQUIRE_PATH");

    if (paths) {
        char *token;
        char *originalPaths = strdup(paths);
        char *tmp           = originalPaths;
        int i               = 0;

        while ((token = strsep(&tmp, ":")) != NULL && i < 63) {
            m_EnvPaths[i] = strdup(token);
            i++;
        }

        if (token != NULL && i == 63) {
            ndm_logf(NDM_LOG_WARN, "Modules",
                    "Warning : require path ignored %s."
                    " A maximum of 63 search path is allowed. All subsequent "
                    "paths will be ignored.",
                    token);
        }

        m_EnvPaths[i] = NULL;

        free(originalPaths);
    } else {
        m_EnvPaths[0] = NULL;
    }

    m_Main = new JSModule(m_Cx, this, NULL, "MAIN");

    if (!m_Main) return false;

    return m_Main->initMain();
}

/* The modules are deleted with their context, never before : their paths are parents of others */
int JSModules::own(JSModule *module)
{
    m_All.push_back(module);

    return static_cast<int>(m_All.size()) - 1;
}

JSModules::~JSModules()
{
    for (int i = 0; m_EnvPaths[i] != NULL; i++) {
        free(m_EnvPaths[i]);
    }

    /* m_Main is the first one */
    std::vector<JSModule *> all = std::move(m_All);

    for (JSModule *module : all) {
        delete module;
    }
}

bool JSModules::init(JSModule *module)
{
    switch (module->m_ModuleType) {
        case JSModule::kModuleType_NativeEmbedded:
            if (!module->initNativeEmbedded()) {
                return false;
            }
            break;
        case JSModule::kModuleType_Native:
            if (!module->initNative()) {
                return false;
            }
            break;
        case JSModule::kModuleType_JS:
            if (!module->initJS()) {
                return false;
            }
            break;
    }

    if (module->m_Id < 0) {
        module->m_Id = this->own(module);
    }

    this->add(module);

    return true;
}

void JSModules::RegisterEmbedded(const char *name,
                                 EmbeddedCallback registerCallback)
{
    JSModuleLoader::RegisterNative(name, registerCallback);
}

JSModules::EmbeddedCallback JSModules::FindEmbedded(const char *name)
{
    return JSModuleLoader::FindNative(name);
}

void JSModules::DirName(std::string &source)
{
    if (source.size() <= 1) {
        return;
    }

    // Remove trailing slash if it exists.
    if (*(source.rbegin()) == '/') {
        source.resize(source.size() - 1);
    }

    source.erase(std::find(source.rbegin(), source.rend(), '/').base(),
                 source.end());
}

bool JSModule::findModulePath()
{
    std::string modulePath;
    JSModules *modules = m_Modules;
    const char *topDir = Path::GetCwd();

    if (m_Name[0] == '.') {
        // Relative module, only look in current script directory
        modulePath = JSModules::FindModuleInPath(this, m_Parent->m_AbsoluteDir);
    } else if (m_Name[0] == '/') {
        modulePath = JSModules::FindModuleInPath(this, topDir);
        // Then as the path of a file of the system
        if (modulePath.empty()) {
            modulePath = JSModules::FindModuleInPath(this, "");
        }
    } else if (Path::IsAbsolutePath(m_Name)) {
        /* C:/dir/module.js on Windows */
        modulePath = JSModules::FindModuleInPath(this, nullptr);
    } else {
        std::string path = m_Parent->m_AbsoluteDir;

        DPRINT("[FindModulePath] absolute topDir=%s dir=%s path=%s", topDir,
               m_Parent->m_AbsoluteDir, path.c_str());

        // Check if the module is not a JS embedded module
        modulePath = JSModules::FindModuleInPath(this, "embed://lib/");

        // Check if module is not a native embedded module
        if (modulePath.empty()
            && (JSModules::FindEmbedded(m_Name) != nullptr
                || JSModuleLoader::FindLinked(m_Name) != nullptr)) {
            m_ModuleType = JSModule::kModuleType_NativeEmbedded;
            modulePath = m_Name;
        }

        /*
            Look for the module in the "modules" and "node_modules" of the
            directory of the script, then of each of its parents : up to
            the root for the files of the disk (as Node and import do),
            up to the directory of the application otherwise.
        */
        /* "/dir", and "C:/dir" on Windows */
        bool local = !path.empty() && Path::IsAbsolutePath(path.c_str());
        bool stop  = false;
        do {
            // Try local search path
            for (int i = 0;
                 i < NIDIUM_MODULES_PATHS_COUNT && modulePath.empty(); i++) {
                std::string currentPath = path;

                if (!currentPath.empty() && currentPath.back() != '/') {
                    currentPath += '/';
                }

                currentPath += modules->m_Paths[i];

                DPRINT("Looking for module %s in %s", m_Name,
                       currentPath.c_str());
                modulePath = JSModules::FindPackageInPath(this, currentPath);

                if (modulePath.empty()) {
                    modulePath = JSModules::FindModuleInPath(
                        this, currentPath.c_str());
                }
                DPRINT("module path is %s", modulePath.c_str());
            }

            if (local) {
                /* The root : "/", or "C:/" on Windows */
                stop = path.size() <= 1
                       || (path.size() <= 3 && path[0] != '/');
            } else {
                stop = (strcmp(topDir, path.c_str()) >= 0);
            }

            // Try again with parent directory
            if (!stop) {
                DPRINT("  Getting parent dir for %s", path.c_str());
                JSModules::DirName(path);
                DPRINT("  Parent path is         %s", path.c_str());
            }
        } while (modulePath.empty() && !stop);

        // Check in system directories if module hasn't been found
        if (modulePath.empty()) {
            for (int i = 0;
                 modules->m_EnvPaths[i] != NULL && modulePath.empty(); i++) {
                char *tmp = modules->m_EnvPaths[i];
                DPRINT("Looking for module %s in %s", m_Name, tmp);
                modulePath = JSModules::FindModuleInPath(this, tmp);
                DPRINT("module path is %s", modulePath.c_str());
            }
        }
    }

    if (modulePath.empty()) {
        return false;
    }

    Path *p = new Path(modulePath.c_str(), true);
    Path::schemeInfo *scheme = p->GetScheme();

    if (!scheme->AllowSyncStream || !scheme->AllowLocalFileStream) {
        return false;
    } else if (scheme->GetBaseDir() != nullptr &&
            m_ModuleType != JSModule::kModuleType_NativeEmbedded) {
        // File is a real file on disk (not virtualized by NFS for instance)
        // Run realpath on the file to get the resolved path
        // (this is needed for handling cyclic deps checking and caching)
        char *tmp = realpath(p->path(), NULL);
        if (tmp) {
            m_FilePath = new Path(tmp, true);
        }

        free(tmp);
        delete p;

        if (m_FilePath == nullptr) {
            return false;
        }
    } else {
        m_FilePath = p;
    }

    m_AbsoluteDir = strdup(m_FilePath->dir());

    return true;
}

void JSModules::add(JSModule *module)
{
    m_Cache.set(module->m_FilePath->path(), module);
    module->m_Cached = true;
}

void JSModules::remove(JSModule *module)
{
    m_Cache.erase(module->m_FilePath->path());

    for (auto it = m_Resolved.begin(); it != m_Resolved.end();) {
        if (it->second == module) {
            it = m_Resolved.erase(it);
        } else {
            ++it;
        }
    }
}

JSModule *JSModules::find(JSModule *module)
{
    return m_Cache.get(module->m_FilePath->path());
}

bool JSModules::GetFileContent(Path *p, char **content, size_t *size)
{
    Stream *stream = p->CreateStream(true);
    if (!stream) {
        return false;
    }

    bool ret = stream->getContentSync(content, size);

    delete stream;

    return ret;
}

/*
    |module| as a package of the directory |path| ("react", "react-dom/client",
    "@scope/name/sub") : what its package.json gives. Empty when there is no
    such package, or when it doesn't say (the files are then looked for).
*/
std::string JSModules::FindPackageInPath(JSModule *module,
                                         const std::string &path)
{
    std::string name = module->m_Name;
    size_t slash     = name.find('/');

    if (name[0] == '@' && slash != std::string::npos) {
        slash = name.find('/', slash + 1);
    }

    std::string package = name.substr(0, slash);
    std::string sub = slash == std::string::npos ? "" : name.substr(slash + 1);
    std::string dir = path + "/" + package;
    std::string found;

    {
        Path p((dir + "/package.json").c_str(), true);
        PtrAutoDelete<Stream *> stream(p.path() ? Stream::Create(p.path())
                                                : nullptr);

        if (!stream.ptr() || !stream.ptr()->exists()) {
            return std::string();
        }
    }

    if (!JSModuleLoader::ResolveForRequire(dir, sub, &found)) {
        return std::string();
    }

    size_t dot      = found.find_last_of('.');
    std::string ext = dot == std::string::npos ? "" : found.substr(dot);

    if (ext == ".json") {
        module->m_ModuleType = JSModule::kModuleType_JSON;
    } else if (ext == ".nc" || ext == ".nts") {
        module->m_ModuleType = JSModule::kModuleType_NidiumComponent;
    } else if (ext == ".js" || ext == ".cjs" || ext == ".mjs" || ext == ".ts"
               || ext == ".mts" || ext == ".cts" || ext == ".tsx" || ext.empty()) {
        module->m_ModuleType = JSModule::kModuleType_JS;
    } else {
        /* A native module : the files are probed as before */
        return std::string();
    }

    return found;
}

std::string JSModules::FindModuleInPath(JSModule *module, const char *path)
{
#define MAX_EXT_SIZE 13
    /* No |path| : the name is an absolute path */
    std::string tmp = path ? std::string(path) + std::string("/") + std::string(module->m_Name)
                           : std::string(module->m_Name);
    size_t len = tmp.length();

    DPRINT("    tmp is %s", tmp.c_str());

    for (int i = 0; i < NIDIUM_MODULES_EXTENSION_COUNT; i++) {
        if (extensions[i]) {
            tmp.erase(len);
            tmp += extensions[i];
        }

        DPRINT("    [JSModule] Looking for %s", tmp.c_str());

        Path p(tmp.c_str(), true /* allowAll */);
        PtrAutoDelete<Stream *> stream(Stream::Create(p.path()));

        if (!stream.ptr() || !stream.ptr()->exists()) {
            continue;
        }


        switch (i) {
            case 0: // directory or exact filename
                module->m_ModuleType = JSModule::kModuleType_JS;
                if (stream.ptr()->isDir()) {
                    if (JSModules::LoadDirectoryModule(tmp)) {
                        return tmp;
                    }
                    DPRINT("%s", tmp.c_str());
                } else {
                    // Exact filename, find the extension
                    size_t pos = tmp.find_last_of('.');
                    // No extension, assume it's a JS file
                    if (pos == std::string::npos) {
                        DPRINT("      No extension found. Assuming JS file");
                        module->m_ModuleType = JSModule::kModuleType_JS;
                        return tmp;
                    }

                    std::string ext = tmp.substr(pos);
                    if (ext == ".js" || ext == ".ts" || ext == ".mts"
                        || ext == ".cts" || ext == ".tsx" || ext == ".mjs"
                        || ext == ".cjs") {
                        module->m_ModuleType = JSModule::kModuleType_JS;
                        return tmp;
                    } else if (ext == DSO_EXTENSION) {
                        module->m_ModuleType = JSModule::kModuleType_Native;
                        return tmp;
                    } else if (ext == ".json") {
                        module->m_ModuleType = JSModule::kModuleType_JSON;
                        return tmp;
                    } else if (ext == ".nc" || ext == ".nts") {
                        module->m_ModuleType = JSModule::kModuleType_NidiumComponent;
                        return tmp;
                    }
                }
                continue;
            case 1: // .js
            case 2: // .ts
            case 3: // .mts
            case 4: // .tsx
                module->m_ModuleType = JSModule::kModuleType_JS;
                break;
            case 5: // native module
                module->m_ModuleType = JSModule::kModuleType_Native;
                break;
            case 6: // json file
                module->m_ModuleType = JSModule::kModuleType_JSON;
                break;
            case 7: // .nc
            case 8: // .nts
                module->m_ModuleType = JSModule::kModuleType_NidiumComponent;
                break;
        }
        DPRINT("    [JSModule] FOUND IT");
        return tmp;
    }

    return std::string();
}

bool JSModules::LoadDirectoryModule(std::string &dir)
{
    const char *files[] = { "/index.js", "/package.json" };
    size_t len          = dir.length();

    for (int i = 0; i < 2; i++) {
        dir.erase(len);
        dir += files[i];

        Path p(dir.c_str());
        PtrAutoDelete<Stream *> stream(Stream::Create(p.path()));

        if (!stream.ptr() || !stream.ptr()->exists()) continue;

        switch (i) {
            case 0: // index.js
                return true;
                break;
            case 1: // package.json
                char *data = NULL;
                size_t size;
                Path p(dir.c_str());

                if (!JSModules::GetFileContent(&p, &data, &size)
                    || data == NULL) {
                    ndm_logf(NDM_LOG_ERROR, "Modules", "Failed to open %s", dir.c_str());
                    return false;
                }

                Core::PtrAutoDelete<> npad(data, free);

                Json::Value root;
                Json::Reader reader;
                bool parsingSuccessful = reader.parse(data, data + size, root);

                if (!parsingSuccessful) {
                    ndm_logf(NDM_LOG_ERROR, "Modules", "Failed to parse %s\n  %s", dir.c_str(),
                            reader.getFormatedErrorMessages().c_str());
                    return false;
                }

                std::string main = root.get("main", "").asString();
                std::string entrypoint = dir.substr(0, len) + std::string("/") + main;
                size_t entrypointLen = entrypoint.length();

                for (int i = 0; i < NIDIUM_MODULES_EXTENSION_COUNT; i++) {
                    if (extensions[i]) {
                        entrypoint.erase(entrypointLen);
                        entrypoint += extensions[i];
                    }

                    PtrAutoDelete<Stream *> streamEntrypoint(Stream::Create(entrypoint.c_str()));

                    if (streamEntrypoint.ptr()->exists()) {
                        dir = entrypoint;
                        return true;
                    }
                }

                ndm_logf(NDM_LOG_ERROR, "Modules", "File not found %s", entrypoint.c_str());
                return false;
        }
    }

    return false;
}

#undef MAX_EXT_SIZE
// }}}

// {{{ Implementation
static bool nidium_modules_require(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> name;

    if (!ConvertArgs(cx, args, 1, &name)) {
        return false;
    }

    JSAutoByteString namestr(cx, name);
    NidiumJS *njs      = NidiumJS::GetObject(cx);
    JSModules *modules = njs ? njs->getModules() : nullptr;
    v8::Local<v8::Value> data = args.info().DataV2().As<v8::Value>();
    JSModule *module
        = modules && data->IsInt32()
              ? modules->byId(data.As<v8::Int32>()->Value())
              : nullptr;

    if (!module || !namestr.ptr()) {
        return JSUtils::ReportError(cx, "InternalError");
    }

    /* A module can export undefined : it only failed if something was thrown */
    v8::Local<v8::Value> ret;

    if (!module->require(namestr.ptr(), &ret)) {
        return false;
    }

    args.rval().set(ret);

    return true;
}
// }}}

} // namespace Binding
} // namespace Nidium
