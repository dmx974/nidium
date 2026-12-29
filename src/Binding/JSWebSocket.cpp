/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSWebSocket.h"

#include <stdlib.h>
#include <stdbool.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>

#include <vector>

#include <nl_events_loop.h>

#include "Net/HTTP.h"
#include "Core/Utils.h"
#include "Binding/JSUtils.h"
#include "Binding/NidiumJS.h"

using Nidium::Net::WebSocketServer;
using Nidium::Net::WebSocketClientConnection;
using Nidium::Net::HTTPClientConnection;
using Nidium::Net::HTTPResponse;

namespace Nidium {
namespace Binding {

// {{{ Preamble
#define SET_PROP(where, name, val)                                    \
    JSUtils::DefineProperty(cx, where, (const char *)name, val, NULL, NULL, \
                      JSPROP_PERMANENT | JSPROP_READONLY | JSPROP_ENUMERATE)


// }}}

// {{{ JSWebSocketServer
JSWebSocketServer::JSWebSocketServer(const char *host,
                                     unsigned short port)
{
    m_WebSocketServer = new WebSocketServer(port, host);
    m_WebSocketServer->addListener(this);
}

JSWebSocketClientConnection *
    JSWebSocketServer::createClient(WebSocketClientConnection *client)
{

    JSWebSocketClientConnection *wscc
        = new JSWebSocketClientConnection(client, this);
    JSWebSocketClientConnection::CreateObject(m_Cx, wscc);

    wscc->root();

    m_Clients.insert(wscc);

    client->setData(wscc);

    return wscc;
}

v8::Local<v8::Object> JSWebSocketServer::requestObject(HTTPClientConnection *con,
                                                       bool handshake)
{
    v8::Isolate *cx               = m_Cx;
    v8::Local<v8::Object> request = JSUtils::NewObject(cx);
    v8::Local<v8::Object> headers = JSUtils::NewObject(cx);

    /* The names are in lower case */
    for (const Net::HTTPHeaders::Field &field : con->headers().fields()) {
        if (!JSUtils::DefineProperty(
                cx, headers, field.name.c_str(),
                JSUtils::NewStringLatin1(cx, field.value.data(),
                                         field.value.size()),
                JSPROP_ENUMERATE)) {
            return v8::Local<v8::Object>();
        }
    }

    /* A handshake : its URL was saved before the parser was reset */
    std::string target = handshake
                             ? static_cast<WebSocketClientConnection *>(con)
                                   ->getRequestURL()
                             : con->getURL();
    if (target.empty()) {
        target = "/";
    }

    const char *method = con->getMethod();

    if (!JSUtils::DefineProperty(cx, request, "method",
                                 JSUtils::NewString(cx, method ? method : "GET"),
                                 JSPROP_ENUMERATE)
        || !JSUtils::DefineProperty(
            cx, request, "url",
            JSUtils::NewStringLatin1(cx, target.c_str(), target.size()),
            JSPROP_ENUMERATE)
        || !JSUtils::DefineProperty(cx, request, "headers", headers,
                                    JSPROP_ENUMERATE)) {
        return v8::Local<v8::Object>();
    }

    return request;
}

bool JSWebSocketServer::acceptUpgrade(HTTPClientConnection *con)
{
    v8::Isolate *cx = m_Cx;
    JSAutoEntry entry(cx);
    v8::HandleScope scope(cx);

    v8::Local<v8::Object> obj = this->getJSObject();
    v8::Local<v8::Value> callback;
    if (obj.IsEmpty()) {
        return false;
    }
    if (!JSUtils::GetProperty(cx, obj, "onupgrade", &callback)) {
        return false;
    }
    if (!callback->IsFunction()) {
        return true;
    }

    v8::Local<v8::Object> request = this->requestObject(con, true);
    if (request.IsEmpty()) {
        return false;
    }

    v8::Local<v8::Value> arg[1] = { request };
    v8::Local<v8::Value> rval;

    /* What throws refuses too */
    if (!JSUtils::CallFunctionValue(cx, obj, callback, arg, &rval)) {
        return false;
    }

    return !(!rval.IsEmpty() && rval->IsFalse());
}

bool JSWebSocketServer::answerRequest(HTTPClientConnection *con)
{
    v8::Isolate *cx = m_Cx;
    JSAutoEntry entry(cx);
    v8::HandleScope scope(cx);
    v8::Local<v8::Context> context = cx->GetCurrentContext();
    HTTPResponse *resp             = con->getResponse();

    v8::Local<v8::Object> obj = this->getJSObject();
    v8::Local<v8::Value> callback;
    if (obj.IsEmpty() || !resp || resp->isHeadersAlreadySent()) {
        return false;
    }
    if (!JSUtils::GetProperty(cx, obj, "onrequest", &callback)
        || !callback->IsFunction()) {
        return false;
    }

    v8::Local<v8::Object> request = this->requestObject(con);
    v8::Local<v8::Value> rval;
    v8::Local<v8::Value> body;
    uint16_t status = 200;

    if (request.IsEmpty()) {
        return false;
    }

    v8::Local<v8::Value> arg[1] = { request };

    if (!JSUtils::CallFunctionValue(cx, obj, callback, arg, &rval)) {
        status = 500;
    } else if (rval.IsEmpty() || rval->IsNullOrUndefined()) {
        /* The server answers plain HTTP and has nothing there : not found */
        status = 404;
    } else if (rval->IsString()) {
        /* A string : the body, as text */
        body = rval;
        resp->setHeader("Content-Type", "text/plain; charset=utf-8");
    } else if (rval->IsObject()) {
        /* { status, headers, body } */
        v8::Local<v8::Object> res = rval.As<v8::Object>();
        v8::Local<v8::Value> v;

        if (!JSUtils::GetProperty(cx, res, "status", &v)) {
            return false;
        }
        if (v->IsNumber()) {
            double code = v.As<v8::Number>()->Value();
            status = code >= 100 && code < 600 ? static_cast<uint16_t>(code) : 500;
        }

        if (!JSUtils::GetProperty(cx, res, "headers", &v)) {
            return false;
        }
        if (v->IsObject()) {
            v8::Local<v8::Object> headers = v.As<v8::Object>();
            v8::Local<v8::Array> keys;

            if (!JSUtils::OwnKeys(cx, headers, &keys)) {
                return false;
            }
            for (uint32_t i = 0; i < keys->Length(); i++) {
                v8::Local<v8::Value> name;
                v8::Local<v8::Value> value;
                v8::Local<v8::String> jname;
                v8::Local<v8::String> jvalue;

                if (!keys->Get(context, i).ToLocal(&name)
                    || !JSUtils::GetProperty(cx, headers, name, &value)
                    || !name->ToString(context).ToLocal(&jname)
                    || !value->ToString(context).ToLocal(&jvalue)) {
                    return false;
                }
                JSAutoByteString cname(cx, jname);
                JSAutoByteString cvalue(cx, jvalue);
                if (!cname.ptr() || !cvalue.ptr()) {
                    return false;
                }
                /* A header can't end the headers */
                if (strpbrk(cname.ptr(), "\r\n:") || strpbrk(cvalue.ptr(), "\r\n")) {
                    continue;
                }
                resp->setHeader(cname.ptr(), cvalue.ptr());
            }
        }

        if (!JSUtils::GetProperty(cx, res, "body", &body)) {
            return false;
        }
    } else {
        status = 404;
    }

    resp->setStatusCode(status);
    resp->setHeader("Connection", "close");

    if (!body.IsEmpty() && body->IsString()) {
        JSAutoByteString cbody(cx, body.As<v8::String>());

        if (!cbody.ptr()) {
            return false;
        }

        resp->end(cbody.ptr(), cbody.length());
    } else {
        resp->end();
    }

    return true;
}

void JSWebSocketServer::onMessage(const Core::SharedMessages::Message &msg)
{
    v8::Isolate *cx = m_Cx;

    v8::Local<v8::Value> oncallback;
    v8::Local<v8::Value> val;

    switch (msg.event()) {
        case NIDIUM_EVENT(WebSocketServer,
                          WebSocketServer::kEvents_ServerFrame): {
            v8::Local<v8::Value> arg[2];

            const char *data = static_cast<const char *>(msg.m_Args[2].toPtr());
            int len          = msg.m_Args[3].toInt();
            bool binary      = msg.m_Args[4].toBool();

            WebSocketClientConnection *client
                = static_cast<WebSocketClientConnection *>(
                    msg.m_Args[1].toPtr());

            JSWebSocketClientConnection *wscc =
                (JSWebSocketClientConnection *)client->getData();

            if (!wscc) {
                return;
            }
            v8::Local<v8::Object> obj = this->getJSObject();
            if (JSUtils::GetProperty(m_Cx, obj, "onmessage", &oncallback)
                && oncallback->IsFunction()) {

                v8::Local<v8::Value> jdata;
                v8::Local<v8::Object> event = JSUtils::NewObject(m_Cx);

                JSUtils::StrToJsval(m_Cx, data, len, &jdata,
                                    !binary ? "utf8" : NULL);
                NIDIUM_JSOBJ_SET_PROP(event, "data", jdata);

                arg[0] = JSUtils::ObjectOrNullValue(cx, wscc->getJSObject());
                arg[1] = JSUtils::ObjectOrNullValue(cx, event);

                JSUtils::CallFunctionValue(m_Cx, obj, oncallback, arg, &val);
            }

            break;
        }
        case NIDIUM_EVENT(WebSocketServer,
                          WebSocketServer::kEvents_ServerUpgrade): {
            /* Synchronous : the answer is the state of the message */
            if (!this->acceptUpgrade(static_cast<HTTPClientConnection *>(
                    msg.m_Args[1].toPtr()))) {
                const_cast<Core::SharedMessages::Message &>(msg).m_Priv
                    |= Core::Events::kEventStateFlag_prevented;
            }
            break;
        }
        case NIDIUM_EVENT(WebSocketServer,
                          WebSocketServer::kEvents_ServerRequest): {
            if (this->answerRequest(static_cast<HTTPClientConnection *>(
                    msg.m_Args[1].toPtr()))) {
                const_cast<Core::SharedMessages::Message &>(msg).m_Priv
                    |= Core::Events::kEventStateFlag_prevented;
            }
            break;
        }
        case NIDIUM_EVENT(WebSocketServer,
                          WebSocketServer::kEvents_ServerConnect): {
            v8::Local<v8::Value> arg[2];

            WebSocketClientConnection *con
                = static_cast<WebSocketClientConnection *>(msg.m_Args[1].toPtr());
            JSWebSocketClientConnection *wscc = this->createClient(con);

            arg[0] = JSUtils::ObjectOrNullValue(cx, wscc->getJSObject());
            /* onopen(client, request) : the URL and the headers of the handshake */
            arg[1] = JSUtils::ObjectOrNullValue(cx, this->requestObject(con, true));

            v8::Local<v8::Object> obj = this->getJSObject();

            JSOBJ_CALLFUNCNAME(obj, "onopen", arg);

            break;
        }
        case NIDIUM_EVENT(WebSocketServer,
                          WebSocketServer::kEvents_ServerClose): {
            WebSocketClientConnection *client
                = static_cast<WebSocketClientConnection *>(
                    msg.m_Args[1].toPtr());

            JSWebSocketClientConnection *wscc =
                (JSWebSocketClientConnection *)client->getData();

            if (!wscc) {
                return;
            }

            /* |client| is deleted once this returns */
            client->setData(nullptr);
            m_Clients.erase(wscc);
            wscc->connectionClosed();

            v8::Local<v8::Value> arg[1];
            v8::Local<v8::Object> jclient = wscc->getJSObject();
            v8::Local<v8::Object> obj = this->getJSObject();

            arg[0] = jclient;
            JSOBJ_CALLFUNCNAME(obj, "onclose", arg);

            wscc->unroot();

            break;
        }
        default:
            break;
    }
}

bool JSWebSocketServer::start()
{
    if (!m_WebSocketServer) return false;

    return m_WebSocketServer->start();
}

JSWebSocketServer::~JSWebSocketServer()
{
    /*
        Deleting the server deletes its connections without any event.
        This can run during a GC : the JS objects aren't used.
    */
    for (JSWebSocketClientConnection *client : m_Clients) {
        client->connectionClosed();
        client->unroot();
    }
    m_Clients.clear();

    delete m_WebSocketServer;
}

// }}}

// {{{ WebSocketServerClient implementation
JSWebSocketClientConnection::~JSWebSocketClientConnection()
{
    if (m_Server) {
        m_Server->forgetClient(this);
    }
}

bool JSWebSocketClientConnection::JS_send(v8::Isolate *cx, JSCallArgs &args)
{
    if (!m_WebSocketClientConnection) {
        /* Closed */
        args.rval().setInt32(-1);
        return true;
    }

    if (args[0]->IsString()) {
        JSAutoByteString cdata;
        v8::Local<v8::String> str = args[0].As<v8::String>();
        cdata.encodeUtf8(cx, str);

        m_WebSocketClientConnection->write(
                    reinterpret_cast<unsigned char *>(cdata.ptr()),
                    strlen(cdata.ptr()), false, NL_DATA_COPY);

        args.rval().setInt32(0);

    } else if (args[0]->IsObject()) {
        v8::Local<v8::Object> objdata = JSUtils::ToObjectOrNull(args[0]);

        if (objdata.IsEmpty() || !objdata->IsArrayBuffer()) {
            JSUtils::ReportError(cx,
                           "write() invalid data (must be either a string or "
                           "an ArrayBuffer)");
            return false;
        }
        uint32_t len  = objdata.As<v8::ArrayBuffer>()->ByteLength();

        uint8_t *data = JSUtils::BufferData(objdata);

        m_WebSocketClientConnection->write(static_cast<unsigned char *>(data),
                        len, true,
                        NL_DATA_COPY);

        args.rval().setInt32(0);

    } else {
        JSUtils::ReportError(
            cx,
            "write() invalid data (must be either a string or an ArrayBuffer)");
        return false;
    }

    return true;
}

bool JSWebSocketClientConnection::JS_close(v8::Isolate *cx, JSCallArgs &args)
{
    if (m_WebSocketClientConnection) {
        m_WebSocketClientConnection->close();
    }

    return true;
}


// }}}

// {{{ WebSocketServer implementation
JSWebSocketServer *JSWebSocketServer::Constructor(v8::Isolate *cx,
    JSCallArgs &args,
    v8::Local<v8::Object> obj)
{
    v8::Local<v8::String> url;
    v8::Local<v8::String> protocol;

    if (!ConvertArgs(cx, args, 1, &url, &protocol)) {
        return nullptr;
    }

    JSAutoByteString curl(cx, url);

    Net::HTTPURL parsed;

    /* Without a scheme : no SSL, port 80 */
    if (!curl.ptr()
        || !Net::HTTPURL::Parse(curl.ptr(), Net::HTTPURL::kFamily_WebSocket,
                                &parsed)) {
        JSUtils::ReportError(cx, "Invalid WebSocketServer URI : %s",
                           curl.ptr() ? curl.ptr() : "");
        return nullptr;
    }

    if (parsed.secure) {
        /* It would speak in clear */
        JSUtils::ReportError(cx, "WebSocketServer: wss:// isn't supported, the server has no TLS (use ws://)");
        return nullptr;
    }

    JSWebSocketServer *wss
        = new JSWebSocketServer(parsed.host.c_str(), parsed.port);

    if (!wss->start()) {
        JSUtils::ReportError(cx, "WebSocketServer: failed to bind on %s", curl.ptr());
        delete wss;
        return nullptr;
    }

    /* Workaround so we can call root() within ::Constructor */
    wss->m_Instance = obj;
    /*
        Server is listening at this point. Don't collect.
    */
    wss->root();

    return wss;
}

bool JSWebSocketServer::JSStatic_randomUUID(v8::Isolate *cx, JSCallArgs &args)
{
    std::array<unsigned char, 16> bytes = Core::Utils::RandBytes<16>();
    char uuid[37];

    /* RandBytes() leaves zeros when the generator fails : not a secret */
    bool zero = true;
    for (unsigned char b : bytes) zero = zero && b == 0;
    if (zero) {
        return JSUtils::ReportError(cx, "randomUUID() : no random bytes");
    }

    /* Version 4, variant 10 (RFC 9562) */
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    snprintf(uuid, sizeof(uuid),
             "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-"
             "%02x%02x%02x%02x%02x%02x",
             bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5],
             bytes[6], bytes[7], bytes[8], bytes[9], bytes[10], bytes[11],
             bytes[12], bytes[13], bytes[14], bytes[15]);

