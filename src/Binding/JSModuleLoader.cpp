/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSModuleLoader.h"

#include <algorithm>
#include <unordered_set>
#include <vector>

#include <stdarg.h>

#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <dlfcn.h>

#include <json/json.h>

#include <nl_netlib.h>
#include <nl_timers_next.h>

#include "Binding/JSCodeCache.h"
#include "Binding/JSModules.h"
#include "Binding/JSUtils.h"
#include "Binding/NidiumJS.h"
#include "Binding/TypeScript.h"
#include "Core/Messages.h"
#include "Core/Path.h"
#include "IO/Stream.h"

using Nidium::Core::Path;
using Nidium::Core::SharedMessages;
using Nidium::IO::Stream;

namespace Nidium {
namespace Binding {

// {{{ Files
enum
{
    kProbe_None,
    kProbe_File,
    kProbe_Dir
};

static bool EndsWith(const std::string &str, const char *suffix)
{
    size_t len = strlen(suffix);

    return str.size() >= len
           && str.compare(str.size() - len, len, suffix) == 0;
}

/*
    What is at |location|, and its full location. Only for what can be read
    at once : nothing is known of the rest before it's fetched.
*/
static int Probe(const std::string &location, std::string *resolved)
{
    Path path(location.c_str(), true);

    if (!path.path() || !path.GetScheme()->AllowSyncStream()) {
        return kProbe_None;
    }

    std::unique_ptr<Stream> stream(path.CreateStream());

    if (!stream || !stream->exists()) {
        return kProbe_None;
    }

    *resolved = path.path();

    return stream->isDir() ? kProbe_Dir : kProbe_File;
}

/* A file, as it's named or with an extension */
static bool ProbeFile(const std::string &base, std::string *out)
{
    static const char *extensions[]
        = { "", ".ts", ".mts", ".tsx", ".js", ".mjs", ".cjs", ".json" };

    for (const char *extension : extensions) {
        std::string found;

        if (Probe(base + extension, &found) == kProbe_File) {
            *out = found;
            return true;
        }
    }

    return false;
}

static bool ReadFile(const std::string &location, std::string *content)
{
    Path path(location.c_str(), true);

    if (!path.path() || !path.GetScheme()->AllowSyncStream()) {
        return false;
    }

    std::unique_ptr<Stream> stream(path.CreateStream());
    char *data = nullptr;
    size_t len = 0;

    if (!stream || !stream->getContentSync(&data, &len)) {
        free(data);
        return false;
    }

    content->assign(data ? data : "", data ? len : 0);
    free(data);

    return true;
}

static std::string WorkingDir()
{
    if (Path::GetCwd()) {
        return Path::GetCwd();
    }

    char cwd[MAXPATHLEN];

    if (!getcwd(cwd, sizeof(cwd))) {
        return "/";
    }

    return std::string(cwd) + "/";
}

/* Directory of the file that imports, with its last slash */
static std::string DirOf(const std::string &referrer)
{
    if (referrer.empty()) {
        return WorkingDir();
    }

    Path path(referrer.c_str(), true);

    if (!path.path() || !path.dir()) {
        return WorkingDir();
    }

    return path.dir();
}
// }}}

// {{{ Packages
/*
    The file a value of "exports" stands for : a string, or conditions.
    |forRequire| : for require(), which takes CommonJS files
*/
static bool PickCondition(const Json::Value &value, std::string *out,
                          bool forRequire)
{
    /* The order of the keys is lost by the parser : ours is fixed */
    static const char *importConditions[]
        = { "nidium", "browser", "import", "module", "default" };
    static const char *requireConditions[]
        = { "nidium", "browser", "require", "default", nullptr };
    const char **conditions = forRequire ? requireConditions : importConditions;
    size_t count            = forRequire ? 4 : 5;

    if (value.isString()) {
        *out = value.asString();
        return true;
    }

    if (value.isArray()) {
        for (const Json::Value &item : value) {
            if (PickCondition(item, out, forRequire)) {
                return true;
            }
        }
    } else if (value.isObject()) {
        for (size_t i = 0; i < count; i++) {
            if (value.isMember(conditions[i])
                && PickCondition(value[conditions[i]], out, forRequire)) {
                return true;
            }
        }
    }

    return false;
}

/*
    What "exports" gives for |key| ("." or "./sub/path"), relative to the
    directory of the package.
*/
static bool ExportsTarget(const Json::Value &exports,
                          const std::string &key,
                          std::string *out,
                          bool forRequire)
{
    std::string target;
    bool isMap = false;

    if (exports.isObject()) {
        for (const std::string &name : exports.getMemberNames()) {
            if (!name.empty() && name[0] == '.') {
                isMap = true;
                break;
            }
        }
    }

    if (!isMap) {
        if (key != "." || !PickCondition(exports, &target, forRequire)) {
            return false;
        }
    } else if (exports.isMember(key)) {
        if (!PickCondition(exports[key], &target, forRequire)) {
            return false;
        }
    } else {
        // "./dir/*" : the longest prefix wins
        size_t best = 0;

        for (const std::string &name : exports.getMemberNames()) {
            size_t star = name.find('*');

            if (star == std::string::npos) {
                continue;
            }

            std::string prefix = name.substr(0, star);
            std::string suffix = name.substr(star + 1);
            std::string found;

            if (prefix.size() <= best
                || key.size() < prefix.size() + suffix.size()
                || key.compare(0, prefix.size(), prefix) != 0
                || !EndsWith(key, suffix.c_str())
                || !PickCondition(exports[name], &found, forRequire)) {
                continue;
            }

            size_t targetStar = found.find('*');

            if (targetStar != std::string::npos) {
                found.replace(targetStar, 1,
                              key.substr(prefix.size(), key.size() - prefix.size()
                                                            - suffix.size()));
            }

            target = found;
            best   = prefix.size();
        }

        if (best == 0) {
            return false;
        }
    }

    /* Inside the package only */
    if (target.compare(0, 2, "./") != 0
        || target.find("/../") != std::string::npos
        || EndsWith(target, "/..")) {
        return false;
    }

    *out = target.substr(2);

    return true;
}

/* The file of |sub| in the package of |dir|, its entry if |sub| is empty */
static bool ResolveInPackage(const std::string &dir,
                             const std::string &sub,
                             std::string *out,
                             bool forRequire = false)
{
    Json::Value package;
    std::string content;

    std::string found;

    if (Probe(dir + "/package.json", &found) == kProbe_File
        && ReadFile(found, &content)) {
        Json::CharReaderBuilder builder;
        std::unique_ptr<Json::CharReader> reader(builder.newCharReader());
        std::string errors;

        if (!reader->parse(content.data(), content.data() + content.size(),
                           &package, &errors)) {
            ndm_logf(NDM_LOG_ERROR, "Modules", "Failed to parse %s/package.json\n  %s",
                     dir.c_str(), errors.c_str());
            package = Json::Value();
        }
    }

    if (package.isObject() && package.isMember("exports")) {
        std::string target;

        if (ExportsTarget(package["exports"], sub.empty() ? "." : "./" + sub,
                          &target, forRequire)
            && ProbeFile(dir + "/" + target, out)) {
            return true;
        }
    }

    if (!sub.empty()) {
        return ProbeFile(dir + "/" + sub, out)
               || ProbeFile(dir + "/" + sub + "/index", out);
    }

    if (package.isObject()) {
        for (const char *field : { "module", "main" }) {
            /* "module" is the ES build of a package */
            if (!package[field].isString()
                || (forRequire && strcmp(field, "module") == 0)) {
                continue;
            }

            std::string entry = dir + "/" + package[field].asString();

            if (ProbeFile(entry, out) || ProbeFile(entry + "/index", out)) {
                return true;
            }
        }
    }

    return ProbeFile(dir + "/index", out);
}

/* A file, or the entry of a directory */
static bool ProbeModule(const std::string &base, std::string *out)
{
    std::string dir;

    if (ProbeFile(base, out)) {
        return true;
    }

    return Probe(base, &dir) == kProbe_Dir && ResolveInPackage(dir, "", out);
}

bool JSModuleLoader::ResolveForRequire(const std::string &dir,
                                       const std::string &sub,
                                       std::string *out)
{
    return ResolveInPackage(dir, sub, out, true);
}

/* {{{ CommonJS files */
/*
    "module" or "commonjs" : the "type" of the closest package.json above
    the file, empty when it has none
*/
static std::string PackageTypeOf(const std::string &file)
{
    static std::unordered_map<std::string, std::string> cache;
    std::string dir = file;
    std::vector<std::string> visited;
    std::string type;

    while (true) {
        size_t slash = dir.find_last_of('/');

        if (slash == std::string::npos || slash == 0) {
            break;
        }

        dir.erase(slash);

        auto known = cache.find(dir);

        if (known != cache.end()) {
            type = known->second;
            break;
        }

        visited.push_back(dir);

        std::string found, content;

        if (Probe(dir + "/package.json", &found) == kProbe_File
            && ReadFile(found, &content)) {
            Json::CharReaderBuilder builder;
            std::unique_ptr<Json::CharReader> reader(builder.newCharReader());
            Json::Value package;
            std::string errors;

            if (reader->parse(content.data(), content.data() + content.size(),
                              &package, &errors)
                && package.isObject() && package["type"].isString()) {
                type = package["type"].asString();
            }

            break;
        }
    }

    for (const std::string &name : visited) {
        cache[name] = type;
    }

    return type;
}

/* True when a non-comment, non-string line of |source| starts with an import or an export */
static bool HasModuleSyntax(const char *source, size_t len)
{
    bool lineStart = true;

    for (size_t i = 0; i < len; i++) {
        char c = source[i];

        /* Line comment */
        if (c == '/' && i + 1 < len && source[i + 1] == '/') {
            i += 2;
            while (i < len && source[i] != '\n') i++;
            lineStart = true;
            continue;
        }

        /* Block comment */
        if (c == '/' && i + 1 < len && source[i + 1] == '*') {
            i += 2;
            while (i + 1 < len && !(source[i] == '*' && source[i + 1] == '/')) {
                i++;
            }
            i++;
            continue;
        }

        /* String or template literal */
        if (c == '\'' || c == '"' || c == '`') {
            char quote = c;
            lineStart  = false;
            i++;
            while (i < len && source[i] != quote) {
                if (source[i] == '\\') i++;
                i++;
            }
            continue;
        }

        if (c == '\n') {
            lineStart = true;
            continue;
        }

        if (!lineStart || c == ' ' || c == '\t' || c == '\r' || c == ';') {
            continue;
        }

        lineStart = false;

        for (const char *word : { "import", "export" }) {
            size_t wlen = strlen(word);

            if (len - i > wlen && strncmp(source + i, word, wlen) == 0) {
                char next = source[i + wlen];

                /* Not import() nor import.meta, that scripts have too */
                if (next == ' ' || next == '{' || next == '*' || next == '"'
                    || next == '\'' || next == '\t' || next == '\n') {
                    return true;
                }
            }
        }
    }

    return false;
}

static bool Contains(const char *source, size_t len, const char *what)
{
    size_t wlen = strlen(what);

    return std::search(source, source + len, what, what + wlen) != source + len;
}

/*
    Packages still ship CommonJS files (React does), that import has to take
    like the bundlers and Node do. A file of a package is one when its name
    or its package.json says so, or, when they say nothing, when it reads
    like one.
*/
static bool IsCommonJS(const std::string &file, const char *source, size_t len)
{
    if (EndsWith(file, ".cjs")) {
        return true;
    }

    if (EndsWith(file, ".mjs")
        || (file.find("/node_modules/") == std::string::npos
            && file.find("/modules/") == std::string::npos)) {
        return false;
    }

    std::string type = PackageTypeOf(file);

    if (type == "module") {
        return false;
    }

    if (HasModuleSyntax(source, len)) {
        return false;
    }

    return type == "commonjs" || Contains(source, len, "module.exports")
           || Contains(source, len, "exports.") || Contains(source, len, "require(");
}

/* {{{ Native modules */
/* A name that "export const { name }" accepts */
static bool IsExportableName(const std::string &name)
{
    static const char *reserved[] = {
        "default", "break", "case", "catch", "class", "const", "continue",
        "debugger", "delete", "do", "else", "enum", "export", "extends",
        "false", "finally", "for", "function", "if", "import", "in",
        "instanceof", "new", "null", "return", "super", "switch", "this",
        "throw", "true", "try", "typeof", "var", "void", "while", "with",
        "yield", "let", "static", "await", "implements", "interface",
        "package", "private", "protected", "public", "arguments", "eval"
    };

    if (name.empty() || (name[0] >= '0' && name[0] <= '9')) {
        return false;
    }

    for (char c : name) {
        if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
              || (c >= '0' && c <= '9') || c == '_' || c == '$')) {
            return false;
        }
    }

