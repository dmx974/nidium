/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Net/WebSocket.h"

#include <stdio.h>
#include <stdbool.h>
#include <unistd.h>
#include <string.h>
#include <strings.h>

#include "Binding/NidiumJS.h"

using Nidium::Core::Args;

namespace Nidium {
namespace Net {

// {{{ Preamble
#define REQUEST_HEADER(header) \
    nl_array_lookup(m_HttpState.headers.list, CONST_STR_LEN(header "\0"))
// }}}

// {{{ WebSocketServer
WebSocketServer::WebSocketServer(uint16_t port, const char *ip)
    : HTTPServer(port, ip)
{
}

HTTPClientConnection *WebSocketServer::onClientConnect(nl_socket *client,
    nl_global *ape)
{
    return new WebSocketClientConnection(this, client);
}

bool WebSocketServer::onEnd(HTTPClientConnection *client)
{
    /* llhttp ends the request asking for the upgrade too : onUpgrade() follows */
    if (client->getHTTPState()->parser.upgrade) {
        buffer *url = client->getURL();
        if (url && url->used) {
            static_cast<WebSocketClientConnection *>(client)->setRequestURL(
                reinterpret_cast<const char *>(url->data), url->used);
        }
        return false;
    }

    Args args;
    args[0].set(client);

    if (this->fireEventSync<WebSocketServer>(
            WebSocketServer::kEvents_ServerRequest, args)) {
        /* Nobody answered */
        HTTPResponse *resp = client->getResponse();
        if (resp && !resp->isHeadersAlreadySent()) {
            resp->setStatusCode(404);
            resp->setHeader("Connection", "close");
            resp->send();
        }
    }

    /* One request per connection */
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
    m_ClientTimeoutMs = 0; /* Disable HTTP timeout */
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
    if (!m_Handshaked) {
        /* After what was written (an HTTP answer, a refusal) */
        HTTPClientConnection::close();
        return;
    }
    nl_ws_close(&m_WSState);
}

WebSocketClientConnection::~WebSocketClientConnection()
{
    if (m_SocketClient->ctx == this) {
        m_SocketClient->ctx = NULL;
        NL_socket_shutdown_now(m_SocketClient);
    }

    if (m_PingTimer) {
        nl_global *ape = Binding::NidiumJS::GetNet();

        NL_timer_clearbyid(ape, m_PingTimer, 1);

        m_PingTimer = 0;
    }
}
// }}}

// {{{ WebSocketClientConnection Events
void WebSocketClientConnection::onHeaderEnded()
{
}

void WebSocketClientConnection::onDisconnect(nl_global *ape)
{
    Args args;
    args[0].set(this);

    if (m_PingTimer) {
        NL_timer_clearbyid(ape, m_PingTimer, 1);
        m_PingTimer = 0;
    }

    // Don't propagate close event if the connection wasn't properly initiated in the first place
    if (!m_Handshaked) {
        return;
    }

    m_HTTPServer->fireEventSync<WebSocketServer>(
        WebSocketServer::kEvents_ServerClose, args);
}

void WebSocketClientConnection::onUpgrade(const char *to)
{
    if (strcasecmp(to, "websocket") != 0) {
        this->close();
        return;
    }

    const buffer *ws_key = REQUEST_HEADER("Sec-WebSocket-Key");

    if (ws_key == NULL || ws_key->used < 2) {
        this->close();
        return;
    }

    /* The application can refuse it (an origin, a path...) */
    Args check;
    check[0].set(this);
    if (!m_HTTPServer->fireEventSync<WebSocketServer>(
            WebSocketServer::kEvents_ServerUpgrade, check)) {
        m_Refused = true;
        NL_socket_write(m_SocketClient,
                         (void *)CONST_STR_LEN("HTTP/1.1 403 Forbidden\r\n"
                                               "Content-Length: 0\r\n"
                                               "Connection: close\r\n\r\n"),
                         NL_DATA_STATIC);
        this->close();
        return;
    }

    char *ws_computed_key = nl_ws_compute_key(
        reinterpret_cast<const char *>(ws_key->data), ws_key->used - 1);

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
        = NL_timer_create(m_SocketClient->ape, WEBSOCKET_PING_INTERVAL,
                           WebSocketClientConnection::PingTimer, this);

    m_PingTimer = NL_timer_getid(timer);
    m_HTTPServer->fireEventSync<WebSocketServer>(
        WebSocketServer::kEvents_ServerConnect, args);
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
