/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Net/WebSocket.h"

#include <stdio.h>
#include <stdbool.h>
#include <stdlib.h>
#include <unistd.h>
#include <string.h>
#include <strings.h>

#include "Binding/NidiumJS.h"

using Nidium::Core::Args;

namespace Nidium {
namespace Net {

// {{{ WebSocketServer
WebSocketServer::WebSocketServer(uint16_t port, const char *ip)
    : HTTPServer(port, ip)
{
}

HTTPClientConnection *WebSocketServer::onClientConnect(nl_socket *client,
    nl_global *net)
{
    return new WebSocketClientConnection(this, client);
}

bool WebSocketServer::onRequest(HTTPClientConnection *client)
{
    Args args;
    args[0].set(client);

    /* The listener that answers it prevents the event */
    if (!this->fireEventSync<WebSocketServer>(
            WebSocketServer::kEvents_ServerRequest, args)) {
        return true;
    }

    HTTPResponse *response = client->getResponse();

    /* Only WebSockets are served here */
    response->setStatusCode(426);
    response->setHeader("Upgrade", "websocket");
    response->setHeader("Connection", "Upgrade");
    response->setHeader("Sec-WebSocket-Version", "13");
    response->end();
    return true;
}
// }}}

// {{{ WebSocketClientConnection Implementation
static void nidium_on_ws_frame(websocket_state *state,
                               const unsigned char *data,
                               ssize_t length,
                               int binary)
{
    nl_socket *sock = state->socket;
    if (sock == NULL) {
        return;
    }

    WebSocketClientConnection *con
        = static_cast<WebSocketClientConnection *>(sock->ctx);

    if (con == NULL) {
        return;
    }

    con->onFrame(reinterpret_cast<const char *>(data), length,
                 static_cast<bool>(binary));
}

WebSocketClientConnection::WebSocketClientConnection(HTTPServer *httpserver,
                                                     nl_socket *socket)
    : HTTPClientConnection(httpserver, socket), m_Handshaked(false),
      m_Refused(false), m_PingTimer(0), m_Data(NULL)
{
    this->setTimeout(0); /* Disable HTTP timeout */
    nl_ws_init(&m_WSState, 0);
    m_WSState.socket   = socket;
    m_WSState.on_frame = nidium_on_ws_frame;
}

void WebSocketClientConnection::ping()
{
    if (!m_Handshaked) {
        return;
    }
    nl_ws_ping(&m_WSState);
}

int WebSocketClientConnection::PingTimer(void *arg)
{
    WebSocketClientConnection *con
        = static_cast<WebSocketClientConnection *>(arg);

    con->ping();

    return WEBSOCKET_PING_INTERVAL;
}

void WebSocketClientConnection::write(unsigned char *data,
                                      size_t len,
                                      bool binary,
                                      nl_socket_data_autorelease type)
{
    nl_ws_write(&m_WSState, static_cast<unsigned char *>(data), len,
                 static_cast<int>(binary), type);
}

void WebSocketClientConnection::close()
{
    if (!m_SocketClient) {
        return;
    }
    if (!m_Handshaked) {
        /* After what was written (an HTTP answer, a refusal) */
        HTTPClientConnection::close();
        return;
    }
    nl_ws_close(&m_WSState);
}

WebSocketClientConnection::~WebSocketClientConnection()
{
    if (m_SocketClient && m_SocketClient->ctx == this) {
        m_SocketClient->ctx = NULL;
        NL_socket_shutdown_now(m_SocketClient);
    }

    if (m_PingTimer) {
        nl_global *net = Binding::NidiumJS::GetNet();

        NL_timer_clearbyid(net, m_PingTimer, 1);

        m_PingTimer = 0;
    }

    /* A frame or a message the client didn't end */
    nl_ws_release(&m_WSState);
}
// }}}

// {{{ WebSocketClientConnection Events
void WebSocketClientConnection::onHeaderEnded()
{
}

void WebSocketClientConnection::onDisconnect(nl_global *net)
{
    Args args;
    args[0].set(this);

    if (m_PingTimer) {
        NL_timer_clearbyid(net, m_PingTimer, 1);
        m_PingTimer = 0;
    }

    // Don't propagate close event if the connection wasn't properly initiated in the first place
    if (!m_Handshaked || !m_HTTPServer) {
        return;
    }

    m_HTTPServer->fireEventSync<WebSocketServer>(
        WebSocketServer::kEvents_ServerClose, args);
}

bool WebSocketClientConnection::onUpgrade(const char *to)
{
    /* Anything else is answered as a request that asked for nothing (426) */
    if (strcasecmp(to, "websocket") != 0 || m_SocketClient == NULL) {
        return false;
    }

    const char *ws_key = this->getHeader("sec-websocket-key");

    if (ws_key == NULL || *ws_key == '\0') {
        return false;
    }

    /*
        Null for a key that is too long (it has 24 characters) : not a
        handshake either, and nobody is told that a client is there
    */
    char *ws_computed_key = nl_ws_compute_key(ws_key, strlen(ws_key));

    if (ws_computed_key == NULL) {
        return false;
    }

    /* The URL of the parser is the one of the next request once this one ends */
    m_RequestURL = this->getURL();

    /* The application can refuse it (an origin, a path...) */
    Args check;
    check[0].set(this);
    if (!m_HTTPServer->fireEventSync<WebSocketServer>(
            WebSocketServer::kEvents_ServerUpgrade, check)) {
        free(ws_computed_key);
        m_Refused = true;
        NL_socket_write(m_SocketClient,
                         (void *)CONST_STR_LEN("HTTP/1.1 403 Forbidden\r\n"
                                               "Content-Length: 0\r\n"
                                               "Connection: close\r\n\r\n"),
                         NL_DATA_STATIC);
        this->close();
        /* What follows is given to onContent(), which ignores it */
        return true;
    }

    NL_socket_cork(m_SocketClient);
    NL_socket_write(m_SocketClient,
                     (void *)CONST_STR_LEN(WEBSOCKET_HARDCODED_HEADERS),
                     NL_DATA_STATIC);
    NL_socket_write(m_SocketClient,
                     (void *)CONST_STR_LEN("Sec-WebSocket-Accept: "),
                     NL_DATA_STATIC);
    NL_socket_write(m_SocketClient, ws_computed_key, strlen(ws_computed_key),
                     NL_DATA_AUTORELEASE);
    NL_socket_write(
        m_SocketClient,
        (void *)CONST_STR_LEN("\r\nSec-WebSocket-Origin: 127.0.0.1\r\n\r\n"),
        NL_DATA_STATIC);
    NL_socket_uncork(m_SocketClient);

    m_Handshaked = true;

    Args args;
    args[0].set(this);

    nl_timer_t *timer
        = NL_timer_create(m_SocketClient->net, WEBSOCKET_PING_INTERVAL,
                           WebSocketClientConnection::PingTimer, this);

    m_PingTimer = NL_timer_getid(timer);
    m_HTTPServer->fireEventSync<WebSocketServer>(
        WebSocketServer::kEvents_ServerConnect, args);

    return true;
}

void WebSocketClientConnection::onContent(const char *data, size_t len)
{
    m_LastAcitivty = Core::Utils::GetTick(true);

    if (!m_Handshaked) {
        return;
    }

    nl_ws_process_frame(&m_WSState, data, len);
}

void WebSocketClientConnection::onFrame(const char *data,
                                        size_t len,
                                        bool binary)
{
    Args args;
    args[0].set(this);
    args[1].set((void *)(data)); // TODO: new style cast
    args[2].set(len);
    args[3].set(binary);

    m_HTTPServer->fireEventSync<WebSocketServer>(
        WebSocketServer::kEvents_ServerFrame, args);
}

// }}}

} // namespace Net
} // namespace Nidium