    for (const char *word : reserved) {
        if (name == word) {
            return false;
        }
    }

    return true;
}

/* The native modules of nidium, by name ("OS") */
static std::unordered_map<std::string, JSModuleLoader::NativeCallback> &Natives()
{
    static std::unordered_map<std::string, JSModuleLoader::NativeCallback> natives;

    return natives;
}

void JSModuleLoader::RegisterNative(const char *name, NativeCallback callback)
{
    Natives()[name] = callback;
}

JSModuleLoader::NativeCallback JSModuleLoader::FindNative(const std::string &name)
{
    auto found = Natives().find(name);

    return found == Natives().end() ? nullptr : found->second;
}

/* The native modules linked into the application, by name (NIDIUM_JS_MODULE()) */
static std::unordered_map<std::string, JSModuleLoader::ModuleConstructor> &
Linked()
{
    static std::unordered_map<std::string, JSModuleLoader::ModuleConstructor>
        linked;

    return linked;
}

bool JSModuleLoader::RegisterLinked(const char *name,
                                    ModuleConstructor constructor)
{
    /* Two modules of the same name : the first one stays, and it's said (before main(), on the console) */
    if (!Linked().emplace(name, constructor).second) {
        fprintf(stderr,
                "[modules] Two native modules are named \"%s\" : the second "
                "one is left out\n",
                name);
    }

    return true;
}

JSModuleLoader::ModuleConstructor JSModuleLoader::FindLinked(
    const std::string &name)
{
    auto found = Linked().find(name);

    return found == Linked().end() ? nullptr : found->second;
}

/*
    The exports of a linked module, once per context : kept on the global object under a private
    symbol (which scripts can't reach), so that import, require() and nativeModule() give the same
    object, and a class is exposed once
*/
static v8::Local<v8::Private> LinkedExportsKey(v8::Isolate *cx)
{
    return v8::Private::ForApi(
        cx, v8::String::NewFromUtf8Literal(cx, "nidium:linkedModules"));
}

