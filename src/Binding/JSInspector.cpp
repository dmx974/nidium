/*
   Copyright 2026 Nidium. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSInspector.h"
#include "Binding/JSModules.h"
#include "Binding/NidiumJS.h"

#include <v8-inspector.h>

#include <chrono>
#include <memory>
#include <string>
#include <vector>

namespace Nidium {
namespace Binding {

namespace {

/* The one context group of nidium : the main context */
constexpr int kContextGroup = 1;

class Inspector final : public v8_inspector::V8InspectorClient,
                        public v8_inspector::V8Inspector::Channel
{
public:
    explicit Inspector(v8::Isolate *cx) : m_Cx(cx)
    {
        v8::HandleScope scope(cx);
        v8::Local<v8::Context> context = cx->GetCurrentContext();

        m_Inspector = v8_inspector::V8Inspector::create(cx, this);

        static const char name[] = "nidium";
        m_Inspector->contextCreated(v8_inspector::V8ContextInfo(
            context, kContextGroup,
            v8_inspector::StringView(reinterpret_cast<const uint8_t *>(name), sizeof(name) - 1)));
        m_Context.Reset(cx, context);
    }

    /* The session of RemoteDebug.js */
    void connect()
    {
        if (!m_Session) {
            m_Session = m_Inspector->connect(kContextGroup, this, v8_inspector::StringView(),
                                             v8_inspector::V8Inspector::kFullyTrusted);
        }
    }

    void disconnect()
    {
        m_Session.reset();
        m_OnMessage.Reset();
        m_Pump.Reset();
    }

    ~Inspector() override
    {
        m_Session.reset();
        if (!m_Context.IsEmpty()) {
            v8::HandleScope scope(m_Cx);
            m_Inspector->contextDestroyed(m_Context.Get(m_Cx));
        }
        m_Inspector.reset();
        m_Context.Reset();
        m_OnMessage.Reset();
        m_Pump.Reset();
    }

    void setOnMessage(v8::Local<v8::Function> fn)
    {
        m_OnMessage.Reset(m_Cx, fn);
    }

    void setPump(v8::Local<v8::Function> fn)
    {
        if (fn.IsEmpty()) {
            m_Pump.Reset();
        } else {
            m_Pump.Reset(m_Cx, fn);
        }
    }

    void dispatch(const std::vector<uint16_t> &message)
    {
        if (!m_Session) {
            return;
        }
        m_Session->dispatchProtocolMessage(
            v8_inspector::StringView(message.data(), message.size()));
    }

    // {{{ V8InspectorClient
    void runMessageLoopOnPause(int contextGroupId) override
    {
        if (m_Paused) {
            return;
        }

        m_Paused = true;
        m_Quit   = false;

        while (!m_Quit && !m_Pump.IsEmpty()) {
            v8::HandleScope scope(m_Cx);
            v8::Local<v8::Value> rval;
            v8::Local<v8::Function> pump = m_Pump.Get(m_Cx);

            if (!JSUtils::CallFunctionValue(m_Cx, v8::Local<v8::Object>(), pump, {}, &rval)) {
                break;
            }
            /* Nobody to resume it anymore */
            if (!rval.IsEmpty() && rval->IsFalse()) {
                break;
            }
        }

        m_Paused = false;
    }

    void quitMessageLoopOnPause() override
    {
        m_Quit = true;
    }

    v8::Local<v8::Context> ensureDefaultContextInGroup(int contextGroupId) override
    {
        return m_Context.Get(m_Cx);
    }

    double currentTimeMS() override
    {
        return static_cast<double>(
                   std::chrono::duration_cast<std::chrono::microseconds>(
                       std::chrono::system_clock::now().time_since_epoch())
                       .count())
               / 1000.0;
    }
    // }}}

    // {{{ Channel
    void sendResponse(int callId, std::unique_ptr<v8_inspector::StringBuffer> message) override
    {
        send(message->string());
    }

    void sendNotification(std::unique_ptr<v8_inspector::StringBuffer> message) override
    {
        send(message->string());
    }

    void flushProtocolNotifications() override
    {
    }
    // }}}

private:
    void send(v8_inspector::StringView text)
    {
        if (m_OnMessage.IsEmpty()) {
            return;
        }

        v8::HandleScope scope(m_Cx);
        v8::Local<v8::String> str;

        if (text.is8Bit()) {
            str = v8::String::NewFromOneByte(m_Cx, text.characters8(), v8::NewStringType::kNormal,
                                             static_cast<int>(text.length()))
                      .ToLocalChecked();
        } else {
            str = v8::String::NewFromTwoByte(m_Cx, text.characters16(), v8::NewStringType::kNormal,
                                             static_cast<int>(text.length()))
                      .ToLocalChecked();
        }

        v8::Local<v8::Value> args[] = { str };
        v8::Local<v8::Function> fn = m_OnMessage.Get(m_Cx);

        JSUtils::CallFunctionValue(m_Cx, v8::Local<v8::Object>(), fn, args, nullptr);
    }

    v8::Isolate *m_Cx;
    std::unique_ptr<v8_inspector::V8Inspector> m_Inspector;
    std::unique_ptr<v8_inspector::V8InspectorSession> m_Session;
    v8::Global<v8::Context> m_Context;
    v8::Global<v8::Function> m_OnMessage;
    v8::Global<v8::Function> m_Pump;
    bool m_Paused = false;
    bool m_Quit   = false;
};

