/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include "nl_socket.h"
#include "nl_dns.h"
#include "nl_timers_next.h"
#include "nl_ssl.h"
#include <stdint.h>
#include <stdio.h>
#ifndef _WIN32
#include <sys/time.h>
#include <unistd.h>
#include <sys/uio.h>
#endif
#include <openssl/err.h>
#include <openssl/ssl.h>
#include <fcntl.h>
#include <time.h>
#include <errno.h>
#include <stdlib.h>

#include "ares.h"

#ifdef __linux__
#include <sys/sendfile.h>
#endif
#include <limits.h>
#include <string.h>

#define NL_LZ4_BLOCK_SIZE (1024 * 8)
#define NL_LZ4_BLOCK_COMP_SIZE LZ4_COMPRESSBOUND(NL_LZ4_BLOCK_SIZE)
#define NL_LZ4_BUFFER_SIZE (1024 * 16)

#define NL_LZ4_DICT_BUFFER_SIZE (1024 * 64)

static int nl_socket_free(void *arg);
static int nl_shutdown(nl_socket *socket, int rw);
static int nl_socket_destroy_async(nl_socket *socket);


/*
Use only one syscall (ioctl) if FIONBIO is defined
It behaves the same for socket file descriptor to use
either ioctl(...FIONBIO...) or fcntl(...O_NONBLOCK...)
*/
#ifdef FIONBIO
static __inline int setnonblocking(int fd)
{
    int ret = 1;

    return ioctl(fd, FIONBIO, &ret);
}
#else
#define setnonblocking(fd) fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK)
#endif

#ifndef SHUT_RDWR
#define SHUT_RDWR 2
#endif

#ifndef O_BINARY
#define O_BINARY 0
#endif

#ifdef _WIN32
#define writev(fd, iov, iovcnt) nl_writev((fd), (iov), (iovcnt))
#endif

/*
    A write would block : the socket waits until it is writable. The handler of
    Windows (wepoll) is told, see events_want_write().
*/
static __inline void nl_socket_would_block(nl_socket *socket)
{
    socket->states.flags |= NL_SOCKET_WOULD_BLOCK;
    events_want_write(&socket->s, socket->net);
}

static nl_socket_jobs_t *nl_socket_job_get_slot(nl_socket *socket, int type);
static nl_pool_list_t *nl_socket_new_packet_queue(size_t n);
static int nl_socket_queue_data(nl_socket *socket, unsigned char *data,
                                 size_t len, size_t offset,
                                 nl_socket_data_autorelease data_type);
static void nl_init_job_list(nl_pool_list_t *list, size_t n);
static void nl_socket_cork_flush(nl_socket *socket);

__inline static void
nl_socket_release_data(unsigned char *data,
                        nl_socket_data_autorelease data_type)
{
    switch (data_type) {
        case NL_DATA_AUTORELEASE:
        case NL_DATA_COPY:
            free(data);
            break;
        case NL_DATA_STATIC:
        case NL_DATA_GLOBAL_STATIC:
        case NL_DATA_OWN:
        default:
            break;
    }
}

void NL_socket_enable_lz4(nl_socket *socket, int rxtx)
{
    if ((rxtx & NL_LZ4_COMPRESS_TX) && !socket->lz4.tx.ctx) {
        socket->lz4.tx.ctx         = LZ4_createStream();
        socket->lz4.tx.cmp_buffer  = malloc(NL_LZ4_BUFFER_SIZE);
        socket->lz4.tx.dict_buffer = malloc(NL_LZ4_DICT_BUFFER_SIZE);
    }

    if ((rxtx & NL_LZ4_COMPRESS_RX) && !socket->lz4.rx.ctx) {
        socket->lz4.rx.ctx              = LZ4_createStreamDecode();
        socket->lz4.rx.dict_buffer.data = malloc(NL_LZ4_DICT_BUFFER_SIZE);
        socket->lz4.rx.dict_buffer.pos  = 0;

        socket->lz4.rx.buffer.size = NL_LZ4_BLOCK_COMP_SIZE + sizeof(int);
        socket->lz4.rx.buffer.data = malloc(socket->lz4.rx.buffer.size);
        socket->lz4.rx.buffer.used = 0;

        socket->lz4.rx.decompress_position = 0;
        socket->lz4.rx.current_block_size  = 0;
    }
}

static void nl_socket_free_lz4(nl_socket *socket)
{

    if (socket->lz4.tx.ctx) {
        LZ4_freeStream(socket->lz4.tx.ctx);
        free(socket->lz4.tx.cmp_buffer);
        free(socket->lz4.tx.dict_buffer);
    }

    if (socket->lz4.rx.ctx) {
        LZ4_freeStreamDecode(socket->lz4.rx.ctx);
        free(socket->lz4.rx.dict_buffer.data);
        free(socket->lz4.rx.buffer.data);
    }
}

nl_socket *NL_socket_new(uint8_t pt, int from, nl_global *net)
{
    int sock  = from,
        proto = (pt == NL_SOCKET_PT_UDP ? SOCK_DGRAM : SOCK_STREAM);
    nl_socket *ret;


    if ((sock == 0
         && (sock
             = socket((pt == NL_SOCKET_PT_UNIX ? AF_UNIX
                                                : AF_INET) /* TODO AF_INET6 */,
                      proto, 0))
                == -1)
        || setnonblocking(sock) == -1) {

        NL_ERROR("loop", "[Socket] Can not create socket(%d) : %s\n", SOCKERRNO,
               strerror(SOCKERRNO));
        return NULL;
    }

    if (pt == NL_SOCKET_PT_TCP || pt == NL_SOCKET_PT_SSL) {
        /*
            No Nagle algorithm : it delays a small write until the previous
            one is acknowledged, which the peer can itself delay by 40ms.
            What has to go together is gathered by NL_socket_cork().
        */
        int nodelay = 1;

        setsockopt(sock, IPPROTO_TCP, TCP_NODELAY, &nodelay, sizeof(nodelay));
    }

    ret = malloc(sizeof(*ret));
    memset(ret, 0, sizeof(*ret));
    ret->net = net;

    ret->s.fd   = sock;
    ret->s.type = NL_EVENT_SOCKET;

    ret->states.flags = 0;
    ret->states.proto = pt;
    ret->states.type  = NL_SOCKET_TP_UNKNOWN;
    ret->states.state = NL_SOCKET_ST_PENDING;

    ret->delay_timer = NULL;

    ret->SSL.issecure   = (pt == NL_SOCKET_PT_SSL);
    ret->SSL.need_write = 0;
    ret->SSL.hostname   = NULL;
    ret->SSL.verify     = 1;

    buffer_init(&ret->data_in);
    nl_init_job_list(&ret->jobs, 2);

    return ret;
}

void NL_socket_setBufferMaxSize(nl_socket *socket, size_t MB)
{
    socket->max_buffer_memory_mb = MB;
}

int NL_socket_setTimeout(nl_socket *socket, sockopt_t secs)
{
    if (socket->states.proto == NL_SOCKET_PT_UDP) {
        return 0;
    }

#ifdef TCP_KEEPALIVE /* BSD, Darwin */
#define KEEPALIVE_OPT TCP_KEEPALIVE
#elif defined(TCP_KEEPIDLE) /* Linux */
#define KEEPALIVE_OPT TCP_KEEPIDLE
#else
#error "TCP KeepAlive not supported"
#endif

#ifndef SO_KEEPALIVE
#error "TCP KeepAlive not supported"
#endif
    sockopt_t enable = 1;

    if (setsockopt(socket->s.fd, SOL_SOCKET, SO_KEEPALIVE, &enable,
                   sizeof(enable))
        == -1) {
        NL_ERROR("loop",
                "[Socket] Failed to set socket timeout (SO_KEEPALIVE) : error %d %s\n",
                errno, strerror(errno));
        return 0;
    }

    if (setsockopt(socket->s.fd, IPPROTO_TCP, KEEPALIVE_OPT, &secs,
                   sizeof(secs))
        == -1) {
        NL_ERROR("loop",
                "[Socket] Failed to set socket timeout (TCP_KEEPALIVE) : error %d %s\n",
                errno, strerror(errno));
        return 0;
    }
#ifdef TCP_KEEPINTVL
    sockopt_t keepintvl = 5;
    if (setsockopt(socket->s.fd, IPPROTO_TCP, TCP_KEEPINTVL, &keepintvl,
                   sizeof(keepintvl))
        == -1) {
        NL_ERROR("loop",
                "[Socket] Failed to set socket timeout (TCP_KEEPINTVL) : error %d %s\n",
                errno, strerror(errno));
        return 0;
    }
#endif
#ifdef TCP_KEEPCNT
    sockopt_t kepcnt = 3;
    if (setsockopt(socket->s.fd, IPPROTO_TCP, TCP_KEEPCNT, &kepcnt,
                   sizeof(kepcnt))
        == -1) {
        NL_ERROR("loop",
                "[Socket] Failed to set socket timeout (TCP_KEEPCNT) : error %d %s\n",
                errno, strerror(errno));
        return 0;
    }
#endif

#ifdef TCP_USER_TIMEOUT
    size_t mstimeout = secs * 1000ULL;

    if (setsockopt(socket->s.fd, IPPROTO_TCP, TCP_USER_TIMEOUT, &mstimeout,
                   sizeof(mstimeout))
        == -1) {
        NL_ERROR("loop",
            "[Socket] Failed to set socket timeout (TCP_USER_TIMEOUT) : error %d %s\n",
            errno, strerror(errno));
        return 0;
    }
#endif

    return 1;
}