v8::Local<v8::Object> JSModuleLoader::MakeLinked(v8::Isolate *cx, const std::string &name)
{
    ModuleConstructor constructor = FindLinked(name);

    if (!constructor) {
        std::string names;

        for (auto &linked : Linked()) {
            names += (names.empty() ? "" : ", ") + linked.first;
        }

        JSUtils::ReportError(cx,
                             "No native module \"%s\" is linked into the "
                             "application (linked : %s)",
                             name.c_str(),
                             names.empty() ? "none" : names.c_str());
        return {};
    }

    v8::Local<v8::Context> context = cx->GetCurrentContext();
    v8::Local<v8::Object> global   = context->Global();
    v8::Local<v8::Private> key     = LinkedExportsKey(cx);
    v8::Local<v8::Value> kept;

    if (global.IsEmpty() || !global->GetPrivate(context, key).ToLocal(&kept)) {
        return {};
    }

    if (!kept->IsObject()) {
        /* Without a prototype : what a script puts on Object.prototype isn't a module */
        v8::Local<v8::Object> table
            = v8::Object::New(cx, v8::Null(cx), nullptr, nullptr, 0);

        if (table.IsEmpty()
            || global->SetPrivate(context, key, table).IsNothing()) {
            return {};
        }

        kept = table;
    }

    v8::Local<v8::Object> table = kept.As<v8::Object>();
    v8::Local<v8::Value> found;

    if (!JSUtils::GetProperty(cx, table, name.c_str(), &found)) {
        return {};
    }

    if (found->IsObject()) {
        return found.As<v8::Object>();
    }

    v8::Local<v8::Object> exports = JSUtils::NewObject(cx);

    if (exports.IsEmpty() || !constructor(cx, exports)) {
        if (!JSUtils::IsExceptionPending(cx)) {
            JSUtils::ReportError(cx,
                                 "The native module \"%s\" failed to register",
                                 name.c_str());
        }
        return {};
    }

    if (!JSUtils::DefineProperty(cx, table, name.c_str(), exports,
                                 JSPROP_PERMANENT | JSPROP_READONLY
                                     | JSPROP_ENUMERATE)) {
        return {};
    }

    return exports;
}

static bool JSNativeModule(v8::Isolate *cx, JSCallArgs &args)
{
    if (args.length() < 1 || !args[0]->IsString()) {
        JSUtils::ReportError(cx, "nativeModule(name) : the name of a module "
                                 "linked into the application");
        return false;
    }

    v8::Local<v8::String> str = args[0].As<v8::String>();
    JSAutoByteString name(cx, str);
    v8::Local<v8::Object> exports;

    if (name.ptr()) {
        exports = JSModuleLoader::MakeLinked(cx, name.ptr());
    }

    if (exports.IsEmpty()) {
        return false;
    }

    args.rval().setObject(exports);

    return true;
}

bool JSModuleLoader::DefineNativeModule(v8::Isolate *cx, v8::Local<v8::Object> global)
{
    return JSUtils::DefineFunction(cx, global, "nativeModule", JSNativeCall<JSNativeModule>, 1);
}

typedef bool (*register_module_t)(v8::Isolate *cx, v8::Local<v8::Object> exports);

static std::string Format(const char *format, ...)
    __attribute__((format(printf, 1, 2)));

static std::string Format(const char *format, ...)
{
    char buffer[2048];
    va_list args;

    va_start(args, format);
    vsnprintf(buffer, sizeof(buffer), format, args);
    va_end(args);

    return buffer;
}

static void Fail(v8::Isolate *cx,
                 JSModuleLoader::Failure *failure,
                 const std::string &message)
{
    failure->error = v8::Exception::Error(JSUtils::NewString(cx, message.c_str()));
}

static std::string ToStdString(v8::Isolate *cx, v8::Local<v8::Value> val)
{
    if (val.IsEmpty() || !val->IsString()) {
        return "";
    }

    JSAutoByteString str(cx, val.As<v8::String>());

    return str.ptr() ? str.ptr() : "";
}

static std::string KeyOf(const JSModuleLoader::Location &location)
{
    return (location.kind == JSModuleLoader::kKind_JSON
                ? "json "
                : (location.kind == JSModuleLoader::kKind_Import ? "import " : ""))
           + location.url;
}

/* {{{ What the loader keeps */
struct JSModuleLoader::Module
{
    v8::Global<v8::Module> module;
    Location location;
    /* What it imports, in the order of its requests, once they are resolved */
    std::vector<Location> imports;
    bool resolved = false;
    /* What a JSON or a native module exports, and the names of the latter */
    v8::Global<v8::Value> exports;
    std::vector<std::string> names;
};

struct JSModuleLoader::Graph
{
    /* The module everything is loaded for */
    Module *root = nullptr;
    Location rootLocation;
    std::unordered_set<Module *> visited;
    /* The files it waits for */
    int pending = 0;
    /* Given to the engine, or failed : nothing more happens to it */
    bool done   = false;
    bool failed = false;
    /* The promise of an import(), none for a main module */
    bool dynamic = false;
    v8::Global<v8::Promise::Resolver> resolver;
    /* Loaded for require() : nothing is reported, the error is thrown by it */
    bool sync = false;
    v8::Global<v8::Value> error;
    JSModuleLoader *loader = nullptr;
};
/* }}} */

/*
    What a native module exports : the object of a module of nidium
    ("nidium:OS"), or the one a shared library fills
    (NIDIUM_JS_REGISTER_MODULE(), "/path/to/libfoo.dylib")
*/
bool JSModuleLoader::nativeExports(const Location &location,
                                   v8::Local<v8::Object> *exports,
                                   Failure *failure)
{
    v8::Isolate *cx = m_Cx;
    JSAutoCatch tc(cx);

    if (location.url.compare(0, 7, "nidium:") == 0) {
        std::string name        = location.url.substr(7);
        NativeCallback callback = FindNative(name);
        NidiumJS *njs           = NidiumJS::GetObject(cx);
        JSModules *modules      = njs ? njs->getModules() : nullptr;
        v8::Local<v8::Object> obj;

        if (callback && modules && modules->m_Main) {
            /* The object require() gives : one instance for both */
            v8::Local<v8::Value> exports;

            if (modules->m_Main->require(name.c_str(), &exports)
                && exports->IsObject()) {
                obj = exports.As<v8::Object>();
            }
        } else if (callback) {
            obj = callback(cx);
        } else {
            /* Not one of nidium : one linked into the application */
            obj = MakeLinked(cx, name);
        }

        if (obj.IsEmpty()) {
            if (tc.caught()) {
                failure->error   = tc.exception();
                failure->message = tc.message();
            } else {
                Fail(cx, failure, Format("Failed to load the module %s",
                                         location.url.c_str()));
            }
            return false;
        }

        *exports = obj;

        return true;
    }

    void *library = dlopen(location.url.c_str(), RTLD_LAZY);

    if (!library) {
        Fail(cx, failure, Format("Failed to open the module %s : %s",
                                 location.url.c_str(), dlerror()));
        return false;
    }

    m_Libraries.push_back(library);

    register_module_t registerModule = reinterpret_cast<register_module_t>(
        dlsym(library, "__NidiumRegisterModule"));
    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);

    if (registerModule && !registerModule(cx, obj)) {
        if (tc.caught()) {
            failure->error   = tc.exception();
            failure->message = tc.message();
        } else {
            Fail(cx, failure, Format("Failed to register the module %s",
                                     location.url.c_str()));
        }
        return false;
    }

    *exports = obj;

    return true;
}

/*
    The module of what a native module exports : the object is the default
    export, and each of its properties is an export too
    (import OS, { platform } from "OS").
*/
JSModuleLoader::Module *
JSModuleLoader::loadNative(const Location &location, Failure *failure)
{
    v8::Local<v8::Object> obj;

    if (!this->nativeExports(location, &obj, failure)) {
        return nullptr;
    }

    return this->exportsModule(location, obj, true);
}