    args.rval().setString(JSUtils::NewString(cx, uuid));

    return true;
}

bool JSWebSocketServer::JS_pump(v8::Isolate *cx, JSCallArgs &args)
{
    int32_t timeout = 0;

    if (args.length() > 0 && !JSUtils::ToInt32(cx, args[0], &timeout)) {
        return false;
    }

    std::vector<nl_socket *> sockets;
    if (m_WebSocketServer->getSocket()) {
        sockets.push_back(m_WebSocketServer->getSocket());
    }
    for (auto &it : m_WebSocketServer->m_ClientConnections) {
        if (it.first->getSocket()) {
            sockets.push_back(it.first->getSocket());
        }
    }

    /*
        The events are fired synchronously : onopen, onmessage, onclose run now.
        What they throw is reported, not thrown by pump().
    */
    JSAutoCatch tc(cx);
    int handled = NL_loop_run_sockets(NidiumJS::GetNet(), sockets.data(),
                                       static_cast<int>(sockets.size()),
                                       timeout < 0 ? -1 : timeout);

    /* Called from JS, the jobs would only run once the outermost call ends :
       the replies a handler sends from a Promise go now */
    cx->PerformMicrotaskCheckpoint();

    if (tc.caught()) {
        JSUtils::ReportUncaught(cx, tc.exception(), tc.message());
        tc.reset();
    }

    args.rval().setInt32(handled);

    return true;
}

JSFunctionSpec *JSWebSocketServer::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSWebSocketServer, pump, 0),
        JS_FS_END
    };

    return funcs;
}

JSFunctionSpec *JSWebSocketServer::ListStaticMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN_STATIC(JSWebSocketServer, randomUUID, 0),
        JS_FS_END
    };

    return funcs;
}

JSFunctionSpec * JSWebSocketClientConnection::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSWebSocketClientConnection, send, 1),
        CLASSMAPPER_FN(JSWebSocketClientConnection, close, 0),
        JS_FS_END
    };

    return funcs;
}

void JSWebSocketServer::RegisterObject(v8::Isolate *cx)
{
    JSWebSocketServer::ExposeClass<1>(cx, "WebSocketServer");
    JSWebSocketClientConnection::ExposeClass(cx, "WebSocketClientConnection");
}

// }}}
} // namespace Binding
} // namespace Nidium