int NL_socket_listen(nl_socket *socket, uint16_t port, const char *local_ip,
                      int defer_accept, int reuse_port)
{
    struct sockaddr_in addr;
    sockopt_t reuse_addr = 1;

#ifdef TCP_DEFER_ACCEPT
    int timeout = 2;
#endif
    if (port == 0) {
        return -1;
    }

    addr.sin_family      = AF_INET;
    addr.sin_port        = htons(port);
    addr.sin_addr.s_addr = inet_addr(local_ip);
    memset(&(addr.sin_zero), '\0', 8);

#ifdef _WIN32
    /*
        SO_REUSEADDR of Windows lets a second socket listen on the same port
        (it isn't the one of POSIX, which only allows TIME_WAIT) : two servers
        would share a port without any error. SO_EXCLUSIVEADDRUSE refuses it.
    */
    setsockopt(socket->s.fd, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, &reuse_addr,
               sizeof(int));
#else
    setsockopt(socket->s.fd, SOL_SOCKET, SO_REUSEADDR, &reuse_addr,
               sizeof(int));
#endif
#ifdef SO_REUSEPORT
    if (reuse_port
        && setsockopt(socket->s.fd, SOL_SOCKET, SO_REUSEPORT, &reuse_port,
                      sizeof(int))
               != 0) {

        NL_WARN("loop", "[Socket] setsockopt (SO_REUSEPORT) (%s:%u) warning : %s\n",
               local_ip, port, strerror(errno));
    }
#else
    if (reuse_port) {
        NL_WARN("loop",
            "[Socket] SO_REUSEPORT is requested but compiled on an unsuported "
            "target\n");
    }
#endif

    if (bind(socket->s.fd, (struct sockaddr *)&addr, sizeof(struct sockaddr))
            == -1
        ||
        /* only listen for STREAM socket */
        ((socket->states.proto == NL_SOCKET_PT_TCP
          || socket->states.proto == NL_SOCKET_PT_SSL)
         && listen(socket->s.fd, NL_SOCKET_BACKLOG) == -1)) {

        NL_ERROR("loop", "[Socket] bind(%s:%u) error : %s\n", local_ip, port,
               strerror(SOCKERRNO));

        /*
            The socket is still to destroy by who made it, and has no
            descriptor anymore : closing that number again would close
            whatever the process opened since, which the system gives the
            lowest free number (nl_socket_close()).
        */
        sclose(socket->s.fd);
        socket->s.fd = -1;

        return -1;
    }
    if (defer_accept) {
#ifdef TCP_DEFER_ACCEPT
        setsockopt(socket->s.fd, IPPROTO_TCP, TCP_DEFER_ACCEPT, &timeout,
                   sizeof(int));
#else
#ifdef SO_ACCEPTFILTER
        {
            accept_filter_arg afa = { "dataready", "" };
            setsockopt(socket->s.fd, SOL_SOCKET, SO_ACCEPTFILTER, &afa,
                       sizeof(afa));
        }
#endif
#endif
    }
    socket->states.type  = NL_SOCKET_TP_SERVER;
    socket->states.state = NL_SOCKET_ST_ONLINE;
    socket->local_port   = port;

    events_add((nl_event_descriptor *)socket, EVENT_READ | EVENT_WRITE,
               socket->net);

    return 0;
}

static int nl_socket_connect_ready_to_connect(const char *remote_ip, void *arg,
                                               int status)
{
    nl_socket *socket = arg;
    struct sockaddr_in addr;
    struct sockaddr_un unixaddr;
    struct sockaddr *punaddr;
    socklen_t addrlen;

    socket->dns_state = NULL;

#ifdef _HAS_ARES_SUPPORT
    if (status != ARES_SUCCESS) {
        nl_socket_destroy(socket);
        return -1;
    }
#endif

    if (socket->states.proto == NL_SOCKET_PT_UNIX) {
        size_t len = strlen(remote_ip);

        /* Cut, it would be the path of another socket */
        if (len >= sizeof(unixaddr.sun_path)) {
            NL_ERROR("loop", "[Socket] The path of a unix socket has %d bytes at most : %s\n",
                   (int)sizeof(unixaddr.sun_path) - 1, remote_ip);
            nl_socket_destroy(socket);
            return -1;
        }

        memset(&unixaddr, 0, sizeof(unixaddr));
        unixaddr.sun_family = AF_UNIX;
        memcpy(unixaddr.sun_path, remote_ip, len);

        punaddr = (struct sockaddr *)&unixaddr;
        addrlen = sizeof(unixaddr);
    } else {

        addr.sin_family      = AF_INET;
        addr.sin_port        = htons(socket->remote_port);
        addr.sin_addr.s_addr = inet_addr(remote_ip);
        memset(&(addr.sin_zero), '\0', 8);

        punaddr = (struct sockaddr *)&addr;
        addrlen = sizeof(addr);
    }
    int ntry = 0;
retry_connect:
    if (socket->local_port != 0) {
        struct sockaddr_in addr_loc;
        addr_loc.sin_family      = AF_INET;
        addr_loc.sin_port        = htons(socket->local_port);
        addr_loc.sin_addr.s_addr = inet_addr("0.0.0.0");
        memset(&(addr_loc.sin_zero), '\0', 8);

        if (bind(socket->s.fd, (struct sockaddr *)&addr_loc, sizeof(addr_loc))
            == -1) {
            NL_ERROR("loop", "[Socket] bind() error(%d) on %d : %s\n", SOCKERRNO,
                   socket->s.fd, strerror(SOCKERRNO));
            nl_socket_destroy(socket);
            return -1;
        }
    }

    if (connect(socket->s.fd, punaddr, addrlen) == -1
        && (SOCKERRNO != EWOULDBLOCK && SOCKERRNO != EAGAIN
            && SOCKERRNO != EINPROGRESS)) {
        NL_ERROR("loop", "[Socket] connect() error(%d) on %d : %s (retry : %d)\n",
               SOCKERRNO, socket->s.fd, strerror(SOCKERRNO), ntry);

        switch (SOCKERRNO) {
            case EADDRNOTAVAIL:
                ntry++;
                if (ntry < 10) {
                    goto retry_connect;
                }
            default:
                break;
        }

        nl_socket_destroy(socket);
        return -1;
    }
    socket->states.type = NL_SOCKET_TP_CLIENT;

    /* UDP is "always connected" */
    socket->states.state
        = (socket->states.proto == NL_SOCKET_PT_UDP ? NL_SOCKET_ST_ONLINE
                                                     : NL_SOCKET_ST_PROGRESS);

    events_add((nl_event_descriptor *)socket, EVENT_READ | EVENT_WRITE,
               socket->net);

    if (socket->states.proto == NL_SOCKET_PT_UDP) {
        nl_global *net = socket->net;
        timer_dispatch_async(nl_socket_connected, socket);
    }

    return 0;
}