/*
    The module of |exports| : the default export, and each of the properties
    of an object an export too. |all| : the ones that aren't enumerable too
    (the methods of a native object).
*/
JSModuleLoader::Module *JSModuleLoader::exportsModule(const Location &location,
                                                      v8::Local<v8::Value> exports,
                                                      bool all,
                                                      bool defaultOnly)
{
    v8::Isolate *cx                = m_Cx;
    v8::Local<v8::Context> context = cx->GetCurrentContext();
    std::vector<std::string> names;
    v8::Local<v8::Array> keys;

    if (exports.IsEmpty()) {
        exports = v8::Undefined(cx);
    }

    if (!defaultOnly && exports->IsObject()) {
        v8::Local<v8::Object> obj = exports.As<v8::Object>();
        const bool callable       = obj->IsCallable();

        if (obj->GetPropertyNames(context, v8::KeyCollectionMode::kOwnOnly,
                                  all ? v8::PropertyFilter::SKIP_SYMBOLS
                                      : static_cast<v8::PropertyFilter>(
                                            v8::PropertyFilter::SKIP_SYMBOLS
                                            | v8::PropertyFilter::ONLY_ENUMERABLE),
                                  v8::IndexFilter::kSkipIndices,
                                  v8::KeyConversionMode::kConvertToString)
                .ToLocal(&keys)) {
            for (uint32_t i = 0; i < keys->Length(); i++) {
                v8::Local<v8::Value> key;

                if (!keys->Get(context, i).ToLocal(&key) || !key->IsString()) {
                    continue;
                }

                std::string name = ToStdString(cx, key);

                if (!IsExportableName(name)) {
                    continue;
                }

                /* What a function has whatever it is (DB is a class) */
                if (callable
                    && (name == "prototype" || name == "length" || name == "name")) {
                    continue;
                }

                names.push_back(name);
            }
        }
    }

    std::vector<v8::Local<v8::String>> exported;

    exported.push_back(JSUtils::Name(cx, "default"));

    for (const std::string &name : names) {
        exported.push_back(JSUtils::Name(cx, name.c_str()));
    }

    v8::Local<v8::Module> module = v8::Module::CreateSyntheticModule(
        cx, JSUtils::NewString(cx, location.url.c_str()), exported,
        JSModuleLoader::SyntheticSteps);

    Module *added = this->add(module, location, true);

    added->exports.Reset(cx, exports);
    added->names = std::move(names);

    return added;
}

/*
    The module of a CommonJS file, or of what require() finds by a name : it's
    run by require(), what it exports is the default export, and each of its
    properties is an export too (import { useState } from "react").
*/
JSModuleLoader::Module *
JSModuleLoader::loadCommonJS(const Location &location, Failure *failure)
{
    v8::Isolate *cx    = m_Cx;
    NidiumJS *njs      = NidiumJS::GetObject(cx);
    JSModules *modules = njs ? njs->getModules() : nullptr;
    std::string name   = location.url.compare(0, 7, "nidium:") == 0
                             ? location.url.substr(7)
                             : location.url;
    v8::Local<v8::Value> exports;
    JSAutoCatch tc(cx);

    if (!modules || !modules->m_Main
        || !modules->m_Main->require(name.c_str(), &exports)) {
        if (tc.caught()) {
            failure->error   = tc.exception();
            failure->message = tc.message();
        } else {
            Fail(cx, failure,
                 Format("Failed to load the module %s", location.url.c_str()));
        }
        return nullptr;
    }

    return this->exportsModule(location, exports, false);
}

/*
    Another kind of file (.nc, .nss...) : require.ImportLoader(url) of the
    framework reads and evaluates it, what it returns is the default export
*/
JSModuleLoader::Module *
JSModuleLoader::loadImport(const Location &location, Failure *failure)
{
    v8::Isolate *cx = m_Cx;
    Path path(location.url.c_str(), true);

    if (!path.path() || !path.GetScheme()->AllowSyncStream()) {
        Fail(cx, failure, Format("Cannot import %s from this location",
                                 location.url.c_str()));
        return nullptr;
    }

    v8::Local<v8::Object> global = cx->GetCurrentContext()->Global();
    v8::Local<v8::Value> require, loader, exports;
    JSAutoCatch tc(cx);

    if (JSUtils::GetProperty(cx, global, "require", &require)
        && require->IsObject()) {
        (void)JSUtils::GetProperty(cx, require.As<v8::Object>(), "ImportLoader",
                                   &loader);
    }

    if (!JSUtils::IsCallable(loader)) {
        Fail(cx, failure,
             Format("Cannot import %s : no loader for this kind of file",
                    location.url.c_str()));
        return nullptr;
    }

    v8::Local<v8::Value> args[1] = { JSUtils::NewString(cx, location.url.c_str()) };

    if (!JSUtils::CallFunctionValue(cx, global, loader, args, &exports)) {
        if (tc.caught()) {
            failure->error   = tc.exception();
            failure->message = tc.message();
        } else {
            Fail(cx, failure,
                 Format("Failed to import %s", location.url.c_str()));
        }
        return nullptr;
    }

    return this->exportsModule(location, exports, false, true);
}

/* Gives a JSON or a native module what it exports, when it's evaluated */
v8::MaybeLocal<v8::Promise>
JSModuleLoader::SyntheticSteps(v8::Local<v8::Context> context,
                               v8::Local<v8::Module> module)
{
    v8::Isolate *cx        = v8::Isolate::GetCurrent();
    NidiumJS *njs          = NidiumJS::GetObject(cx);
    JSModuleLoader *loader = njs ? njs->getModuleLoader() : nullptr;
    Module *known          = loader ? loader->find(module) : nullptr;

    if (!known) {
        JSUtils::ReportError(cx, "Unknown module");
        return v8::MaybeLocal<v8::Promise>();
    }

    v8::Local<v8::Value> exports = known->exports.Get(cx);

    if (!module->SetSyntheticModuleExport(cx, JSUtils::Name(cx, "default"), exports)
             .FromMaybe(false)) {
        return v8::MaybeLocal<v8::Promise>();
    }

    for (const std::string &name : known->names) {
        v8::Local<v8::Value> value;

        if (!JSUtils::GetProperty(cx, exports.As<v8::Object>(), name.c_str(),
                                  &value)
            || !module->SetSyntheticModuleExport(
                          cx, JSUtils::Name(cx, name.c_str()), value)
                    .FromMaybe(false)) {
            return v8::MaybeLocal<v8::Promise>();
        }
    }

    v8::Local<v8::Promise::Resolver> resolver;

    if (!v8::Promise::Resolver::New(context).ToLocal(&resolver)) {
        return v8::MaybeLocal<v8::Promise>();
    }

    (void)resolver->Resolve(context, v8::Undefined(cx));

    return resolver->GetPromise();
}
/* }}} */

bool JSModuleLoader::resolvePackage(const std::string &name,
                                    const std::string &fromDir,
                                    std::string *out)
{
    /* "@scope/package/sub/path" : the package, then a path inside it */
    size_t slash = name.find('/');

    if (name[0] == '@' && slash != std::string::npos) {
        slash = name.find('/', slash + 1);
    }

    std::string package = name.substr(0, slash);
    std::string sub = slash == std::string::npos ? "" : name.substr(slash + 1);

    auto tryIn = [&](const std::string &base) {
        std::string dir;

        if (Probe(base + package, &dir) == kProbe_Dir) {
            return ResolveInPackage(dir, sub, out);
        }

        /* A single file : modules/name.js */
        return sub.empty() && ProbeFile(base + package, out);
    };

    if (!fromDir.empty() && Core::Path::IsAbsolutePath(fromDir.c_str())) {
        std::string dir = fromDir;

        while (true) {
            if (tryIn(dir + "modules/") || tryIn(dir + "node_modules/")) {
                return true;
            }

            size_t pos = dir.size() > 1 ? dir.find_last_of('/', dir.size() - 2)
                                        : std::string::npos;

            if (pos == std::string::npos) {
                break;
            }

            dir.erase(pos + 1);
        }
    }

    const char *env = getenv("NIDIUM_MODULE_PATH");
    std::string paths = env ? env : "";

    for (size_t start = 0; start < paths.size();) {
        size_t end = paths.find(':', start);

        if (end == std::string::npos) {
            end = paths.size();
        }

        if (end > start && tryIn(paths.substr(start, end - start) + "/")) {
            return true;
        }

        start = end + 1;
    }

    return false;
}
// }}}

