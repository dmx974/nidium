/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_SOCKET_H
#define __NL_SOCKET_H

#include "nl_common.h"
#include "nl_buffer.h"
#include "nl_pool.h"
#include <lz4.h>

#ifndef _WIN32
#include <sys/socket.h>
#include <sys/ioctl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/un.h>
#include <arpa/inet.h>
#include <netdb.h>
#endif

#define NL_SOCKET_BACKLOG 511

/* get a nl_socket pointer from event returns */
#define NL_EVENT_SOCKET_PTR(attach) ((nl_socket *)attach)


#define NL_SOCKET_ISSECURE(socket) socket->SSL.issecure



/*
    The writes done while a socket is corked are gathered and sent at once
    (one packet, one TLS record) by NL_socket_uncork(). What is bigger than
    this is sent directly.
*/
#define NL_SOCKET_CORK_MAX_SIZE (64 * 1024)

/*
    What is read is given to on_read once this much is there (and when there
    is nothing more to read), and a read buffer bigger than NL_SOCKET_READ_KEEP
    is freed once it was given : a socket that received a lot once doesn't
    keep its memory
*/
#define NL_SOCKET_READ_MAX (256 * 1024)
#define NL_SOCKET_READ_KEEP (64 * 1024)
#define NL_SOCKET_READ_CHUNK (16 * 1024)


enum nl_socket_flags
{
    NL_SOCKET_WOULD_BLOCK = (1 << 0),
    NL_SOCKET_CORK        = (1 << 1),
    /* See NL_socket_is_broken() */
    NL_SOCKET_BROKEN      = (1 << 2)
};

enum nl_socket_proto
{
    NL_SOCKET_PT_TCP,
    NL_SOCKET_PT_UDP,
    NL_SOCKET_PT_SSL,
    NL_SOCKET_PT_UNIX
};

enum nl_socket_type
{
    NL_SOCKET_TP_UNKNOWN,
    NL_SOCKET_TP_SERVER,
    NL_SOCKET_TP_CLIENT
};

enum nl_socket_state
{
    NL_SOCKET_ST_ONLINE,
    NL_SOCKET_ST_PROGRESS,
    NL_SOCKET_ST_PENDING,
    NL_SOCKET_ST_OFFLINE,
    NL_SOCKET_ST_SHUTDOWN
};

typedef enum _nl_socket_data_autorelease {
    NL_DATA_STATIC,
    NL_DATA_GLOBAL_STATIC,
    NL_DATA_AUTORELEASE,
    NL_DATA_OWN,
    NL_DATA_COPY
} nl_socket_data_autorelease;

typedef struct _nl_socket nl_socket;

typedef struct
{
    void (*on_read)(
        nl_socket *, const uint8_t *data, size_t len, nl_global *, void *arg);
    void (*on_disconnect)(nl_socket *, nl_global *, void *arg);
    void (*on_connect)(nl_socket *, nl_socket *, nl_global *, void *arg);
    void (*on_connected)(nl_socket *, nl_global *, void *arg);
    void (*on_message)(nl_socket *,
                       nl_global *,
                       const unsigned char *packet,
                       size_t len,
                       struct sockaddr_in *addr,
                       void *arg);
    void (*on_drain)(nl_socket *, nl_global *, void *arg);
    void *arg;
} nl_socket_callbacks;

#define NL_LZ4_COMPRESS_TX (1 << 1)
#define NL_LZ4_COMPRESS_RX (1 << 2)

/* Jobs pool */
/* (1 << 0) is reserved */
#define NL_SOCKET_JOB_WRITEV (1 << 1)
#define NL_SOCKET_JOB_SENDFILE (1 << 2)
#define NL_SOCKET_JOB_SHUTDOWN (1 << 3)
#define NL_SOCKET_JOB_ACTIVE (1 << 4)
#define NL_SOCKET_JOB_IOV (1 << 5)

typedef struct _nl_socket_jobs_t
{
    nl_pool_t pool;
    off_t offset;
    /*
        A file sent as data (TLS, or no sendfile()) : the part read and not
        written yet
    */
    unsigned char *chunk;
    size_t chunk_len;
    size_t chunk_off;
} nl_socket_jobs_t;


struct _nl_socket
{
    nl_event_descriptor s;
    buffer data_in;

    nl_pool_list_t jobs;

    struct sockaddr_in sockaddr;
    nl_socket_callbacks callbacks;

    void *ctx;  /* public pointer */
    void *_ctx; /* internal public pointer */
    nl_global *net;
    nl_socket *parent; /* server socket in case of client */

    nl_timer_t *delay_timer;

    struct _nl_dns_cb_argv *dns_state;
    /*
        The other addresses of the name it connects to, tried in turn when
        a connection fails (nl_socket_connect_next())
    */
    struct
    {
        struct in_addr addrs[7];
        uint8_t count;
        uint8_t next;
    } dns_next;