/*
    The connection failed : the next address of the name, on a new
    descriptor (one that failed to connect can't connect again everywhere).
    0 when there is none left : the caller closes the socket. Otherwise the
    attempt is made, and the socket is closed if it fails at once.
*/
int nl_socket_connect_next(nl_socket *sock)
{
    nl_global *net = sock->net;
    char ip[INET_ADDRSTRLEN];
    int fd, nodelay = 1;

    if (sock->dns_next.next >= sock->dns_next.count
        || (sock->states.proto != NL_SOCKET_PT_TCP
            && sock->states.proto != NL_SOCKET_PT_SSL)) {
        return 0;
    }

    if (inet_ntop(AF_INET, &sock->dns_next.addrs[sock->dns_next.next++],
                  ip, sizeof(ip))
            == NULL
        || (fd = socket(AF_INET, SOCK_STREAM, 0)) == -1) {
        return 0;
    }

    if (setnonblocking(fd) == -1) {
        sclose(fd);
        return 0;
    }

    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, (char *)&nodelay, sizeof(nodelay));

    NL_DEBUG("loop", "[Socket] Can't connect, trying %s\n", ip);

    events_del(sock->s.fd, net);
    sclose(sock->s.fd);

    sock->s.fd = fd;

    /* Closes the socket when it fails */
    nl_socket_connect_ready_to_connect(ip, sock, ARES_SUCCESS);

    return 1;
}

int NL_socket_connect(nl_socket *socket, uint16_t port,
                       const char *remote_ip_host, uint16_t localport)
{
    if (!socket) {
        return -1;
    }
    if (port == 0) {
        nl_socket_destroy(socket);
        return -1;
    }

    socket->remote_port = port;
    socket->local_port  = localport;

    if (NL_SOCKET_ISSECURE(socket)) {
        free(socket->SSL.hostname);
        socket->SSL.hostname = strdup(remote_ip_host);
    }

    if (socket->states.proto == NL_SOCKET_PT_UNIX) {
        socket->dns_state = NULL;
        return nl_socket_connect_ready_to_connect(remote_ip_host, socket, 0);
    }

#ifdef _HAS_ARES_SUPPORT
    socket->dns_next.next = 0;

    socket->dns_state = nl_gethostbyname_all(
        remote_ip_host, nl_socket_connect_ready_to_connect, socket,
        socket->net, socket->dns_next.addrs, &socket->dns_next.count,
        sizeof(socket->dns_next.addrs) / sizeof(socket->dns_next.addrs[0]));

    /*
        The callback can be executed right away (IP address, name in
        /etc/hosts...) and fail : the socket is then closed, and freed later.
    */
    if (socket->states.state == NL_SOCKET_ST_OFFLINE) {
        return -1;
    }

#else
    return nl_socket_connect_ready_to_connect(remote_ip_host, socket, 0);
#endif
    return 0;
}

/*
    Queue a shutdown
*/
void NL_socket_shutdown(nl_socket *socket)
{
    if (!socket) {
        return;
    }

    if (socket->states.state == NL_SOCKET_ST_SHUTDOWN) {
        return;
    }
    if (socket->states.state == NL_SOCKET_ST_PROGRESS
        || socket->states.state == NL_SOCKET_ST_PENDING) {

        nl_socket_destroy(socket);

        return;
    }

    if (socket->states.state != NL_SOCKET_ST_ONLINE) {
        return;
    }

    /* What was written before the shutdown is sent before it */
    nl_socket_cork_flush(socket);

    if (socket->states.state != NL_SOCKET_ST_ONLINE) {
        return;
    }

    if ((socket->states.flags & NL_SOCKET_WOULD_BLOCK)
        || (socket->jobs.head->flags & NL_SOCKET_JOB_ACTIVE)) {
        nl_socket_job_get_slot(socket, NL_SOCKET_JOB_SHUTDOWN);
        // NL_DEBUG("loop", "[Socket] Shutdown pushed to queue\n");
        return;
    }

    nl_shutdown(socket, SHUT_RDWR);
}

int nl_socket_shutdown_delay_cb(void *socket)
{
    NL_socket_shutdown((nl_socket *)socket);

    ((nl_socket *)socket)->delay_timer = NULL;

    return 0;
}

void NL_socket_shutdown_delay(nl_socket *socket, int ms)
{
    if (!socket || socket->delay_timer) {
        return;
    }

    socket->delay_timer =
        NL_timer_create(socket->net, ms, nl_socket_shutdown_delay_cb, socket);
}


/*
    Shutdown the socket without pushing the action to the job list
*/
void NL_socket_shutdown_now(nl_socket *socket)
{
    if (!socket) {
        return;
    }
    if (socket->states.state == NL_SOCKET_ST_SHUTDOWN) {
        return;
    }
    if (socket->states.state == NL_SOCKET_ST_PROGRESS
        || socket->states.state == NL_SOCKET_ST_PENDING) {

        nl_socket_destroy(socket);
        return;
    }
    if (socket->states.state != NL_SOCKET_ST_ONLINE) {
        return;
    }

    nl_shutdown(socket, SHUT_RDWR);
}

void NL_socket_remove_callbacks(nl_socket *socket)
{
    socket->callbacks.on_connect    = NULL;
    socket->callbacks.on_connected  = NULL;
    socket->callbacks.on_disconnect = NULL;
    socket->callbacks.on_drain      = NULL;
    socket->callbacks.on_message    = NULL;
    socket->callbacks.arg           = NULL;
}

static int nl_socket_close(nl_socket *socket)
{
    nl_global *net;

    if (socket == NULL || socket->states.state == NL_SOCKET_ST_OFFLINE)
        return 0;

    net = socket->net;
    nl_dns_invalidate(socket->dns_state);
    socket->states.state = NL_SOCKET_ST_OFFLINE;

    if (socket->callbacks.on_disconnect != NULL) {
        socket->callbacks.on_disconnect(socket, net, socket->callbacks.arg);
    }

    /* A socket whose listen failed has no descriptor, and was never added */
    if (NL_SOCKET_FD(socket) != -1) {
        sclose(NL_SOCKET_FD(socket));

        events_del(NL_SOCKET_FD(socket), net);
    }

    return 1;
}

static void nl_socket_packet_pool_cleaner(nl_pool_t *pool, void *ctx)
{
    nl_socket_packet_t *packet = (nl_socket_packet_t *)pool;
    nl_socket *socket          = (nl_socket *)ctx;

    if (packet->pool.ptr.data != NULL) {
        socket->net->total_memory_buffered -= packet->len - packet->offset;
        nl_socket_release_data(packet->pool.ptr.data, packet->data_type);
    }
}

static void nl_socket_job_pool_cleaner(nl_pool_t *pool, void *ctx)
{
    switch (pool->flags & ~(NL_POOL_ALL_FLAGS | NL_SOCKET_JOB_ACTIVE)) {
        case NL_SOCKET_JOB_WRITEV:
            /* A slot that wrote keeps its list of packets, empty */
            if (pool->ptr.data != NULL) {
                nl_destroy_pool_list_with_cleaner(
                    (nl_pool_list_t *)pool->ptr.data,
                    nl_socket_packet_pool_cleaner, ctx);
            }
            break;
        case NL_SOCKET_JOB_SENDFILE:
            if (pool->flags & NL_SOCKET_JOB_ACTIVE) {
                close(pool->ptr.fd);
                /* Only a file sent as data has one (NULL otherwise) */
                free(((nl_socket_jobs_t *)pool)->chunk);
            }
            break;
        default:
            break;
    }
}

static int nl_socket_free(void *arg)
{
    nl_socket *socket = arg;

    if (socket->SSL.issecure) {
        nl_ssl_destroy(socket->SSL.ssl);
    }
    free(socket->SSL.hostname);

    buffer_delete(&socket->data_in);
    nl_destroy_pool_with_cleaner(socket->jobs.head,
                                  nl_socket_job_pool_cleaner, socket);

    nl_socket_free_lz4(socket);

    free(socket->cork.data);

    if (socket->delay_timer) {
        NL_timer_destroy(socket->net, socket->delay_timer);
    }

    free(socket);

    return 0;
}

static int _nl_socket_destroy(void *arg)
{
    nl_socket *socket = arg;

    if (nl_socket_close(socket)) {
        nl_socket_free(socket);
    }

    return 0;
}