// {{{ Resolution
/* What require() finds without looking around the file that asks */
static bool IsRequireName(const std::string &name)
{
    std::string found;

    return ProbeFile("embed://lib/" + name, &found);
}

bool JSModuleLoader::resolve(const std::string &specifier,
                             const std::string &referrer,
                             bool json,
                             Location *out,
                             std::string *error)
{
    const char *from = referrer.empty() ? "the application" : referrer.c_str();
    std::string dir  = DirOf(referrer);
    std::string target;

    if (specifier.compare(0, 2, "./") == 0 || specifier.compare(0, 3, "../") == 0
        || specifier == "." || specifier == "..") {
        target = dir + specifier;
    } else if (!specifier.empty()
               && (Core::Path::IsAbsolutePath(specifier.c_str())
                   || specifier.find("://") != std::string::npos)) {
        target = specifier;
    } else if (!specifier.empty()
               && (FindNative(specifier) || FindLinked(specifier))) {
        out->url  = "nidium:" + specifier;
        out->kind = kKind_Native;

        return true;
    } else if (!specifier.empty() && IsRequireName(specifier)) {
        out->url  = "nidium:" + specifier;
        out->kind = kKind_CommonJS;

        return true;
    } else if (specifier.empty() || !this->resolvePackage(specifier, dir, &target)) {
        *error = Format("Cannot find the module \"%s\" imported from %s",
                           specifier.c_str(), from);
        return false;
    }

    Path path(target.c_str(), true);

    if (!path.path()) {
        *error = Format("Cannot import \"%s\" from %s : invalid location",
                           specifier.c_str(), from);
        return false;
    }

    out->url = path.path();

    /* A file that is read at once is looked for now : the error names who asks */
    if (path.GetScheme()->AllowSyncStream()
        && !ProbeModule(path.path(), &out->url)) {
        *error = Format("Cannot find the module \"%s\" imported from %s",
                           specifier.c_str(), from);
        return false;
    }

    if (json || EndsWith(out->url, ".json")) {
        out->kind = kKind_JSON;
    } else if (EndsWith(out->url, DSO_EXTENSION)) {
        /* A shared library, see NIDIUM_JS_REGISTER_MODULE() */
        if (!Core::Path::IsAbsolutePath(out->url.c_str())) {
            *error = Format("Cannot import \"%s\" from %s : a native "
                               "module is a file of the disk",
                               specifier.c_str(), from);
            return false;
        }
        out->kind = kKind_Native;
    } else {
        out->kind = kKind_JavaScript;
    }

    /* A file with another extension (.nc, .nts, .nss) : given to the framework */
    if (out->kind == kKind_JavaScript) {
        size_t dot   = out->url.rfind('.');
        size_t slash = out->url.rfind('/');

        if (dot != std::string::npos && (slash == std::string::npos || dot > slash)
            && !EndsWith(out->url, ".js") && !EndsWith(out->url, ".mjs")
            && !EndsWith(out->url, ".cjs") && !EndsWith(out->url, ".ts")
            && !EndsWith(out->url, ".mts") && !EndsWith(out->url, ".cts")
            && !EndsWith(out->url, ".tsx")) {
            out->kind = kKind_Import;
        }
    }

    return true;
}
// }}}

// {{{ Files that aren't read at once
/* A file being read through messages, and the graphs that wait for it */
class JSModuleLoader::Fetch : public Core::Messages
{
public:
    Fetch(JSModuleLoader *loader,
          const std::string &key,
          const Location &location,
          std::unique_ptr<Stream> stream)
        : m_Location(location), m_Loader(loader), m_Key(key),
          m_Stream(std::move(stream))
    {
    }

    ~Fetch() override
    {
        m_Stream->setListener(nullptr);
    }

    void start()
    {
        m_Stream->setListener(this);
        m_Stream->getContent();
    }

    void onMessage(const SharedMessages::Message &msg) override
    {
        if (m_Done) {
            return;
        }

        switch (msg.event()) {
            case Stream::kEvents_ReadBuffer: {
                buffer *buf = static_cast<buffer *>(msg.m_Args[0].toPtr());

                /* The page of an error is not a module */
                if (m_Stream->getStatusCode() >= 400) {
                    m_Failed = true;
                    m_Code   = m_Stream->getStatusCode();
                    break;
                }

                m_Content.assign(reinterpret_cast<const char *>(buf->data),
                                 buf->used);
                break;
            }
            case Stream::kEvents_Error:
                m_Failed = true;
                m_Code   = msg.m_Args[1].toInt();
                break;
            default:
                return;
        }

        m_Done = true;

        /*
            The stream is calling : it can't be deleted now. The timer is
            not protected, so it doesn't outlive the JS context.
        */
        nl_global *net = static_cast<nl_global *>(
            NidiumJS::GetContextPrivate(m_Loader->m_Cx));

        timer_dispatch_async_unprotected(Fetch::Ready, this);
    }

    static int Ready(void *arg)
    {
        Fetch *fetch = static_cast<Fetch *>(arg);

        /* Deletes |fetch| */
        fetch->m_Loader->fetched(fetch->m_Key);

        return 0;
    }

    Location m_Location;
    std::string m_Content;
    std::vector<std::shared_ptr<Graph>> m_Waiting;
    bool m_Failed = false;
    int m_Code    = 0;

private:
    JSModuleLoader *m_Loader;
    std::string m_Key;
    std::unique_ptr<Stream> m_Stream;
    bool m_Done = false;
};

void JSModuleLoader::fetched(const std::string &key)
{
    auto it = m_Fetches.find(key);

    if (it == m_Fetches.end()) {
        return;
    }

    /* What comes next can ask for other files */
    std::unique_ptr<Fetch> fetch = std::move(it->second);
    m_Fetches.erase(it);

    v8::Isolate *cx = m_Cx;
    JSAutoEntry entry(cx);
    v8::HandleScope scope(cx);
    Failure failure;
    Module *module = nullptr;

    if (fetch->m_Failed) {
        if (fetch->m_Code > 0) {
            Fail(cx, &failure, Format("Failed to fetch the module %s (HTTP %d)",
                                      fetch->m_Location.url.c_str(),
                                      fetch->m_Code));
        } else {
            Fail(cx, &failure, Format("Failed to fetch the module %s",
                                      fetch->m_Location.url.c_str()));
        }
    } else {
        module = this->compile(fetch->m_Content.data(), fetch->m_Content.size(),
                               fetch->m_Location, true, &failure);
    }

    for (auto &graph : fetch->m_Waiting) {
        graph->pending--;

        if (graph->done) {
            continue;
        }

        if (!module) {
            this->fail(graph, failure);
            continue;
        }

        this->walk(graph, module);
        this->settle(graph);
    }
}
// }}}

