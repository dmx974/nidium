/*
   Copyright 2026 Nidium. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jsinspector_h__
#define binding_jsinspector_h__

#include "Binding/ClassMapper.h"

namespace Nidium {
namespace Binding {

/*
    The inspector of V8 for the main context (require("Inspector")), what
    RemoteDebug.js forwards the Debugger domain to when the engine is V8 :

    - connect(onMessage) : one session. onMessage(string) gets each response
      and notification of V8, as the text of the protocol.
    - dispatch(string) : a message of the protocol, for V8.
    - setPump(fn) : what a pause runs until the client resumes (fn() handles
      the sockets of the DevTools server; false : nobody is connected anymore,
      the pause ends). Nothing else of the loop runs meanwhile.
    - disconnect()
*/
class JSInspector : public ClassMapper<JSInspector>
{
public:
    static void RegisterObject(v8::Isolate *cx);
    static v8::Local<v8::Object> RegisterModule(v8::Isolate *cx);
    static JSFunctionSpec *ListStaticMethods();
    /* Before the context is destroyed */
    static void Shutdown();

protected:
    NIDIUM_DECL_JSCALL_STATIC(connect);
    NIDIUM_DECL_JSCALL_STATIC(dispatch);
    NIDIUM_DECL_JSCALL_STATIC(setPump);
    NIDIUM_DECL_JSCALL_STATIC(disconnect);
};

} // namespace Binding
} // namespace Nidium

#endif