static int nl_socket_destroy_async(nl_socket *socket)
{
    nl_global *net;

    if (socket == NULL || socket->states.state == NL_SOCKET_ST_OFFLINE)
        return -1;

    net = socket->net;

    timer_dispatch_async(_nl_socket_destroy, socket);

    return 0;
}

int nl_socket_destroy(nl_socket *socket)
{
    nl_global *net;

    if (!nl_socket_close(socket)) {
        return -1;
    }

    net = socket->net;
    timer_dispatch_async(nl_socket_free, socket);

    return 0;
}

#define NL_SENDFILE_CHUNK_SIZE 65536

/*
    A file sent as data (TLS, or no sendfile() : Windows) : a chunk at a
    time, read when the socket can take it, so that the file is never in
    memory as a whole, nor read at once by the loop. 1 when it's sent, 0
    when the socket would block (the job keeps what wasn't written), -1 on
    an error.
*/
static int nl_socket_send_file_data(nl_socket *socket, nl_socket_jobs_t *job)
{
    for (;;) {
        size_t left;
        ssize_t n;

        if (job->chunk_off == job->chunk_len) {
            ssize_t nread;

            if (job->chunk == NULL
                && (job->chunk = malloc(NL_SENDFILE_CHUNK_SIZE)) == NULL) {
                return -1;
            }

            do {
                nread = read(job->pool.ptr.fd, job->chunk,
                             NL_SENDFILE_CHUNK_SIZE);
            } while (nread == -1 && errno == EINTR);

            if (nread <= 0) {
                return nread == 0 ? 1 : -1;
            }

            job->chunk_len = nread;
            job->chunk_off = 0;
        }

        left = job->chunk_len - job->chunk_off;

        if (NL_SOCKET_ISSECURE(socket)) {
            ERR_clear_error();

            /* Written as a whole, or again with the same bytes */
            if ((n = nl_ssl_write(socket->SSL.ssl,
                                   job->chunk + job->chunk_off, (int)left))
                <= 0) {
                switch (SSL_get_error(socket->SSL.ssl->con, (int)n)) {
                    case SSL_ERROR_WANT_WRITE:
                    case SSL_ERROR_WANT_READ:
                        socket->SSL.need_write = 1;
                        nl_socket_would_block(socket);
                        return 0;
                    default:
                        return -1;
                }
            }
        } else if ((n = swrite(socket->s.fd, job->chunk + job->chunk_off,
                               left))
                   < 0) {
            if (SOCKERRNO == EAGAIN) {
                nl_socket_would_block(socket);
                return 0;
            }
            if (SOCKERRNO == EINTR) {
                continue;
            }

            return -1;
        }

        job->chunk_off += n;
    }
}

/* The file of the job is sent, or can't be : what it had is released */
static void nl_socket_end_file_data(nl_socket_jobs_t *job)
{
    close(job->pool.ptr.fd);
    free(job->chunk);

    job->chunk         = NULL;
    job->chunk_len     = 0;
    job->chunk_off     = 0;
    job->offset        = 0;
    job->pool.ptr.data = NULL;
}

#if !defined(NL_NO_SENDFILE) && (defined(__APPLE__) || defined(__FREEBSD__))
/*
    The file from |*offset| to its end, or until the socket takes no more :
    0 once it's all sent, -1 otherwise (errno says why : EAGAIN to go on
    later, from |*offset|).

    The sendfile() of BSD says in its length what it sent, also when it
    fails : until 2026-12-19 what was sent before an EAGAIN wasn't counted
    and was sent again, and an EAGAIN before anything was sent was taken for
    the end of the file.
*/
static off_t nl_socket_sendfile_bsd(nl_socket *socket, int fd, off_t *offset)
{
    for (;;) {
        off_t sent = 4096;
        int ret    = sendfile(fd, socket->s.fd, *offset, &sent, NULL, 0);

        *offset += sent;

        if (ret == 0) {
            if (sent == 0) {
                /* The end of the file */
                return 0;
            }
            continue;
        }

        if (errno != EINTR) {
            return -1;
        }
    }
}
#endif

