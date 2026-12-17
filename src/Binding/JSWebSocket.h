/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jswebsocket_h__
#define binding_jswebsocket_h__

#include <unordered_set>

#include "Core/Messages.h"
#include "Net/WebSocket.h"
#include "Binding/ClassMapper.h"

namespace Nidium {
namespace Binding {

class JSWebSocketClientConnection;

class JSWebSocketServer : public ClassMapper<JSWebSocketServer>,
                          public Nidium::Core::Messages
{
public:
    JSWebSocketServer(const char *host,
                      unsigned short port);
    virtual ~JSWebSocketServer();
    bool start();
    static void RegisterObject(v8::Isolate *cx);
    void onMessage(const Core::SharedMessages::Message &msg);
    static JSWebSocketServer *Constructor(v8::Isolate *cx, JSCallArgs &args,
        v8::Local<v8::Object> obj);
    void forgetClient(JSWebSocketClientConnection *client)
    {
        m_Clients.erase(client);
    }
    static JSFunctionSpec *ListStaticMethods();
    static JSFunctionSpec *ListMethods();
protected:
    /* A random UUID (version 4), from the generator of the system */
    NIDIUM_DECL_JSCALL_STATIC(randomUUID);
    /*
        pump(timeoutMs) : handles the events of this server only (its
        connections, its messages) for at most |timeoutMs|, then the jobs of
        the Promises. A nested loop : what a debugger paused in JS uses to
        talk with its client, while the timers and the other sockets wait.
    */
    NIDIUM_DECL_JSCALL(pump);
private:
    /* { method, url, headers } of the request of |con| (a WebSocket if |handshake|) */
    v8::Local<v8::Object> requestObject(Net::HTTPClientConnection *con,
                                        bool handshake = false);
    /* onupgrade(request) : false refuses the connection */
    bool acceptUpgrade(Net::HTTPClientConnection *con);
    /* onrequest(request) : true once the answer is sent */
    bool answerRequest(Net::HTTPClientConnection *con);

    Net::WebSocketServer *m_WebSocketServer;
    /* The connected clients : the objects given to "onopen" */
    std::unordered_set<JSWebSocketClientConnection *> m_Clients;

    JSWebSocketClientConnection *
        createClient(Net::WebSocketClientConnection *client);
};

class JSWebSocketClientConnection:
    public ClassMapper<JSWebSocketClientConnection>
{
public:
    JSWebSocketClientConnection(Net::WebSocketClientConnection *client,
                                JSWebSocketServer *server) :
         m_WebSocketClientConnection(client), m_Server(server) {}

    virtual ~JSWebSocketClientConnection();
    static JSFunctionSpec *ListMethods();

    /*
        The connection is deleted when it's closed, the JS object
        can still be used by the script.
    */
    void connectionClosed()
    {
        m_WebSocketClientConnection = nullptr;
        m_Server                    = nullptr;
    }
protected:
    NIDIUM_DECL_JSCALL(send);
    NIDIUM_DECL_JSCALL(close);
private:
    Net::WebSocketClientConnection *m_WebSocketClientConnection;
    JSWebSocketServer *m_Server;
};

} // namespace Binding
} // namespace Nidium

#endif
