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

#include <ape_events_loop.h>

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
    JS_DefineProperty(cx, where, (const char *)name, val, NULL, NULL, \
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

JSObject *JSWebSocketServer::requestObject(HTTPClientConnection *con,
                                           bool handshake)
{
    JSContext *cx = m_Cx;
    HTTPClientConnection::HTTPData *state = con->getHTTPState();

    JS::RootedObject request(cx, JS_NewPlainObject(cx));
    JS::RootedObject headers(cx, JS_NewPlainObject(cx));
    if (!request || !headers) {
        return nullptr;
    }

    /* The names are in lower case, the values end with a 0 */
    if (state->headers.list) {
        buffer *k, *v;
        APE_A_FOREACH(state->headers.list, k, v)
        {
            size_t len = v->used;
            if (len && v->data[len - 1] == '\0') len--;

            JS::RootedString str(
                cx, JS_NewStringCopyN(cx, reinterpret_cast<char *>(v->data), len));
            if (!str) {
                return nullptr;
            }
            JS::RootedValue val(cx, JS::StringValue(str));
            if (!JS_DefineProperty(cx, headers,
                                   reinterpret_cast<const char *>(k->data), val,
                                   JSPROP_ENUMERATE)) {
                return nullptr;
            }
        }
    }

    /* A handshake : its URL was saved before the HTTP state was reset */
    std::string target;
    if (handshake) {
        target = static_cast<WebSocketClientConnection *>(con)->getRequestURL();
    } else if (state->url && state->url->used) {
        target.assign(reinterpret_cast<char *>(state->url->data), state->url->used);
    }
    if (target.empty()) {
        target = "/";
    }
    JS::RootedString jurl(cx, JS_NewStringCopyN(cx, target.c_str(), target.size()));
    JS::RootedString method(cx, JS_NewStringCopyZ(cx,
        llhttp_method_name(static_cast<llhttp_method_t>(state->parser.method))));
    if (!jurl || !method) {
        return nullptr;
    }

    JS::RootedValue val(cx, JS::StringValue(method));
    if (!JS_DefineProperty(cx, request, "method", val, JSPROP_ENUMERATE)) {
        return nullptr;
    }
    val.setString(jurl);
    if (!JS_DefineProperty(cx, request, "url", val, JSPROP_ENUMERATE)) {
        return nullptr;
    }
    val.setObject(*headers);
    if (!JS_DefineProperty(cx, request, "headers", val, JSPROP_ENUMERATE)) {
        return nullptr;
    }

    return request;
}

bool JSWebSocketServer::acceptUpgrade(HTTPClientConnection *con)
{
    JSContext *cx = m_Cx;
    JSAutoEntry entry(cx);

    JS::RootedObject obj(cx, this->getJSObject());
    JS::RootedValue callback(cx);
    if (!obj) {
        return false;
    }
    if (!JS_GetProperty(cx, obj, "onupgrade", &callback)) {
        return false;
    }
    if (JS_TypeOfValue(cx, callback) != JSTYPE_FUNCTION) {
        return true;
    }

    JS::RootedObject request(cx, this->requestObject(con, true));
    if (!request) {
        return false;
    }

    JS::RootedValueArray<1> arg(cx);
    JS::RootedValue rval(cx);
    arg[0].setObject(*request);

    /* What throws refuses too */
    if (!JSUtils::CallFunctionValue(cx, obj, callback, arg, &rval)) {
        return false;
    }

    return !(rval.isBoolean() && !rval.toBoolean());
}

bool JSWebSocketServer::answerRequest(HTTPClientConnection *con)
{
    JSContext *cx = m_Cx;
    JSAutoEntry entry(cx);
    HTTPResponse *resp = con->getResponse();

    JS::RootedObject obj(cx, this->getJSObject());
    JS::RootedValue callback(cx);
    if (!obj || !resp || resp->isHeadersAlreadySent()) {
        return false;
    }
    if (!JS_GetProperty(cx, obj, "onrequest", &callback)
        || JS_TypeOfValue(cx, callback) != JSTYPE_FUNCTION) {
        return false;
    }

    JS::RootedObject request(cx, this->requestObject(con));
    JS::RootedValueArray<1> arg(cx);
    JS::RootedValue rval(cx);
    JS::RootedValue body(cx);
    uint16_t status = 200;

    if (!request) {
        return false;
    }
    arg[0].setObject(*request);

    if (!JSUtils::CallFunctionValue(cx, obj, callback, arg, &rval)) {
        status = 500;
    } else if (rval.isString()) {
        /* A string : the body, as text */
        body.set(rval);
        resp->setHeader("Content-Type", "text/plain; charset=utf-8");
    } else if (rval.isObject()) {
        /* { status, headers, body } */
        JS::RootedObject res(cx, &rval.toObject());
        JS::RootedValue v(cx);

        if (!JS_GetProperty(cx, res, "status", &v)) {
            return false;
        }
        if (v.isNumber()) {
            double code = v.toNumber();
            status = code >= 100 && code < 600 ? static_cast<uint16_t>(code) : 500;
        }

        if (!JS_GetProperty(cx, res, "headers", &v)) {
            return false;
        }
        if (v.isObject()) {
            JS::RootedObject headers(cx, &v.toObject());
            JS::Rooted<JS::IdVector> ids(cx, JS::IdVector(cx));

            if (!JS_Enumerate(cx, headers, &ids)) {
                return false;
            }
            for (size_t i = 0; i < ids.length(); i++) {
                JS::RootedId id(cx, ids[i]);
                JS::RootedValue name(cx);
                JS::RootedValue value(cx);

                if (!JS_IdToValue(cx, id, &name)
                    || !JS_GetPropertyById(cx, headers, id, &value)) {
                    return false;
                }
                JS::RootedString jname(cx, JS::ToString(cx, name));
                JS::RootedString jvalue(cx, jname ? JS::ToString(cx, value) : nullptr);
                if (!jvalue) {
                    return false;
                }
                JSAutoByteString cname(cx, jname);
                JSAutoByteString cvalue(cx, jvalue);
                if (!cname || !cvalue) {
                    return false;
                }
                /* A header can't end the headers */
                if (strpbrk(cname.ptr(), "\r\n:") || strpbrk(cvalue.ptr(), "\r\n")) {
                    continue;
                }
                resp->setHeader(cname.ptr(), cvalue.ptr());
            }
        }

        if (!JS_GetProperty(cx, res, "body", &body)) {
            return false;
        }
    } else {
        /* Nothing : not found */
        return false;
    }

    if (body.isString()) {
        JS::RootedString str(cx, body.toString());
        JSAutoByteString cbody;
        if (!cbody.encodeUtf8(cx, str)) {
            return false;
        }
        size_t len = cbody.length();
        if (len) {
            char *data = static_cast<char *>(malloc(len));
            memcpy(data, cbody.ptr(), len);
            resp->setData(data, len);
        }
    }

    resp->setStatusCode(status);
    resp->setHeader("Connection", "close");
    resp->send();

    return true;
}

void JSWebSocketServer::onMessage(const Core::SharedMessages::Message &msg)
{
    JSContext *cx = m_Cx;

    JS::RootedValue oncallback(cx);
    JS::RootedValue val(cx);

    switch (msg.event()) {
        case NIDIUM_EVENT(WebSocketServer,
                          WebSocketServer::kEvents_ServerFrame): {
            JS::RootedValueArray<2> arg(cx);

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
            JS::RootedObject obj(m_Cx, this->getJSObject());
            if (JS_GetProperty(m_Cx, obj, "onmessage", &oncallback)
                && JS_TypeOfValue(m_Cx, oncallback) == JSTYPE_FUNCTION) {

                JS::RootedValue jdata(cx);
                JS::RootedObject event(m_Cx, JS_NewPlainObject(m_Cx));

                JSUtils::StrToJsval(m_Cx, data, len, &jdata,
                                    !binary ? "utf8" : NULL);
                NIDIUM_JSOBJ_SET_PROP(event, "data", jdata);

                arg[0].setObjectOrNull(wscc->getJSObject());
                arg[1].setObjectOrNull(event);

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
            JS::RootedValueArray<2> arg(cx);

            WebSocketClientConnection *con
                = static_cast<WebSocketClientConnection *>(msg.m_Args[1].toPtr());
            JSWebSocketClientConnection *wscc = this->createClient(con);

            arg[0].setObjectOrNull(wscc->getJSObject());
            /* onopen(client, request) : the URL and the headers of the handshake */
            JSObject *request = this->requestObject(con, true);
            if (request) {
                arg[1].setObject(*request);
            } else {
                JSUtils::ReportPendingException(cx);
            }

            JS::RootedObject obj(cx, this->getJSObject());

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

            JS::RootedValueArray<1> arg(cx);
            JS::RootedObject jclient(cx, wscc->getJSObject());
            JS::RootedObject obj(cx, this->getJSObject());

            arg[0].setObject(*jclient);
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

bool JSWebSocketClientConnection::JS_send(JSContext *cx, JS::CallArgs &args)
{
    if (!m_WebSocketClientConnection) {
        /* Closed */
        args.rval().setInt32(-1);
        return true;
    }

    if (args[0].isString()) {
        JSAutoByteString cdata;
        JS::RootedString str(cx, args[0].toString());
        cdata.encodeUtf8(cx, str);

        m_WebSocketClientConnection->write(
                    reinterpret_cast<unsigned char *>(cdata.ptr()),
                    strlen(cdata.ptr()), false, APE_DATA_COPY);

        args.rval().setInt32(0);

    } else if (args[0].isObject()) {
        JSObject *objdata = args[0].toObjectOrNull();

        if (!objdata || !JS::IsArrayBufferObject(objdata)) {
            JS_ReportErrorUTF8(cx,
                           "write() invalid data (must be either a string or "
                           "an ArrayBuffer)");
            return false;
        }
        uint32_t len  = JS::GetArrayBufferByteLength(objdata);

        JS::AutoCheckCannotGC nogc;
        bool shared;

        uint8_t *data = JS::GetArrayBufferData(objdata, &shared, nogc);

        m_WebSocketClientConnection->write(static_cast<unsigned char *>(data),
                        len, true,
                        APE_DATA_COPY);

        args.rval().setInt32(0);

    } else {
        JS_ReportErrorUTF8(
            cx,
            "write() invalid data (must be either a string or an ArrayBuffer)");
        return false;
    }

    return true;
}

bool JSWebSocketClientConnection::JS_close(JSContext *cx, JS::CallArgs &args)
{
    if (m_WebSocketClientConnection) {
        m_WebSocketClientConnection->close();
    }

    return true;
}


// }}}

// {{{ WebSocketServer implementation
JSWebSocketServer *JSWebSocketServer::Constructor(JSContext *cx,
    JS::CallArgs &args,
    JS::HandleObject obj)
{
    JS::RootedString url(cx);
    JS::RootedString protocol(cx);

    if (!ConvertArgs(cx, args, 1, &url, &protocol)) {
        return nullptr;
    }

    JSAutoByteString curl(cx, url);

    char *durl = strdup(curl.ptr());
    /* At least the final 0, for an empty URL */
    char *host = static_cast<char *>(calloc(curl.length() + 1, sizeof(char)));
    char *path = static_cast<char *>(calloc(curl.length() + 1, sizeof(char)));

    u_short port         = 80;
    u_short default_port = 80;
    bool isSSL           = false;

    const char *prefix = NULL;
    if (strncasecmp(curl.ptr(), CONST_STR_LEN("wss://")) == 0) {
        prefix       = "wss://";
        isSSL        = true;
        default_port = 443;
    } else if (strncasecmp(curl.ptr(), CONST_STR_LEN("ws://")) == 0) {
        prefix = "ws://";
    } else {
        /* No prefix provided. Assuming 'default url' => no SSL, port 80 */
        prefix = "";
    }

    if (Net::HTTP::ParseURI(durl, curl.length(), host, &port, path, prefix,
                            default_port)
        == -1) {
        JS_ReportErrorUTF8(cx, "Invalid WebSocketServer URI : %s", durl);
        free(path);
        free(host);
        free(durl);
        return nullptr;
    }

    JSWebSocketServer *wss = new JSWebSocketServer(host, port);

    free(path);
    free(host);
    free(durl);

    if (!wss->start()) {
        JS_ReportErrorUTF8(cx, "WebSocketServer: failed to bind on %s", curl.ptr());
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

bool JSWebSocketServer::JSStatic_randomUUID(JSContext *cx, JS::CallArgs &args)
{
    std::array<unsigned char, 16> bytes = Core::Utils::RandBytes<16>();
    char uuid[37];

    /* RandBytes() leaves zeros when the generator fails : not a secret */
    bool zero = true;
    for (unsigned char b : bytes) zero = zero && b == 0;
    if (zero) {
        JS_ReportErrorUTF8(cx, "randomUUID() : no random bytes");
        return false;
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

    JSString *str = JS_NewStringCopyZ(cx, uuid);
    if (!str) {
        return false;
    }
    args.rval().setString(str);

    return true;
}

bool JSWebSocketServer::JS_pump(JSContext *cx, JS::CallArgs &args)
{
    int32_t timeout = 0;

    if (args.length() > 0 && !JS::ToInt32(cx, args[0], &timeout)) {
        return false;
    }

    std::vector<ape_socket *> sockets;
    if (m_WebSocketServer->getSocket()) {
        sockets.push_back(m_WebSocketServer->getSocket());
    }
    for (auto &it : m_WebSocketServer->m_ClientConnections) {
        if (it.first->getSocket()) {
            sockets.push_back(it.first->getSocket());
        }
    }

    /* The events are fired synchronously : onopen, onmessage, onclose run now */
    int handled = APE_loop_run_sockets(NidiumJS::GetNet(), sockets.data(),
                                       static_cast<int>(sockets.size()),
                                       timeout < 0 ? -1 : timeout);

    /* Called from JS, the jobs would only run once the outermost call ends :
       the replies a handler sends from a Promise go now */
    js::RunJobs(cx);
    if (JS_IsExceptionPending(cx)) {
        JSUtils::ReportPendingException(cx);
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

void JSWebSocketServer::RegisterObject(JSContext *cx)
{
    JSWebSocketServer::ExposeClass<1>(cx, "WebSocketServer");
    JSWebSocketClientConnection::ExposeClass(cx, "WebSocketClientConnection");
}

// }}}
} // namespace Binding
} // namespace Nidium