int NL_sendfile(nl_socket *socket, const char *file)
{
    int fd;
    nl_socket_jobs_t *job;
    off_t offset_file = 0, nwrite = 0;

    if (socket->states.state != NL_SOCKET_ST_ONLINE) {
        return 0;
    }

    /* The file goes after what was written before it */
    nl_socket_cork_flush(socket);

    if ((fd = open(file, O_RDONLY | O_BINARY)) == -1) {
        NL_ERROR("loop", "[Socket] Failed to open %s - %s\n", file, strerror(errno));
        return 0;
    }

    if (NL_SOCKET_IS_LZ4(socket, tx)) {
        /*
            Compressed by NL_socket_write() : the whole file goes through it
            (the "tcp-lz4" sockets only)
        */
        for (;;) {
            unsigned char *chunk = malloc(NL_SENDFILE_CHUNK_SIZE);
            ssize_t nread;

            if (chunk == NULL) {
                break;
            }

            do {
                nread = read(fd, chunk, NL_SENDFILE_CHUNK_SIZE);
            } while (nread == -1 && errno == EINTR);

            if (nread <= 0) {
                free(chunk);
                break;
            }

            /* The socket releases |chunk|, even when it fails */
            if (NL_socket_write(socket, chunk, nread, NL_DATA_AUTORELEASE)
                == -1) {
                break;
            }
        }

        close(fd);

        return 1;
    }

#ifdef NL_NO_SENDFILE
    /* No sendfile() (Windows) : always sent as data */
    if (1) {
#else
    if (NL_SOCKET_ISSECURE(socket)) {
#endif
        /*
            sendfile() writes on the descriptor : the file would be sent in
            clear in the middle of the TLS stream. Its content is sent as
            data, by a job (nl_socket_send_file_data()).
        */
        int direct = !(socket->states.flags & NL_SOCKET_WOULD_BLOCK)
                     && !(socket->jobs.head->flags & NL_SOCKET_JOB_ACTIVE);

        job              = nl_socket_job_get_slot(socket, NL_SOCKET_JOB_SENDFILE);
        job->pool.ptr.fd = fd;
        job->offset      = 0;
        job->chunk       = NULL;
        job->chunk_len   = 0;
        job->chunk_off   = 0;

        if (direct) {
            /* Until the socket would block : the rest from the loop */
            nl_socket_do_jobs(socket);
        } else {
            nl_socket_would_block(socket);
        }

        return 1;
    }

    if ((socket->states.flags & NL_SOCKET_WOULD_BLOCK)
        || (socket->jobs.head->flags & NL_SOCKET_JOB_ACTIVE)) {

        nl_socket_would_block(socket);
        job              = nl_socket_job_get_slot(socket, NL_SOCKET_JOB_SENDFILE);
        job->pool.ptr.fd = fd;
        job->chunk       = NULL;
        /* From its start, whatever the slot was used for (BSD gives the offset) */
        job->offset = 0;

        return 1;
    }
#if defined(NL_NO_SENDFILE)
    /* Not reached */
    nwrite = -1;
    errno  = ENOSYS;
#elif (defined(__APPLE__) || defined(__FREEBSD__))
    nwrite = nl_socket_sendfile_bsd(socket, fd, &offset_file);
#else
    do {
        nwrite = sendfile(socket->s.fd, fd, NULL, 4096);
    } while (nwrite > 0);
#endif
    if (nwrite == -1 && errno == EAGAIN) {
        nl_socket_would_block(socket);
        job              = nl_socket_job_get_slot(socket, NL_SOCKET_JOB_SENDFILE);
        job->pool.ptr.fd = fd;
        job->chunk       = NULL;
        /* BSD/OSX require offset */
        job->offset = offset_file;
    } else {
        // NL_DEBUG("loop", "[Socket] File sent...\n");
        close(fd);
    }

    return 1;
}

int NL_socket_writev(nl_socket *socket, const struct iovec *iov, int iovcnt)
{
    ssize_t wroteBytes;

    if (!socket || socket->states.state != NL_SOCKET_ST_ONLINE
        || iovcnt == 0) {
        return -1;
    }

    if (NL_SOCKET_ISSECURE(socket)) {
        /*TODO: SSL, NOT IMPLEMENTED */
        return -1;
    }

    nl_socket_cork_flush(socket);

    if ((socket->states.flags & NL_SOCKET_WOULD_BLOCK)
        || (socket->jobs.head->flags & NL_SOCKET_JOB_ACTIVE)) {
        return 1;
    }
    wroteBytes = writev(socket->s.fd, iov, iovcnt);
    /* TODO: Verify if the write was finished */
    if (wroteBytes == -1) {
        NL_ERROR("loop", "[Socket] IO error (%d) : %s\n", NL_SOCKET_FD(socket), strerror(errno));
        socket->states.flags |= NL_SOCKET_BROKEN;
        NL_socket_shutdown_now(socket);
        return -1;
    }

    return 0;
}

/* Send what was written while the socket was corked */
static void nl_socket_cork_flush(nl_socket *socket)
{
    size_t used = socket->cork.used;
    int depth   = socket->cork.depth;

    if (used == 0) {
        return;
    }

    socket->cork.used  = 0;
    socket->cork.depth = 0;

    /* Copied if it can't be written right now : the buffer is used again */
    NL_socket_write(socket, socket->cork.data, used, NL_DATA_COPY);

    socket->cork.depth = depth;
}

void NL_socket_cork(nl_socket *socket)
{
    if (socket) {
        socket->cork.depth++;
    }
}

void NL_socket_uncork(nl_socket *socket)
{
    if (!socket || socket->cork.depth == 0) {
        return;
    }

    if (--socket->cork.depth == 0) {
        nl_socket_cork_flush(socket);
    }
}

int NL_socket_write(nl_socket *socket, void *data, size_t len,
                     nl_socket_data_autorelease data_type)
{
    size_t t_bytes = 0, r_bytes = len;
    ssize_t n    = 0;
    int io_error = 0, rerrno = 0;

    if (!socket || socket->states.state != NL_SOCKET_ST_ONLINE || len == 0) {

        nl_socket_release_data(
            data, (data_type == NL_DATA_COPY ? NL_DATA_OWN : data_type));
        return -1;
    }

    if (socket->cork.depth > 0) {
        if (socket->cork.used + len > NL_SOCKET_CORK_MAX_SIZE) {
            /* Too much to gather : in order, what waits first */
            nl_socket_cork_flush(socket);

            if (socket->states.state != NL_SOCKET_ST_ONLINE) {
                nl_socket_release_data(
                    data,
                    (data_type == NL_DATA_COPY ? NL_DATA_OWN : data_type));
                return -1;
            }
        }

        if (len <= NL_SOCKET_CORK_MAX_SIZE) {
            if (socket->cork.used + len > socket->cork.size) {
                socket->cork.size
                    = nl_max(socket->cork.used + len,
                              nl_min(socket->cork.size * 2 + 1024,
                                      NL_SOCKET_CORK_MAX_SIZE));
                socket->cork.data
                    = realloc(socket->cork.data, socket->cork.size);
            }

            memcpy(socket->cork.data + socket->cork.used, data, len);
            socket->cork.used += len;

            nl_socket_release_data(
                data, (data_type == NL_DATA_COPY ? NL_DATA_OWN : data_type));

            return 0;
        }
    }

    if ((socket->states.flags & NL_SOCKET_WOULD_BLOCK)
        || (socket->jobs.head->flags & NL_SOCKET_JOB_ACTIVE)) {
        nl_socket_queue_data(socket, data, len, 0, data_type);
        return len;
    }

    if (NL_SOCKET_ISSECURE(socket)) {
        int w;
        // NL_DEBUG("loop", "[Socket] Want write on a secure connection\n");

        ERR_clear_error();

        if ((w = nl_ssl_write(socket->SSL.ssl, data, len)) == -1) {
            unsigned long err = SSL_get_error(socket->SSL.ssl->con, w);
            switch (err) {
                case SSL_ERROR_ZERO_RETURN:
                    break;
                case SSL_ERROR_WANT_WRITE:
                case SSL_ERROR_WANT_READ:
                    /*
                        Flag that indicates that we need to recall
                        the same nl_ssl_write() in the next socket read event.
                        We will call nl_socket_do_jobs() to retry.
                    */
                    socket->SSL.need_write = 1;

                    /*  In the case where OpenSSL didn't manage to write
                        the whole buffer we need to recall nl_ssl_write()
                        with the same buffer content and len.

                        SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER is set in order
                        to give a chance to a NL_DATA_STATIC
                        to be wired with zero-copy.

                        TODO: check SSL_MODE_ENABLE_PARTIAL_WRITE for
                        more granulated buffer.
                    */
                    nl_socket_would_block(socket);

                    nl_socket_queue_data(socket, data, len, 0, data_type);
                    return len;
                default:
                    io_error = 1;
                    break;
            }
        }

    } else {
        if (NL_SOCKET_IS_LZ4(socket, tx)) {

            int number_of_blocks
                = len / NL_LZ4_BLOCK_SIZE + (len % NL_LZ4_BLOCK_SIZE ? 1 : 0);

            /* Maximum size of a compressed buffer */
            int block_size = NL_LZ4_BLOCK_COMP_SIZE;
            /*
                Add 4 bytes to save the original size of each block
            */
            int dst_len = (block_size + sizeof(int)) * number_of_blocks;
            /*
                Check if we can use our pre-allocated buffer
            */
            char *dst_cmp = (dst_len > NL_LZ4_BUFFER_SIZE)
                                ? (char *)malloc(dst_len)
                                : socket->lz4.tx.cmp_buffer;

            int dst_pos = 0;
            for (int cur_block = 0; cur_block < number_of_blocks; cur_block++) {

                int cmp_len = LZ4_compress_fast_continue(
                    socket->lz4.tx.ctx,
                    /* src */ (char *)data + (cur_block * NL_LZ4_BLOCK_SIZE),
                    /* dst */ dst_cmp + dst_pos + sizeof(int),
                    /* src_size */ nl_min(
                        NL_LZ4_BLOCK_SIZE,
                        len - (NL_LZ4_BLOCK_SIZE * cur_block)),
                    /* dst_size */ block_size, 1);

                /* Copy the compressed size, right before the compressed data */
                memcpy(dst_cmp + dst_pos, &cmp_len, sizeof(int));

                dst_pos += cmp_len + sizeof(int);

                if (cmp_len <= 0) {
                    NL_ERROR("loop", "[Socket] LZ4 compression error %d\n", cmp_len);
                    return -1;
                }
            }

            /*
                We can't keep track of our buffer.
                Save it. (max 64KB)
            */
            LZ4_saveDict(socket->lz4.tx.ctx, socket->lz4.tx.dict_buffer,
                             NL_LZ4_DICT_BUFFER_SIZE);

            /*
                Release the original data since we're using the compressed one,
                and that the dict was saved to LZ4.
            */
            nl_socket_release_data(
                data, (data_type == NL_DATA_COPY ? NL_DATA_OWN : data_type));

            data = dst_cmp;
            len = r_bytes = dst_pos;

            data_type = (dst_cmp == socket->lz4.tx.cmp_buffer) ? NL_DATA_OWN
                                                               : NL_DATA_COPY;
        }

        while (t_bytes < len) {

            if ((n = swrite(socket->s.fd, data + t_bytes, r_bytes)) < 0) {
                if (SOCKERRNO == EAGAIN && r_bytes != 0) {
                    nl_socket_would_block(socket);
                    nl_socket_queue_data(socket, data, len, t_bytes,
                                          data_type);
                    return r_bytes;
                } else {
                    io_error = 1;
                    rerrno   = SOCKERRNO;
                    break;
                }
            }

            t_bytes += n;
            r_bytes -= n;
        }

    }


    nl_socket_release_data(
        data, (data_type == NL_DATA_COPY && !NL_SOCKET_IS_LZ4(socket, tx)
                   ? NL_DATA_OWN
                   : data_type));

    if (io_error) {
        NL_ERROR("loop", "[Socket] IO error (%d) : %s\n", NL_SOCKET_FD(socket), strerror(rerrno));
        socket->states.flags |= NL_SOCKET_BROKEN;
        NL_socket_shutdown_now(socket);
        return -1;
    }

    return 0;
}

uint16_t NL_socket_port(nl_socket *socket)
{
    if (!socket) {
        return 0;
    }


    return ntohs(socket->sockaddr.sin_port);

}

char *NL_socket_ipv4(nl_socket *socket)
{
    if (!socket) {
        return NULL;
    }

    /*
        /!\ this is not reentrant
    */
    char *ip = inet_ntoa(socket->sockaddr.sin_addr);

    return ip;
}

int NL_socket_is_online(nl_socket *socket)
{
    return (socket && socket->states.state == NL_SOCKET_ST_ONLINE);
}

int NL_socket_is_broken(nl_socket *socket)
{
    return (socket && (socket->states.flags & NL_SOCKET_BROKEN) != 0);
}

int nl_socket_do_jobs(nl_socket *socket)
{
    int njobsdone = 0;

#if defined(IOV_MAX)
    const size_t max_chunks = IOV_MAX;
#elif defined(MAX_IOVEC)
    const size_t max_chunks = MAX_IOVEC;
#elif defined(UIO_MAXIOV)
    const size_t max_chunks = UIO_MAXIOV;
#elif(defined(__FreeBSD__) && __FreeBSD_version < 500000) \
    || defined(__DragonFly__) || defined(__APPLE__)
    const size_t max_chunks = 1024;
#elif defined(_SC_IOV_MAX)
    const size_t max_chunks = sysconf(_SC_IOV_MAX);
#else
    const unsigned int max_chunks = 1024;
#endif
    nl_socket_jobs_t *job;
    struct iovec chunks[max_chunks];
    job = (nl_socket_jobs_t *)socket->jobs.head;

    while (job != NULL && (job->pool.flags & NL_SOCKET_JOB_ACTIVE)) {
        switch (job->pool.flags
                & ~(NL_POOL_ALL_FLAGS | NL_SOCKET_JOB_ACTIVE)) {
            case NL_SOCKET_JOB_WRITEV: {
                unsigned i;
                ssize_t n;
                nl_pool_list_t *plist = (nl_pool_list_t *)job->pool.ptr.data;
                nl_socket_packet_t *packet
                    = (nl_socket_packet_t *)plist->head;

                if (NL_SOCKET_ISSECURE(socket)) {
                    ERR_clear_error();

                    while (packet != NULL && packet->pool.ptr.data != NULL) {

                        if ((n = nl_ssl_write(socket->SSL.ssl,
                                               packet->pool.ptr.data,
                                               packet->len))
                            == -1) {

                            unsigned long err
                                = SSL_get_error(socket->SSL.ssl->con, n);
                            switch (err) {
                                case SSL_ERROR_ZERO_RETURN:
                                    break;
                                case SSL_ERROR_WANT_WRITE:
                                case SSL_ERROR_WANT_READ:
                                    socket->SSL.need_write = 1;
                                    nl_socket_would_block(socket);
                                    return 0;
                                default:
                                    socket->states.flags |= NL_SOCKET_BROKEN;
                                    NL_socket_shutdown_now(socket);
                                    return 0;
                            }
                        }
                        nl_socket_release_data(packet->pool.ptr.data,
                                                packet->data_type);
                        packet->pool.ptr.data = NULL;
                        packet = (nl_socket_packet_t *)nl_pool_head_to_queue(
                            plist);
                    }
                } else {

                chunk:
                    for (i = 0; packet != NULL && i < max_chunks; i++) {
                        if (packet->pool.ptr.data == NULL) {
                            break;
                        }

                        chunks[i].iov_base
                            = (char *)packet->pool.ptr.data + packet->offset;
                        chunks[i].iov_len = packet->len - packet->offset;

                        packet = (nl_socket_packet_t *)packet->pool.next;
                    }

                rewrite:
                    if ((n = writev(socket->s.fd, chunks, i)) == -1) {
                        if (errno == EAGAIN) {
                            nl_socket_would_block(socket);
                            return 0;
                        } else if (errno == EINTR) {
                            goto rewrite;
                        } else {
                            NL_ERROR("loop", "[Socket] writev() IO error: disconnect\n");
                            socket->states.flags |= NL_SOCKET_BROKEN;
                            NL_socket_shutdown_now(socket);
                            return -1;
                        }
                    }
                    socket->net->total_memory_buffered -= n;
                    socket->current_buffer_memory_bytes -= n;

                    packet = (nl_socket_packet_t *)plist->head;

                    while (packet != NULL && packet->pool.ptr.data != NULL) {
                        n -= packet->len - packet->offset;

                        /* packet not finished */
                        if (n < 0) {
                            packet->offset = packet->len + n;
                            break;
                        }
                        nl_socket_release_data(packet->pool.ptr.data,
                                                packet->data_type);
                        packet->pool.ptr.data = NULL;

                        packet = (nl_socket_packet_t *)nl_pool_head_to_queue(
                            plist);

                        if (n == 0) {
                            break;
                        }
                    }

                    /* job not finished */
                    if (packet->pool.ptr.data != NULL) {
                        goto chunk;
                    }

                }

                break;
            }
            case NL_SOCKET_JOB_SENDFILE: {
                off_t nwrite = 4096;
#if defined(NL_NO_SENDFILE)
                if (1) {
#else
                if (NL_SOCKET_ISSECURE(socket)) {
#endif
                    int ret = nl_socket_send_file_data(socket, job);

                    if (ret == 0) {
                        return 0;
                    }

                    if (ret == -1) {
                        NL_ERROR("loop", "[Socket] Can't send a file : disconnect\n");
                        nl_socket_end_file_data(job);
                        job->pool.flags &= ~NL_SOCKET_JOB_ACTIVE;
                        NL_socket_shutdown_now(socket);

                        return -1;
                    }

                    nl_socket_end_file_data(job);

                    break;
                }
#if defined(NL_NO_SENDFILE)
                nwrite = -1;
                errno  = ENOSYS;
#elif (defined(__APPLE__) || defined(__FREEBSD__))
                nwrite = nl_socket_sendfile_bsd(socket, job->pool.ptr.fd,
                                                &job->offset);
#else
                do {
                    nwrite
                        = sendfile(socket->s.fd, job->pool.ptr.fd, NULL, 4096);
                } while (nwrite > 0);
#endif
                /* Job not finished */
                if (nwrite == -1 && errno == EAGAIN) {
                    nl_socket_would_block(socket);
                    return 0;
                }
/* Job finished */
                close(job->pool.ptr.fd);
                job->offset        = 0;
                job->pool.ptr.data = NULL;

                break;
            }

            case NL_SOCKET_JOB_SHUTDOWN:

                nl_shutdown(socket, SHUT_RDWR);

                return -1;
            default:
                break;
        }

        job->pool.flags &= ~NL_SOCKET_JOB_ACTIVE;
        njobsdone++;

        /*
            The jobs that wait are the ones from the head to the current
            slot. Once the last one is done the head is the current slot,
            which the next job takes. Otherwise the slot done goes after
            the spare ones, and the next job is the head.
        */
        if (job == (nl_socket_jobs_t *)socket->jobs.current) {
            break;
        }

        job = (nl_socket_jobs_t *)nl_pool_head_to_queue(&socket->jobs);
    }

    return njobsdone;
}

static int nl_socket_queue_data(nl_socket *socket, unsigned char *data,
                                 size_t len, size_t offset,
                                 nl_socket_data_autorelease data_type)
{
    nl_socket_jobs_t *job;
    nl_socket_packet_t *packets;
    nl_pool_list_t *list;

    /* if the data is a local scoped data, copy it */
    data_type = (data_type == NL_DATA_STATIC ? NL_DATA_COPY : data_type);

    if (data_type == NL_DATA_COPY) {
        unsigned char *data_copy = malloc(len);
        memcpy(data_copy, data, len);
        data = data_copy;
    }

    job  = nl_socket_job_get_slot(socket, NL_SOCKET_JOB_WRITEV);
    list = job->pool.ptr.data;

    if (list == NULL) {
        list               = nl_socket_new_packet_queue(8);
        job->pool.ptr.data = list;
    }
    packets = (nl_socket_packet_t *)list->current;

    packets->pool.ptr.data = data;
    packets->len           = len;
    packets->offset        = offset;
    packets->data_type     = data_type;

    /* Always have spare slots */
    if (packets->pool.next == NULL) {
        nl_grow_pool(list, 8);
    }

    list->current = packets->pool.next;

    socket->current_buffer_memory_bytes += len - offset;
    socket->net->total_memory_buffered += len - offset;

    /* Check whether we're exceeding the buffer max memory */
    if (socket->max_buffer_memory_mb != 0
        && socket->current_buffer_memory_bytes
               > (socket->max_buffer_memory_mb * 1024ULL * 1024ULL)) {

        NL_ERROR("loop", "[Socket] Maximum buffer size reached for socket %d\n",
                socket->s.fd);
        NL_socket_shutdown_now(socket);
    }

    return 0;
}


void NL_socket_set_verify(nl_socket *socket, int verify)
{
    socket->SSL.verify = (verify != 0);
}

const char *NL_socket_get_verify_error(nl_socket *socket)
{
    return NL_SOCKET_ISSECURE(socket)
               ? nl_ssl_get_verify_error(socket->SSL.ssl) : NULL;
}

int nl_socket_connected(void *arg)
{
    nl_socket *socket = (nl_socket *)arg;

    if (NL_SOCKET_ISSECURE(socket)) {
        socket->SSL.ssl
            = nl_ssl_init_con(socket->net->ssl_global_ctx, socket->s.fd, 0);

        if (!nl_ssl_setup_client(socket->SSL.ssl, socket->SSL.hostname,
                                  socket->SSL.verify)) {
            nl_socket_destroy(socket);
            return 0;
        }
    }

    if (socket->callbacks.on_connected != NULL) {
        socket->callbacks.on_connected(socket, socket->net,
                                       socket->callbacks.arg);
    }

    return 0;
}

int nl_socket_accept(nl_socket *socket)
{
    int fd;
    socklen_t sin_size = sizeof(struct sockaddr_in);
    struct sockaddr_in their_addr;
    nl_socket *client;

    while (1) { /* walk through backlog */
        fd = accept(socket->s.fd, (struct sockaddr *)&their_addr,
                    &sin_size);

        if (fd == -1) {
            if (SOCKERRNO == EINTR) continue;
            /* TODO : case ECONNABORTED */
            break;
        }

        client = NL_socket_new(socket->states.proto, fd, socket->net);

        memcpy(&client->sockaddr, &their_addr, sizeof(struct sockaddr_in));

        /* clients inherits server callbacks */
        client->callbacks = socket->callbacks;
        client->parent    = socket;

        client->states.state = NL_SOCKET_ST_ONLINE;
        client->states.type  = NL_SOCKET_TP_CLIENT;

        if (NL_SOCKET_ISSECURE(socket)) {
            client->SSL.ssl
                = nl_ssl_init_con(socket->SSL.ssl, client->s.fd, 1);
        }

        events_add((nl_event_descriptor *)client, EVENT_READ | EVENT_WRITE,
                   socket->net);

        if (socket->callbacks.on_connect != NULL) {
            socket->callbacks.on_connect(socket, client, socket->net,
                                         socket->callbacks.arg);
        }
    }

    return 0;
}

int nl_socket_read_udp(nl_socket *server)
{
/* UDP packet can't exceed this size */
#define MAX_PACKET_SIZE_UDP 65535
    struct sockaddr_in address;
    socklen_t address_len = sizeof(struct sockaddr_in);

    char buff[MAX_PACKET_SIZE_UDP];
    int rlen = 0;

    while ((rlen = recvfrom(server->s.fd, buff, MAX_PACKET_SIZE_UDP, 0,
                            (struct sockaddr *)&address, &address_len))
           > 0) {

        if (rlen < 1) {
            return 0;
        }

        buff[rlen] = '\0';

        if (server->callbacks.on_message != NULL) {
            server->callbacks.on_message(server, server->net,
                                         (unsigned char *)buff, rlen, &address,
                                         server->callbacks.arg);
        }
    }
#undef MAX_PACKET_SIZE_UDP

    return 1;
}

int nl_socket_write_udp(nl_socket *from, const char *data, size_t len,
                         const char *ip, uint16_t port)
{
    if (from->states.proto != NL_SOCKET_PT_UDP) {
        NL_WARN("loop",
            "[Socket] Trying to call sendto from a non UDP socket\n");
        return -1;
    }

    struct sockaddr_in addr;

    addr.sin_family      = AF_INET;
    addr.sin_port        = htons(port);
    addr.sin_addr.s_addr = inet_addr(ip);
    memset(&(addr.sin_zero), '\0', 8);

    int ret = sendto(from->s.fd, data, len, 0, (struct sockaddr *)&addr,
                     sizeof(addr));

    if (ret == -1) {
        int err = SOCKERRNO;

        NL_WARN("loop", "[Socket] UDP I/O Error (%d): %s\n", err,
               strerror(err));

        if (err == EAGAIN) {
            NL_DEBUG("loop", "[Socket] EAGAIN on UDP sendto()\n");
        }
    }

    return ret;
}

static int nl_shutdown(nl_socket *socket, int rw)
{
    if (socket->states.state != NL_SOCKET_ST_ONLINE) {
        return 1;
    }

    if (NL_SOCKET_ISSECURE(socket)) {
        nl_ssl_shutdown(socket->SSL.ssl);
    }

    if (socket->states.proto != NL_SOCKET_PT_UDP) {
        shutdown(socket->s.fd, rw);
    }

    socket->states.state = NL_SOCKET_ST_SHUTDOWN;

    if (socket->states.type == NL_SOCKET_TP_SERVER) {
        nl_socket_destroy(socket);
    } else {
        nl_socket_destroy_async(socket);
    }
    return 1;
}

static int nl_socket_read_lz4_stream(nl_socket *socket)
{
    const char *pData = (char *)socket->data_in.data;
    ssize_t pLen      = socket->data_in.used;
    char tmpBuf[NL_LZ4_BLOCK_SIZE];
    int leftOver            = 0;
    int to_copy_from_socket = 0;

    /*
        We have some leftover data in our data buffer
    */
    if (socket->lz4.rx.buffer.used) {
        to_copy_from_socket
            = nl_min(socket->data_in.used,
                      socket->lz4.rx.buffer.size - socket->lz4.rx.buffer.used);

        memcpy(socket->lz4.rx.buffer.data + socket->lz4.rx.buffer.used,
               socket->data_in.data, to_copy_from_socket);

        socket->lz4.rx.buffer.used += to_copy_from_socket;

        pLen  = socket->lz4.rx.buffer.used;
        pData = socket->lz4.rx.buffer.data;

        /*
            Amount of data remaining in our socket buffer
        */
        leftOver = socket->data_in.used - to_copy_from_socket;
    }

    while (pLen > 0) {

        int buffer_pos = 0;

        /* Read next block size */
        if (socket->lz4.rx.decompress_position < sizeof(int)) {
            buffer_pos = nl_min(
                pLen, sizeof(int) - socket->lz4.rx.decompress_position);

            memcpy(&socket->lz4.rx.current_block_size
                       + socket->lz4.rx.decompress_position,
                   pData, buffer_pos);

            pData += buffer_pos;
        }

        socket->lz4.rx.decompress_position += pLen;

        /* do we have enough data? */
        if (pLen > buffer_pos
            && socket->lz4.rx.current_block_size <= NL_LZ4_BLOCK_COMP_SIZE
            && pLen - buffer_pos >= socket->lz4.rx.current_block_size) {

            int rc = LZ4_decompress_safe_continue(
                socket->lz4.rx.ctx,
                /* src */ pData,
                /* dst */ tmpBuf,
                /* comp size */ socket->lz4.rx.current_block_size,
                /* maxDecompressedSize */ NL_LZ4_BLOCK_SIZE);

            if (rc <= 0) {
                NL_ERROR("loop", "[Socket] LZ4 Decompression error %d\n", rc);
                return -1;
            }

            if (socket->lz4.rx.dict_buffer.pos + rc
                > NL_LZ4_DICT_BUFFER_SIZE) {
                int availsize
                    = NL_LZ4_DICT_BUFFER_SIZE - socket->lz4.rx.dict_buffer.pos;
                int needsize = rc - availsize;

                memmove(socket->lz4.rx.dict_buffer.data,
                        socket->lz4.rx.dict_buffer.data + needsize,
                        socket->lz4.rx.dict_buffer.pos - needsize);

                memcpy((socket->lz4.rx.dict_buffer.data
                        + socket->lz4.rx.dict_buffer.pos)
                           - needsize,
                       tmpBuf, rc);

                socket->lz4.rx.dict_buffer.pos = NL_LZ4_DICT_BUFFER_SIZE;
            } else {
                memcpy(socket->lz4.rx.dict_buffer.data
                           + socket->lz4.rx.dict_buffer.pos,
                       tmpBuf, rc);
                socket->lz4.rx.dict_buffer.pos += rc;
            }

            LZ4_setStreamDecode(socket->lz4.rx.ctx,
                                    socket->lz4.rx.dict_buffer.data,
                                    socket->lz4.rx.dict_buffer.pos);

            socket->callbacks.on_read(socket, (const unsigned char *)tmpBuf, rc,
                                      socket->net, socket->callbacks.arg);

            pLen -= socket->lz4.rx.current_block_size + sizeof(int);
            pData += socket->lz4.rx.current_block_size;

            if (leftOver) {
                /*
                    Reset pData into out original socket data
                    to avoid unecessary data copy
                */
                int consumed
                    = socket->lz4.rx.current_block_size
                      - (socket->lz4.rx.buffer.used - to_copy_from_socket);

                pData    = (const char *)socket->data_in.data + consumed;
                pLen     = socket->data_in.used - consumed;
                leftOver = 0;
            }

            if (socket->lz4.rx.buffer.used) {
                socket->lz4.rx.buffer.used = 0;
            }

            socket->lz4.rx.decompress_position = 0;
            socket->lz4.rx.current_block_size  = 0;

        } else if (socket->lz4.rx.current_block_size
                   > NL_LZ4_BLOCK_COMP_SIZE) {
            /* invalid block size received */
            NL_ERROR("loop", "[Socket] io_error from block size (%d)\n",
                    socket->lz4.rx.current_block_size);
            return -1;
        } else if (pLen - buffer_pos < socket->lz4.rx.current_block_size) {
            memmove(socket->lz4.rx.buffer.data, pData, pLen);
            socket->lz4.rx.buffer.used = pLen - buffer_pos;
            break;
        } /* else if not enough data */
    }


    return 0;
}

/* Gives what was read to on_read. Returns -1 on an error of the LZ4 stream */
static int nl_socket_dispatch_read(nl_socket *socket)
{
    int ret = 0;

    if (socket->data_in.used == 0) {
        return 0;
    }

    if (socket->callbacks.on_read != NULL
        && socket->states.state != NL_SOCKET_ST_SHUTDOWN) {

        if (NL_SOCKET_IS_LZ4(socket, rx)) {
            ret = nl_socket_read_lz4_stream(socket);
        } else {
            socket->callbacks.on_read(socket, socket->data_in.data,
                                      socket->data_in.used, socket->net,
                                      socket->callbacks.arg);
        }
    }

    socket->data_in.used = 0;

    return ret;
}

/* Consume socket buffer */
int nl_socket_read(nl_socket *socket)
{
    ssize_t nread;
    int io_error = 0;

    if (NL_SOCKET_ISSECURE(socket) && socket->SSL.need_write) {
        socket->SSL.need_write = 0;
        nl_socket_do_jobs(socket);
    }

    if (socket->states.state != NL_SOCKET_ST_ONLINE) {

        return 0;
    }
    do {
        size_t room;

        buffer_prepare(&socket->data_in, NL_SOCKET_READ_CHUNK);

        /* Not past NL_SOCKET_READ_MAX in one call */
        room = socket->data_in.size - socket->data_in.used;
        if (socket->data_in.used + room > NL_SOCKET_READ_MAX) {
            room = nl_max(NL_SOCKET_READ_MAX - nl_min(socket->data_in.used,
                                                      NL_SOCKET_READ_MAX),
                          NL_SOCKET_READ_CHUNK);
        }

        if (NL_SOCKET_ISSECURE(socket)) {
            ERR_clear_error();

            nread = nl_ssl_read(socket->SSL.ssl,
                                 socket->data_in.data + socket->data_in.used,
                                 room);

            if (nread < 0) {
                unsigned long err = SSL_get_error(socket->SSL.ssl->con, nread);

                switch (err) {
                    case SSL_ERROR_ZERO_RETURN:
                        nread = 0;
                        break;
                    case SSL_ERROR_WANT_WRITE:
                        break;
                    case SSL_ERROR_WANT_READ:
                        break;
                    default:
                        if (ERR_GET_REASON(ERR_peek_error())
                            != SSL_R_UNEXPECTED_EOF_WHILE_READING) {
                            socket->states.flags |= NL_SOCKET_BROKEN;
                        }
                        NL_socket_shutdown_now(socket);
                        return 0;
                }
            }
            socket->data_in.used += nl_max(nread, 0);
        } else {

        socket_reread:
            nread = sread(socket->s.fd,
                          socket->data_in.data + socket->data_in.used, room);

            if (nread == -1) {
                switch (SOCKERRNO) {
                    case EINTR:
                        goto socket_reread;
                    case EAGAIN:
                        break;
                    case ETIMEDOUT:
                    /* fall through */
                    default:
                        io_error = 1;
                        break;
                }
            }

            socket->data_in.used += nl_max(nread, 0);

        }

        /* Given as it comes : the buffer doesn't hold all that is there */
        if (nread > 0 && socket->data_in.used >= NL_SOCKET_READ_MAX) {
            if (nl_socket_dispatch_read(socket) != 0) {
                io_error = 1;
                break;
            }
            if (socket->states.state != NL_SOCKET_ST_ONLINE) {
                return 0;
            }
        }

    } while (nread > 0);

    if (nl_socket_dispatch_read(socket) != 0) {
        io_error = 1;
    }

    if (socket->data_in.size > NL_SOCKET_READ_KEEP) {
        free(socket->data_in.data);
        buffer_init(&socket->data_in);
    }

    if ((nread == 0 || io_error)
        && socket->states.state != NL_SOCKET_ST_SHUTDOWN) {
        if (io_error) {
            NL_ERROR("loop", "[Socket] Socket %d disconnected because of IO error\n",
                    socket->s.fd);
            socket->states.flags |= NL_SOCKET_BROKEN;
        }
        nl_socket_destroy(socket);

        return -1;
    }

    return socket->data_in.used;
}


static nl_socket_jobs_t *nl_socket_job_get_slot(nl_socket *socket, int type)
{
    nl_socket_jobs_t *jobs = (nl_socket_jobs_t *)socket->jobs.current;

    /* If we request a write job we can push the data to the iov list */
    if (type == NL_SOCKET_JOB_WRITEV
        && (jobs->pool.flags & NL_SOCKET_JOB_ACTIVE)
        && (jobs->pool.flags & NL_SOCKET_JOB_WRITEV)) {

        return jobs;
    }

    if (jobs->pool.flags & NL_SOCKET_JOB_ACTIVE) {
        jobs = (nl_socket_jobs_t *)(jobs
                                            == (nl_socket_jobs_t *)
                                                   socket->jobs.queue
                                        ? nl_grow_pool(&socket->jobs, 2)
                                        : jobs->pool.next);

        socket->jobs.current = (nl_pool_t *)jobs;
    }

    /*
        A slot keeps the type of its last job : a slot that wrote keeps its
        list of packets (empty), which is only of use to another write.
    */
    if ((jobs->pool.flags & NL_SOCKET_JOB_WRITEV) && jobs->pool.ptr.data != NULL
        && type != NL_SOCKET_JOB_WRITEV) {

        nl_destroy_pool_list_with_cleaner((nl_pool_list_t *)jobs->pool.ptr.data,
                                          nl_socket_packet_pool_cleaner, socket);
    }

    if (!(jobs->pool.flags & NL_SOCKET_JOB_WRITEV)
        || type != NL_SOCKET_JOB_WRITEV) {
        jobs->pool.ptr.data = NULL;
    }

    jobs->pool.flags = (jobs->pool.flags & NL_POOL_ALL_FLAGS)
                       | NL_SOCKET_JOB_ACTIVE | type;

    return jobs;
}

static void nl_init_job_list(nl_pool_list_t *list, size_t n)
{
    nl_init_pool_list(list, sizeof(nl_socket_jobs_t), n);
}

static nl_pool_list_t *nl_socket_new_packet_queue(size_t n)
{
    return nl_new_pool_list(sizeof(nl_socket_packet_t), n);
}