Inspector *g_Inspector = nullptr;

} // namespace

bool JSInspector::JSStatic_connect(v8::Isolate *cx, JSCallArgs &args)
{
    if (args.length() < 1 || !args[0]->IsFunction()) {
        JSUtils::ReportError(cx, "connect(onMessage) : a function is expected");
        return false;
    }

    if (g_Inspector == nullptr) {
        g_Inspector = new Inspector(cx);
    }

    g_Inspector->connect();
    g_Inspector->setOnMessage(args[0].As<v8::Function>());
    args.rval().setBoolean(true);

    return true;
}

bool JSInspector::JSStatic_dispatch(v8::Isolate *cx, JSCallArgs &args)
{
    if (g_Inspector == nullptr) {
        JSUtils::ReportError(cx, "dispatch() : not connected");
        return false;
    }
    if (args.length() < 1 || !args[0]->IsString()) {
        JSUtils::ReportError(cx, "dispatch(message) : a string is expected");
        return false;
    }

    v8::Local<v8::String> str = args[0].As<v8::String>();
    std::vector<uint16_t> message(str->Length());

    if (!message.empty()) {
        str->Write(cx, 0, str->Length(), message.data());
    }

    g_Inspector->dispatch(message);
    args.rval().setUndefined();

    return true;
}

bool JSInspector::JSStatic_setPump(v8::Isolate *cx, JSCallArgs &args)
{
    if (g_Inspector == nullptr) {
        JSUtils::ReportError(cx, "setPump() : not connected");
        return false;
    }

    if (args.length() >= 1 && args[0]->IsFunction()) {
        g_Inspector->setPump(args[0].As<v8::Function>());
    } else {
        g_Inspector->setPump(v8::Local<v8::Function>());
    }
    args.rval().setUndefined();

    return true;
}

bool JSInspector::JSStatic_disconnect(v8::Isolate *cx, JSCallArgs &args)
{
    if (g_Inspector != nullptr) {
        g_Inspector->disconnect();
    }
    args.rval().setUndefined();

    return true;
}

void JSInspector::Shutdown()
{
    delete g_Inspector;
    g_Inspector = nullptr;
}

JSFunctionSpec *JSInspector::ListStaticMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN_STATIC(JSInspector, connect, 1),
        CLASSMAPPER_FN_STATIC(JSInspector, dispatch, 1),
        CLASSMAPPER_FN_STATIC(JSInspector, setPump, 1),
        CLASSMAPPER_FN_STATIC(JSInspector, disconnect, 0),
        JS_FS_END
    };

    return funcs;
}

void JSInspector::RegisterObject(v8::Isolate *cx)
{
    JSModules::RegisterEmbedded("Inspector", JSInspector::RegisterModule);

    /*
        Made with the context, before its first script : V8 only tells a session about the scripts
        compiled in a context it knew (the others have no context group), so the ones of the
        application are there when a client connects later. Without a session, it costs nothing.
    */
    if (g_Inspector == nullptr && !cx->GetCurrentContext().IsEmpty()) {
        g_Inspector = new Inspector(cx);
    }
}

v8::Local<v8::Object> JSInspector::RegisterModule(v8::Isolate *cx)
{
    return JSInspector::ExposeObject(cx, "Inspector");
}

} // namespace Binding
} // namespace Nidium
