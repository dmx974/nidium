/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jsmodules_h__
#define binding_jsmodules_h__

#include <string.h>

#include <string>
#include <unordered_map>
#include <vector>

#include "Binding/JSApi.h"
#include "Binding/JSModuleLoader.h"

#include "Core/Hash.h"

namespace Nidium {
    namespace Core {
        class Path;
    }
namespace Binding {

class JSModules;

// {{{ JSModule
class JSModule
{
public:
    JSModule(v8::Isolate *cx,
             JSModules *modules,
             JSModule *parent,
             const char *name);

    enum ModuleType
    {
        kModuleType_None,
        kModuleType_JS,
        kModuleType_Native,
        kModuleType_NativeEmbedded,
        kModuleType_JSON,
        kModuleType_NidiumComponent
    };

    char *m_AbsoluteDir;
    Core::Path *m_FilePath;
    char *m_Name;
    int m_ModuleType;
    bool m_Cached;

    /*
        The scope a JS module runs in (require, module, exports), or what a
        native or a JSON one exports. A root : a module lives as long as
        the context (it's found again by its path).
    */
    v8::Global<v8::Object> m_Exports;

    JSModule *m_Parent;
    JSModules *m_Modules;

    bool init();
    bool initJS();
    bool initMain();
    bool initNative();
    bool initNativeEmbedded();

    /*
        What the module |name| exports, for this one. False when it failed :
        something was thrown.
    */
    bool require(const char *name, v8::Local<v8::Value> *out);

    bool findModulePath();

    ~JSModule();

private:
    friend class JSModules;

    v8::Isolate *m_Cx;
    void *m_DLModule = nullptr;
    /* What its require() function finds it by, see JSModules::m_All */
    int m_Id = -1;

    /* The require() of this module */
    v8::Local<v8::Function> newRequire();
};
// }}}

// {{{ JSModules
class JSModules
{
public:
    friend class JSModule;

    JSModules(v8::Isolate *cx) : m_Main(NULL), m_Cx(cx)
    {
        m_Paths[0] = static_cast<const char *>("modules");
        m_Paths[1] = static_cast<const char *>("node_modules");
        memset(&m_EnvPaths[0], '\0', sizeof(m_EnvPaths));
    }

    JSModule *m_Main;
    /*
        The native modules of nidium are the ones import finds
        (JSModuleLoader::RegisterNative()) : one list for both
    */
    typedef JSModuleLoader::NativeCallback EmbeddedCallback;

    ~JSModules();

    void add(JSModule *module);
    void remove(JSModule *module);
    JSModule *find(JSModule *module);
    /* The module a require() function was made for */
    JSModule *byId(int id) const
    {
        return id >= 0 && id < static_cast<int>(m_All.size()) ? m_All[id]
                                                                : nullptr;
    }

    bool init();
    bool init(JSModule *module);

    static void RegisterEmbedded(const char *name,
                                 EmbeddedCallback registerCallback);
    static EmbeddedCallback FindEmbedded(const char *name);
    static bool GetFileContent(Core::Path *p, char **content, size_t *size);

private:
    Core::Hash<JSModule *> m_Cache;
    /*
        The module a name was resolved to, by where it was asked from (see
        JSModule::require()) : a require() that ran once finds it again
        without looking at the disk
    */
    std::unordered_map<std::string, JSModule *> m_Resolved;
    /* Every module that has a scope or exports : deleted with this object */
    std::vector<JSModule *> m_All;
    const char *m_Paths[2];
    char *m_EnvPaths[64];
    v8::Isolate *m_Cx;

    bool initJS(JSModule *cmodule);
    int own(JSModule *module);

    static std::string FindModuleInPath(JSModule *module, const char *path);
    static std::string FindPackageInPath(JSModule *module,
                                         const std::string &path);
    static bool LoadDirectoryModule(std::string &dir);

    static void DirName(std::string &source);
};
// }}}

} // namespace Binding
} // namespace Nidium

#endif