// {{{ Registry
JSModuleLoader::Module *JSModuleLoader::lookup(const std::string &key)
{
    auto found = m_Registry.find(key);

    return found == m_Registry.end() ? nullptr : found->second.get();
}

JSModuleLoader::Module *JSModuleLoader::find(v8::Local<v8::Module> module)
{
    auto range = m_ByHash.equal_range(module->GetIdentityHash());

    for (auto it = range.first; it != range.second; ++it) {
        if (it->second->module == module) {
            return it->second;
        }
    }

    return nullptr;
}

JSModuleLoader::Module *JSModuleLoader::add(v8::Local<v8::Module> module,
                                            const Location &location,
                                            bool keep)
{
    Module *added = new Module();

    added->module.Reset(m_Cx, module);
    added->location = location;

    m_ByHash.emplace(module->GetIdentityHash(), added);

    if (keep) {
        m_Registry[KeyOf(location)].reset(added);
    } else {
        m_Inline.emplace_back(added);
    }

    return added;
}

JSModuleLoader::Module *JSModuleLoader::compile(const char *data,
                                                size_t len,
                                                const Location &location,
                                                bool keep,
                                                Failure *failure)
{
    v8::Isolate *cx                = m_Cx;
    v8::Local<v8::Context> context = cx->GetCurrentContext();
    v8::Local<v8::String> source;
    v8::Local<v8::String> url = JSUtils::NewString(cx, location.url.c_str());
    std::string transpiled;

    /* A TypeScript file is the JS that is left once its types are removed */
    if (location.kind == kKind_JavaScript
        && IsTypeScriptPath(location.url.c_str())) {
        JSAutoCatch tc(cx);

        if (!TranspileTypeScript(cx, data ? data : "", data ? len : 0,
                                 location.url.c_str(), &transpiled)) {
            if (tc.caught()) {
                failure->error   = tc.exception();
                failure->message = tc.message();
            } else {
                Fail(cx, failure, Format("Failed to read the types of %s",
                                         location.url.c_str()));
            }
            return nullptr;
        }

        data = transpiled.data();
        len  = transpiled.size();
    }

    if (len > static_cast<size_t>(v8::String::kMaxLength)
        || !v8::String::NewFromUtf8(cx, data ? data : "",
                                    v8::NewStringType::kNormal,
                                    static_cast<int>(data ? len : 0))
                .ToLocal(&source)) {
        Fail(cx, failure, Format("The module %s is too long", location.url.c_str()));
        return nullptr;
    }

    JSAutoCatch tc(cx);

    if (location.kind == kKind_JSON) {
        v8::Local<v8::Value> value;

        if (!v8::JSON::Parse(context, source).ToLocal(&value)) {
            failure->error   = tc.exception();
            failure->message = tc.message();
            return nullptr;
        }

        std::vector<v8::Local<v8::String>> exported;
        exported.push_back(JSUtils::Name(cx, "default"));

        Module *added = this->add(
            v8::Module::CreateSyntheticModule(cx, url, exported,
                                              JSModuleLoader::SyntheticSteps),
            location, keep);

        added->exports.Reset(cx, value);

        return added;
    }

    v8::ScriptOrigin origin(url, 0, 0, false, -1, v8::Local<v8::Value>(), false,
                            false, true);
    JSCodeCache::Compilation cache(cx, data ? data : "", data ? len : 0,
                                   JSCodeCache::Compilation::kKind_Module);
    v8::ScriptCompiler::Source text(source, origin, cache.data());
    v8::Local<v8::Module> module;

    if (!v8::ScriptCompiler::CompileModule(cx, &text, cache.options())
             .ToLocal(&module)) {
        failure->error   = tc.exception();
        failure->message = tc.message();
        return nullptr;
    }

    cache.done(text, module->GetUnboundModuleScript());

    return this->add(module, location, keep);
}
// }}}

// {{{ Graphs
static JSModuleLoader *LoaderOf(v8::Isolate *cx)
{
    NidiumJS *njs = NidiumJS::GetObject(cx);

    return njs ? njs->getModuleLoader() : nullptr;
}

/* { type: "json" } : every |step| values, a name then what it's set to */
static bool ReadAttributes(v8::Isolate *cx,
                           v8::Local<v8::FixedArray> attributes,
                           int step,
                           bool *json)
{
    v8::Local<v8::Context> context = cx->GetCurrentContext();

    *json = false;

    for (int i = 0; i + 1 < attributes->Length(); i += step) {
        std::string name
            = ToStdString(cx, attributes->Get(i).As<v8::Value>());
        std::string value
            = ToStdString(cx, attributes->Get(i + 1).As<v8::Value>());

        if (name != "type") {
            continue;
        }

        if (value != "json") {
            return false;
        }

        *json = true;
    }

    return true;
}

void JSModuleLoader::walk(const std::shared_ptr<Graph> &graph, Module *module)
{
    v8::Isolate *cx = m_Cx;

    if (graph->done || !graph->visited.insert(module).second) {
        return;
    }

    v8::HandleScope scope(cx);
    v8::Local<v8::Module> jsmodule = module->module.Get(cx);

    if (!module->resolved && jsmodule->IsSourceTextModule()) {
        v8::Local<v8::Context> context     = cx->GetCurrentContext();
        v8::Local<v8::FixedArray> requests = jsmodule->GetModuleRequests();
        std::vector<Location> imports;

        for (int i = 0; i < requests->Length(); i++) {
            v8::Local<v8::ModuleRequest> request
                = requests->Get(i).As<v8::ModuleRequest>();
            std::string specifier = ToStdString(cx, request->GetSpecifier());
            Location location;
            Failure failure;
            std::string error;
            bool json;

            /* A name, what it's set to and where, for each */
            if (!ReadAttributes(cx, request->GetImportAttributes(), 3, &json)) {
                Fail(cx, &failure, Format("Unsupported type of module for \"%s\"",
                                          specifier.c_str()));
                this->fail(graph, failure);
                return;
            }

            if (!this->resolve(specifier, module->location.url, json, &location,
                               &error)) {
                Fail(cx, &failure, error);
                this->fail(graph, failure);
                return;
            }

            imports.push_back(location);
        }

        module->imports  = std::move(imports);
        module->resolved = true;
    }

    /* Not a reference : a module that is compiled is added to the registry */
    for (size_t i = 0; i < module->imports.size() && !graph->done; i++) {
        Location location = module->imports[i];

        this->require(graph, location);
    }
}

void JSModuleLoader::require(const std::shared_ptr<Graph> &graph,
                             const Location &location)
{
    v8::Isolate *cx = m_Cx;
    std::string key = KeyOf(location);
    Module *module  = this->lookup(key);

    if (module) {
        this->walk(graph, module);
        return;
    }

    auto pending = m_Fetches.find(key);

    if (pending != m_Fetches.end()) {
        pending->second->m_Waiting.push_back(graph);
        graph->pending++;
        return;
    }

    v8::HandleScope scope(cx);
    Failure failure;

    if (location.kind == kKind_Native) {
        module = this->loadNative(location, &failure);
    } else if (location.kind == kKind_CommonJS) {
        module = this->loadCommonJS(location, &failure);
    } else if (location.kind == kKind_Import) {
        module = this->loadImport(location, &failure);
    } else {
        Path path(location.url.c_str(), true);
        std::unique_ptr<Stream> stream(path.path() ? path.CreateStream()
                                                   : nullptr);

        if (!stream) {
            Fail(cx, &failure, Format("Cannot read the module %s",
                                      location.url.c_str()));
            this->fail(graph, failure);
            return;
        }

        if (!path.GetScheme()->AllowSyncStream()) {
            Fetch *fetch = new Fetch(this, key, location, std::move(stream));

            fetch->m_Waiting.push_back(graph);
            graph->pending++;

            m_Fetches[key].reset(fetch);
            fetch->start();

            return;
        }

        char *data = nullptr;
        size_t len = 0;

        if (!stream->getContentSync(&data, &len)) {
            free(data);
            Fail(cx, &failure, Format("Failed to read the module %s",
                                      location.url.c_str()));
            this->fail(graph, failure);
            return;
        }

        if (location.kind == kKind_JavaScript
            && IsCommonJS(location.url, data ? data : "", data ? len : 0)) {
            free(data);
            module = this->loadCommonJS(location, &failure);
        } else {
            module = this->compile(data, len, location, true, &failure);
            free(data);
        }
    }

    if (!module) {
        this->fail(graph, failure);
        return;
    }

    this->walk(graph, module);
}