    struct
    {
        struct
        {
            LZ4_stream_t *ctx;
            char *cmp_buffer;
            char *dict_buffer;
        } tx;

        struct
        {
            LZ4_streamDecode_t *ctx;
            struct
            {
                char *data;
                int pos;
            } dict_buffer;

            struct
            {
                char *data;
                int used;
                int size;
            } buffer;

            uint32_t decompress_position;
            uint32_t current_block_size;
        } rx;
    } lz4;

    struct
    {
        uint8_t flags;
        uint8_t proto;
        uint8_t type;
        uint8_t state;
    } states;

    struct
    {
        struct _nl_ssl *ssl;
        char *hostname; /* client only, see nl_ssl_setup_client() */
        int need_write;
        uint8_t issecure;
        uint8_t verify; /* client only, 1 by default */
    } SSL;

    struct
    {
        unsigned char *data;
        size_t used;
        size_t size;
        /* NL_socket_cork() calls without their NL_socket_uncork() yet */
        int depth;
    } cork;

    uint16_t remote_port;
    uint16_t local_port;
    size_t max_buffer_memory_mb;
    size_t current_buffer_memory_bytes;

};

#define NL_SOCKET_FD(socket) socket->s.fd
#define NL_SOCKET_IS_LZ4(socket, onwhat) (socket->lz4.onwhat.ctx)

#define NL_SOCKET_PACKET_FREE (1 << 1)

typedef struct _nl_socket_packet
{
    /* inherit from nl_pool_t (same first sizeof(nl_pool_t) bytes
     * memory-print) */
    nl_pool_t pool;
    size_t len;
    size_t offset;
    nl_socket_data_autorelease data_type;
} nl_socket_packet_t;

#ifdef __cplusplus
extern "C" {
#endif

/*
    Verify the certificate of the server, for the secure sockets of clients. Enabled by
    default. Must be called before NL_socket_connect()
*/
void NL_socket_set_verify(nl_socket *socket, int verify);

/*
    Why the certificate of the server has been refused, or NULL. Can be used until the
    end of the on_disconnect callback
*/
const char *NL_socket_get_verify_error(nl_socket *socket);


nl_socket *NL_socket_new(uint8_t pt, int from, nl_global *net);

void NL_socket_enable_lz4(nl_socket *socket, int rxtx);
void NL_socket_setBufferMaxSize(nl_socket *socket, size_t MB);

void NL_socket_shutdown_delay(nl_socket *socket, int ms);
void NL_socket_shutdown(nl_socket *socket);
void NL_socket_shutdown_now(nl_socket *socket);
void NL_socket_remove_callbacks(nl_socket *socket);

int NL_socket_setTimeout(nl_socket *socket, sockopt_t secs);
int NL_socket_listen(nl_socket *socket,
                      uint16_t port,
                      const char *local_ip,
                      int defer_accept,
                      int reuse_port);
int NL_socket_connect(nl_socket *socket,
                       uint16_t port,
                       const char *remote_ip_host,
                       uint16_t localport);
int NL_socket_write(nl_socket *socket,
                     void *data,
                     size_t len,
                     nl_socket_data_autorelease data_type);
int NL_socket_writev(nl_socket *socket, const struct iovec *iov, int iovcnt);
/*
    Gather the next writes, until NL_socket_uncork() : a message written in
    several parts (headers then body, a frame then its payload) is sent as
    one. Calls can be nested, the data is sent by the last uncork.
    The socket has TCP_NODELAY : without this, each write is a packet.
*/
void NL_socket_cork(nl_socket *socket);
void NL_socket_uncork(nl_socket *socket);
int NL_sendfile(nl_socket *socket, const char *file);
int NL_socket_is_online(nl_socket *socket);
/*
    For |on_disconnect| : the connection was lost (a reset, a write that
    failed), it isn't an end the peer chose. What it sent may be cut. TLS that
    ends without its closing alert isn't told as one : some servers never send it.
*/
int NL_socket_is_broken(nl_socket *socket);

uint16_t NL_socket_port(nl_socket *socket);
char *NL_socket_ipv4(nl_socket *socket);

int nl_socket_destroy(nl_socket *socket);
int nl_socket_do_jobs(nl_socket *socket);
int nl_socket_connect_next(nl_socket *socket);
int nl_socket_accept(nl_socket *socket);
int nl_socket_read(nl_socket *socket);
int nl_socket_read_udp(nl_socket *socket);
int nl_socket_connected(void *arf);
int nl_socket_write_udp(nl_socket *from,
                         const char *data,
                         size_t len,
                         const char *ip,
                         uint16_t port);

#ifdef __cplusplus
}
#endif

/*int nl_socket_write_file(nl_socket *socket, const char *file,
        nl_global *net);
*/
#endif