void JSModuleLoader::fail(const std::shared_ptr<Graph> &graph,
                          const Failure &failure)
{
    v8::Isolate *cx = m_Cx;

    if (graph->done) {
        return;
    }

    graph->done   = true;
    graph->failed = true;

    v8::Local<v8::Value> error = failure.error;

    if (error.IsEmpty()) {
        error = v8::Undefined(cx);
    }

    if (graph->sync) {
        graph->error.Reset(cx, error);
        return;
    }

    if (graph->dynamic) {
        (void)graph->resolver.Get(cx)->Reject(cx->GetCurrentContext(), error);
        return;
    }

    JSUtils::ReportUncaught(cx, error, failure.message);
}

/* The module each import of a module stands for : they are all there */
v8::MaybeLocal<v8::Module>
JSModuleLoader::ResolveHook(v8::Local<v8::Context> context,
                            size_t index,
                            v8::Local<v8::Module> referrer)
{
    v8::Isolate *cx        = v8::Isolate::GetCurrent();
    JSModuleLoader *loader = LoaderOf(cx);
    Module *from           = loader ? loader->find(referrer) : nullptr;
    Module *module         = nullptr;

    if (from && index < from->imports.size()) {
        module = loader->lookup(KeyOf(from->imports[index]));
    }

    if (!module) {
        JSUtils::ReportError(cx, "A module was not loaded");
        return v8::MaybeLocal<v8::Module>();
    }

    return module->module.Get(cx);
}

bool JSModuleLoader::link(Module *module,
                          Failure *failure,
                          v8::Local<v8::Promise> *promise)
{
    v8::Isolate *cx                = m_Cx;
    v8::Local<v8::Context> context = cx->GetCurrentContext();
    v8::Local<v8::Module> jsmodule = module->module.Get(cx);
    JSAutoCatch tc(cx);

    /*
        What a module throws rejects the promise of its evaluation. The one of
        a main module is handled by nobody : it's reported with the other
        unhandled rejections.
    */
    if (!jsmodule
             ->InstantiateModule(
                 context, static_cast<v8::Module::ResolveModuleByIndexCallback>(
                              JSModuleLoader::ResolveHook))
             .FromMaybe(false)
        || !jsmodule->Evaluate(context).ToLocal(promise)) {
        failure->error   = tc.exception();
        failure->message = tc.message();

        return false;
    }

    return true;
}

void JSModuleLoader::settle(const std::shared_ptr<Graph> &graph)
{
    v8::Isolate *cx = m_Cx;

    if (graph->done || graph->pending > 0) {
        return;
    }

    if (!graph->root) {
        graph->root = this->lookup(KeyOf(graph->rootLocation));
    }

    if (graph->dynamic) {
        /*
            Linked and evaluated by a job : never during the import() call.
            The graph isn't done until then.
        */
        graph->done = true;

        cx->EnqueueMicrotask(JSModuleLoader::FinishDynamic,
                             new std::shared_ptr<Graph>(graph));
        return;
    }

    graph->done = true;

    v8::HandleScope scope(cx);
    v8::Local<v8::Promise> promise;
    Failure failure;

    if (!graph->root || !this->link(graph->root, &failure, &promise)) {
        graph->failed = true;
        JSUtils::ReportUncaught(cx,
                                failure.error.IsEmpty()
                                    ? v8::Local<v8::Value>(v8::Undefined(cx))
                                    : failure.error,
                                failure.message);
    }
}

void JSModuleLoader::FinishDynamic(void *data)
{
    std::shared_ptr<Graph> *held = static_cast<std::shared_ptr<Graph> *>(data);
    std::shared_ptr<Graph> graph = *held;

    delete held;

    JSModuleLoader *loader = graph->loader;
    v8::Isolate *cx        = loader->m_Cx;
    v8::HandleScope scope(cx);
    v8::Local<v8::Context> context            = cx->GetCurrentContext();
    v8::Local<v8::Promise::Resolver> resolver = graph->resolver.Get(cx);
    v8::Local<v8::Promise> promise;
    Failure failure;

    if (!graph->root || !loader->link(graph->root, &failure, &promise)) {
        (void)resolver->Reject(context,
                               failure.error.IsEmpty()
                                   ? v8::Local<v8::Value>(v8::Undefined(cx))
                                   : failure.error);
        return;
    }

    /* The promise of import() is the namespace, once the module ran */
    v8::Local<v8::Array> state = v8::Array::New(cx, 2);

    (void)state->Set(context, 0, resolver);
    (void)state->Set(context, 1,
                     graph->root->module.Get(cx)->GetModuleNamespace());

    v8::Local<v8::Function> fulfilled, rejected;

    if (v8::Function::New(context, OnDynamicFulfilled, state).ToLocal(&fulfilled)
        && v8::Function::New(context, OnDynamicRejected, state)
               .ToLocal(&rejected)) {
        (void)promise->Then(context, fulfilled, rejected);
    }
}

void JSModuleLoader::OnDynamicFulfilled(
    const v8::FunctionCallbackInfo<v8::Value> &info)
{
    v8::Isolate *cx                = info.GetIsolate();
    v8::Local<v8::Context> context = cx->GetCurrentContext();
    v8::Local<v8::Array> state     = info.DataV2().As<v8::Value>().As<v8::Array>();
    v8::Local<v8::Value> resolver, ns;

    if (state->Get(context, 0).ToLocal(&resolver)
        && state->Get(context, 1).ToLocal(&ns)) {
        (void)resolver.As<v8::Promise::Resolver>()->Resolve(context, ns);
    }
}

void JSModuleLoader::OnDynamicRejected(
    const v8::FunctionCallbackInfo<v8::Value> &info)
{
    v8::Isolate *cx                = info.GetIsolate();
    v8::Local<v8::Context> context = cx->GetCurrentContext();
    v8::Local<v8::Array> state     = info.DataV2().As<v8::Value>().As<v8::Array>();
    v8::Local<v8::Value> resolver;

    if (state->Get(context, 0).ToLocal(&resolver)) {
        (void)resolver.As<v8::Promise::Resolver>()->Reject(context, info[0]);
    }
}
// }}}

// {{{ Hooks
/* import() */
v8::MaybeLocal<v8::Promise>
JSModuleLoader::ImportHook(v8::Local<v8::Context> context,
                           v8::Local<v8::Data> hostDefined,
                           v8::Local<v8::Value> referrer,
                           v8::Local<v8::String> specifier,
                           v8::Local<v8::FixedArray> attributes)
{
    v8::Isolate *cx        = v8::Isolate::GetCurrent();
    JSModuleLoader *loader = LoaderOf(cx);
    v8::Local<v8::Promise::Resolver> resolver;

    if (!v8::Promise::Resolver::New(context).ToLocal(&resolver)) {
        return v8::MaybeLocal<v8::Promise>();
    }

    auto reject = [&](const std::string &message) {
        (void)resolver->Reject(
            context,
            v8::Exception::Error(JSUtils::NewString(cx, message.c_str())));

        return resolver->GetPromise();
    };

    if (!loader || loader->m_Cx != cx) {
        return reject("Modules can't be imported from a thread");
    }

    std::string name = ToStdString(cx, specifier);
    std::string from = ToStdString(cx, referrer);
    std::string error;
    bool json;

    /* A name and what it's set to, for each */
    if (!ReadAttributes(cx, attributes, 2, &json)) {
        return reject(
            Format("Unsupported type of module for \"%s\"", name.c_str()));
    }

    std::shared_ptr<Graph> graph = std::make_shared<Graph>();

    graph->loader  = loader;
    graph->dynamic = true;
    graph->resolver.Reset(cx, resolver);

    if (!loader->resolve(name, from, json, &graph->rootLocation, &error)) {
        return reject(error);
    }

    loader->require(graph, graph->rootLocation);
    loader->settle(graph);

    return resolver->GetPromise();
}

/* import.meta */
void JSModuleLoader::MetaHook(v8::Local<v8::Context> context,
                              v8::Local<v8::Module> module,
                              v8::Local<v8::Object> meta)
{
    v8::Isolate *cx        = v8::Isolate::GetCurrent();
    JSModuleLoader *loader = LoaderOf(cx);
    Module *known          = loader ? loader->find(module) : nullptr;

    if (!known) {
        return;
    }

    const std::string &filename = known->location.url;

    /* A file of the disk has no scheme */
    std::string url = filename;

    if (Core::Path::IsAbsolutePath(url.c_str())) {
        url = "file://" + url;
    }

    std::string dir = filename;
    size_t slash    = dir.find_last_of('/');

    if (slash != std::string::npos && slash > 0) {
        dir.erase(slash);
    }

    (void)meta->CreateDataProperty(context, JSUtils::Name(cx, "url"),
                                   JSUtils::NewString(cx, url.c_str()));
    (void)meta->CreateDataProperty(context, JSUtils::Name(cx, "filename"),
                                   JSUtils::NewString(cx, filename.c_str()));
    (void)meta->CreateDataProperty(context, JSUtils::Name(cx, "dirname"),
                                   JSUtils::NewString(cx, dir.c_str()));
}
// }}}

// {{{ Main modules
bool JSModuleLoader::evaluate(const char *data,
                              size_t len,
                              const char *location,
                              bool isInline)
{
    v8::Isolate *cx = m_Cx;
    JSAutoEntry entry(cx);
    v8::HandleScope scope(cx);
    Path path(location, true);
    Location where;

    where.url = path.path() ? path.path() : location;

    Module *module = isInline ? nullptr : this->lookup(KeyOf(where));

    if (!module) {
        Failure failure;

        module = this->compile(data, len, where, !isInline, &failure);

        if (!module) {
            JSUtils::ReportUncaught(cx, failure.error, failure.message);
            return false;
        }
    }

    std::shared_ptr<Graph> graph = std::make_shared<Graph>();

    graph->loader       = this;
    graph->root         = module;
    graph->rootLocation = where;

    this->walk(graph, module);
    this->settle(graph);

    return !graph->failed;
}

/*
    require() of an ES module : everything it imports must be there at once,
    and it must not await.
*/
bool JSModuleLoader::requireSync(const char *data,
                                 size_t len,
                                 const char *location,
                                 v8::Local<v8::Value> *ns)
{
    v8::Isolate *cx                = m_Cx;
    v8::Local<v8::Context> context = cx->GetCurrentContext();
    Path path(location, true);
    Location where;

    where.url = path.path() ? path.path() : location;

    Module *module = this->lookup(KeyOf(where));

    if (!module) {
        Failure failure;

        module = this->compile(data, len, where, true, &failure);

        if (!module) {
            JSUtils::Throw(cx, failure.error.IsEmpty()
                                   ? v8::Local<v8::Value>(v8::Undefined(cx))
                                   : failure.error);
            return false;
        }
    }

    v8::Local<v8::Module> jsmodule = module->module.Get(cx);

    if (jsmodule->GetStatus() == v8::Module::kUninstantiated) {
        std::shared_ptr<Graph> graph = std::make_shared<Graph>();

        graph->loader       = this;
        graph->root         = module;
        graph->rootLocation = where;
        graph->sync         = true;

        this->walk(graph, module);

        if (graph->failed) {
            JSUtils::Throw(cx, graph->error.Get(cx));
            return false;
        }

        /* Nothing more happens to it : the files that come are only kept */
        graph->done = true;

        if (graph->pending > 0) {
            return JSUtils::ReportError(
                cx,
                "Cannot require() ES module \"%s\" with asynchronous dependencies",
                where.url.c_str());
        }

        /* What doesn't link is thrown */
        if (!jsmodule
                 ->InstantiateModule(
                     context,
                     static_cast<v8::Module::ResolveModuleByIndexCallback>(
                         JSModuleLoader::ResolveHook))
                 .FromMaybe(false)) {
            return false;
        }
    }

    if (jsmodule->GetStatus() == v8::Module::kInstantiated) {
        v8::Local<v8::Value> result;

        if (!jsmodule->Evaluate(context).ToLocal(&result)) {
            return false;
        }

        /* What a module throws rejects the promise of its evaluation */
        if (result->IsPromise()) {
            v8::Local<v8::Promise> promise = result.As<v8::Promise>();

            if (promise->State() == v8::Promise::kRejected) {
                promise->MarkAsHandled();
                JSUtils::Throw(cx, promise->Result());
                return false;
            }

            if (promise->State() == v8::Promise::kPending) {
                return JSUtils::ReportError(
                    cx, "Cannot require() ES module \"%s\" : it awaits",
                    where.url.c_str());
            }
        }
    }

    if (jsmodule->GetStatus() == v8::Module::kErrored) {
        JSUtils::Throw(cx, jsmodule->GetException());
        return false;
    }

    *ns = jsmodule->GetModuleNamespace();

    return true;
}

bool JSModuleLoader::HasESMSyntax(const char *source, size_t len)
{
    return source && HasModuleSyntax(source, len);
}

bool JSModuleLoader::evaluateFile(const char *location)
{
    std::string content;

    if (!ReadFile(location, &content)) {
        return false;
    }

    return this->evaluate(content.data(), content.size(), location);
}

bool JSModuleLoader::IsModuleFile(const char *location)
{
    if (!location) {
        return false;
    }
    if (EndsWith(location, ".mjs") || EndsWith(location, ".mts")) {
        return true;
    }
    if (EndsWith(location, ".cjs") || EndsWith(location, ".cts")) {
        return false;
    }

    /* By what it has : a script can neither import nor export */
    std::string content;

    return ReadFile(location, &content)
           && HasModuleSyntax(content.data(), content.size());
}
// }}}

void JSModuleLoader::InstallHooks(v8::Isolate *cx)
{
    cx->SetHostImportModuleDynamicallyCallback(JSModuleLoader::ImportHook);
    cx->SetHostInitializeImportMetaObjectCallback(JSModuleLoader::MetaHook);
}

JSModuleLoader::JSModuleLoader(v8::Isolate *cx) : m_Cx(cx)
{
}

JSModuleLoader::~JSModuleLoader()
{
    /* With what they keep alive, before the context goes */
    m_Fetches.clear();
    m_ByHash.clear();
    m_Inline.clear();
    m_Registry.clear();

    for (void *library : m_Libraries) {
        dlclose(library);
    }
}

} // namespace Binding
} // namespace Nidium
