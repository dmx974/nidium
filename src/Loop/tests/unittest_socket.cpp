/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <nl_netlib.h>
#include <nl_socket.h>

#ifdef __APPLE__
#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#endif

//@TODO: int NL_socket_listen(nl_socket *socket, uint16_t port, const char
//*local_ip, int defer_accept, int reuse_port);
//@TODO: int NL_socket_connect(nl_socket *socket, uint16_t port, const char
//*local_ip, int defer_accept, int reuse_port);
//@TODO: int NL_socket_write(nl_socket *socket, void *data, const char
//*local_ip, int defer_accept, int reuse_port);
//@TODO: int NL_socket_writev(nl_socket *socket, const struct iovec *iov, int
//iovcnt);
//@TODO: void NL_socket_shutdown(nl_socket *socket);
//@TODO: void NL_socket_shutdown_now(nl_socket *socket);
//@TODO: int NL_sendfile(nl_socket *socket, const char *file);
//@TODO: int NL_socket_port(nl_socket *socket);
//@TODO: char *NL_socket_ipv4(nl_socket *socket);
//@TODO: int NL_socket_is_online(nl_socket *socket)
//@TODO: int nl_socket_do_jobs(nl_socket *socket);
//@TODO: int nl_socket_accept(nl_socket *socket);
//@TODO: int nl_socket_read(nl_socket *socket);
//@TODO: int nl_socket_read_udp(nl_socket *socket);
//@TODO: int nl_socket_connected(void *arf);
//@TODO: int nl_socket_write_udp(nl_socket *from, const char *data, size_t
//len, const char *ip, uint16_t port);
//@TODO: int nl_socket_write_file(nl_socket *socket, const char *file,
//@TODO: static void nl_socket_packet_pool_cleaner(nl_pool_t *pool, void *ctx)
//@TODO: static void nl_socket_job_pool_cleaner(nl_pool_t *pool, void *ctx)
//@TODO: void NL_socket_setBufferMaxSize(nl_socket *socket, size_t MB)
//@TODO: int NL_socket_setTimeout(nl_socket *socket, int secs)
//@TODO: void NL_socket_enable_lz4(nl_socket *socket, int rxtx);
//@TODO: static void NL_socket_free_lz4(nl_socket *socket)
//@TODO: NL_SOCKET_IS_LZ4(socket, onwhat) (socket->lz4.onwhat.ctx);
//@TODO: static int nl_socket_read_lz4_stream(nl_socket *socket)

TEST(Socket, Simple)
{
    nl_global *g_net;
    nl_socket *socket;
    int ret;
    int proto;

    proto       = NL_SOCKET_PT_TCP;
    g_net       = NL_init();
    nl_running = g_net->is_running = 0;
    socket = NULL;

    socket = NL_socket_new(proto, 0, g_net);
    EXPECT_TRUE(socket != NULL);
    EXPECT_EQ(socket->net, g_net);
    EXPECT_TRUE(socket->s.fd != 0);
    EXPECT_EQ(socket->s.type, NL_EVENT_SOCKET);
    EXPECT_EQ(socket->states.type, NL_SOCKET_TP_UNKNOWN);
    EXPECT_EQ(socket->states.state, NL_SOCKET_ST_PENDING);
    EXPECT_EQ(socket->states.proto, proto);
    EXPECT_TRUE(socket->ctx == NULL);
    EXPECT_TRUE(socket->parent == NULL);
    EXPECT_TRUE(socket->dns_state == NULL);
    EXPECT_TRUE(socket->callbacks.on_read == NULL);
    EXPECT_TRUE(socket->callbacks.on_disconnect == NULL);
    EXPECT_TRUE(socket->callbacks.on_connect == NULL);
    EXPECT_TRUE(socket->callbacks.on_connected == NULL);
    EXPECT_TRUE(socket->callbacks.on_message == NULL);
    EXPECT_TRUE(socket->callbacks.on_drain == NULL);
    EXPECT_TRUE(socket->callbacks.arg == NULL);
    EXPECT_EQ(socket->remote_port, 0);
    EXPECT_EQ(socket->local_port, 0);

    ret = nl_socket_destroy(socket);
    EXPECT_EQ(ret, 0);

    NL_destroy(g_net);
}


#include <algorithm>
#include <chrono>
#include <string>
#include <thread>
#include <vector>
#ifndef _WIN32
#include <netinet/tcp.h>
#include <sys/un.h>
#endif
#include <nl_events_loop.h>

struct cork_test {
    // What the server got at each read
    std::vector<std::string> reads;
    std::string all;
    size_t expected;
    int mode;
    int nodelay;
};

static int cork_stop(void *arg)
{
    NL_loop_stop();

    return 0;
}

static void cork_server_read(nl_socket *client, const uint8_t *data, size_t len,
                             nl_global *net, void *arg)
{
    struct cork_test *t = (struct cork_test *)arg;

    t->reads.push_back(std::string((const char *)data, len));
    t->all.append((const char *)data, len);

    if (t->all.size() >= t->expected) {
        NL_loop_stop();
    }
}

static void cork_client_connected(nl_socket *s, nl_global *net, void *arg)
{
    struct cork_test *t = (struct cork_test *)arg;
    socklen_t optlen    = sizeof(t->nodelay);

    getsockopt(s->s.fd, IPPROTO_TCP, TCP_NODELAY, &t->nodelay, &optlen);

    if (t->mode == 0) {
        // Three writes, one packet
        NL_socket_cork(s);
        NL_socket_write(s, (void *)"5\r\n", 3, NL_DATA_STATIC);
        NL_socket_write(s, strdup("hello"), 5, NL_DATA_AUTORELEASE);

        // Nothing is sent before the uncork
        EXPECT_EQ(s->cork.used, 8u);

        NL_socket_cork(s);
        NL_socket_write(s, (void *)"\r\n", 2, NL_DATA_COPY);
        NL_socket_uncork(s);

        EXPECT_EQ(s->cork.used, 10u);

        NL_socket_uncork(s);

        EXPECT_EQ(s->cork.used, 0u);
    } else {
        // More than what is gathered : everything arrives, in order
        std::string big(300000, 'x');

        for (size_t i = 0; i < big.size(); i++) {
            big[i] = 'a' + (i % 26);
        }

        NL_socket_cork(s);
        NL_socket_write(s, (void *)"<", 1, NL_DATA_STATIC);
        NL_socket_write(s, (void *)big.data(), 40000, NL_DATA_COPY);
        NL_socket_write(s, (void *)(big.data() + 40000), 40000, NL_DATA_COPY);
        NL_socket_write(s, (void *)(big.data() + 80000), 220000,
                         NL_DATA_COPY);
        NL_socket_write(s, (void *)">", 1, NL_DATA_STATIC);
        NL_socket_uncork(s);
    }
}

static void cork_run(struct cork_test *t, uint16_t port)
{
    nl_global *g_net = NL_init();
    nl_socket *server, *client;

    server = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    server->callbacks.on_read = cork_server_read;
    server->callbacks.arg     = t;

    ASSERT_NE(NL_socket_listen(server, port, "127.0.0.1", 0, 1), -1);

    client = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    client->callbacks.on_connected = cork_client_connected;
    client->callbacks.arg          = t;

    ASSERT_NE(NL_socket_connect(client, port, "127.0.0.1", 0), -1);

    NL_timer_create(g_net, 3000, cork_stop, NULL);

    nl_running = 1;
    NL_loop_run(g_net);

    NL_destroy(g_net);
}

// The parts of a message written while the socket is corked are sent as one packet
TEST(Socket, Cork)
{
    struct cork_test t;

    t.mode     = 0;
    t.expected = 10;
    t.nodelay  = 0;

    cork_run(&t, 47311);

    EXPECT_NE(t.nodelay, 0);
    EXPECT_EQ(t.all, "5\r\nhello\r\n");
    EXPECT_EQ(t.reads.size(), 1u);
}

TEST(Socket, CorkBigData)
{
    struct cork_test t;

    t.mode     = 1;
    t.expected = 300002;
    t.nodelay  = 0;

    cork_run(&t, 47312);

    ASSERT_EQ(t.all.size(), 300002u);
    EXPECT_EQ(t.all[0], '<');
    EXPECT_EQ(t.all[300001], '>');

    bool ordered = true;

    for (size_t i = 0; i < 300000; i++) {
        if (t.all[i + 1] != (char)('a' + (i % 26))) {
            ordered = false;
            break;
        }
    }

    EXPECT_TRUE(ordered);
}

struct run_sockets_test
{
    nl_socket *accepted;
    int connected;
    int other_connected;
    int timer_ran;
    std::string received;
};

static void run_sockets_accept(nl_socket *server,
                               nl_socket *client,
                               nl_global *net,
                               void *arg)
{
    ((struct run_sockets_test *)arg)->accepted = client;
}

static void run_sockets_read(nl_socket *client,
                             const uint8_t *data,
                             size_t len,
                             nl_global *net,
                             void *arg)
{
    ((struct run_sockets_test *)arg)->received.append((const char *)data, len);
}

static void run_sockets_connected(nl_socket *s, nl_global *net, void *arg)
{
    ((struct run_sockets_test *)arg)->connected = 1;
    NL_socket_write(s, (void *)"ping", 4, NL_DATA_STATIC);
}

static void run_sockets_other_connected(nl_socket *s,
                                        nl_global *net,
                                        void *arg)
{
    ((struct run_sockets_test *)arg)->other_connected = 1;
}

static int run_sockets_timer(void *arg)
{
    ((struct run_sockets_test *)arg)->timer_ran = 1;

    return 0;
}

// Only the sockets given are handled : neither the timers nor the other sockets
TEST(Socket, RunSockets)
{
    struct run_sockets_test t;
    nl_global *g_net = NL_init();
    nl_socket *server, *client, *other, *otherclient;

    t.accepted        = NULL;
    t.connected       = 0;
    t.other_connected = 0;
    t.timer_ran       = 0;

    server                       = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    server->callbacks.on_connect = run_sockets_accept;
    server->callbacks.on_read    = run_sockets_read;
    server->callbacks.arg        = &t;
    ASSERT_NE(NL_socket_listen(server, 47321, "127.0.0.1", 0, 1), -1);

    other = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    ASSERT_NE(NL_socket_listen(other, 47322, "127.0.0.1", 0, 1), -1);

    client = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    client->callbacks.on_connected = run_sockets_connected;
    client->callbacks.arg          = &t;
    ASSERT_NE(NL_socket_connect(client, 47321, "127.0.0.1", 0), -1);

    otherclient = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    otherclient->callbacks.on_connected = run_sockets_other_connected;
    otherclient->callbacks.arg          = &t;
    ASSERT_NE(NL_socket_connect(otherclient, 47322, "127.0.0.1", 0), -1);

    NL_timer_create(g_net, 1, run_sockets_timer, &t);

    for (int i = 0; i < 100 && t.received.size() < 4; i++) {
        nl_socket *sockets[3] = { server, client, t.accepted };

        EXPECT_GE(NL_loop_run_sockets(g_net, sockets, t.accepted ? 3 : 2, 50),
                  0);
    }

    EXPECT_EQ(t.connected, 1);
    EXPECT_TRUE(t.accepted != NULL);
    EXPECT_EQ(t.received, "ping");

    // The rest waited
    EXPECT_EQ(t.timer_ran, 0);
    EXPECT_EQ(t.other_connected, 0);

    // Nothing to do : the time runs out
    {
        nl_socket *sockets[2] = { server, client };
        auto start             = std::chrono::steady_clock::now();

        EXPECT_EQ(NL_loop_run_sockets(g_net, sockets, 2, 60), 0);
        EXPECT_GE(std::chrono::duration_cast<std::chrono::milliseconds>(
                      std::chrono::steady_clock::now() - start)
                      .count(),
                  40);
    }

    // No socket : nothing to wait for
    EXPECT_EQ(NL_loop_run_sockets(g_net, NULL, 0, 1000), 0);

    // The loop then handles what waited
    NL_timer_create(g_net, 300, cork_stop, NULL);
    nl_running = 1;
    NL_loop_run(g_net);

    EXPECT_EQ(t.timer_ran, 1);
    EXPECT_EQ(t.other_connected, 1);

    NL_destroy(g_net);
}

struct bulk_test
{
    std::string sent;
    size_t received;
    bool ordered;
    int reads;
    size_t biggest_read;
    size_t biggest_buffer;
    nl_socket *accepted;
};

static void bulk_server_read(nl_socket *client,
                             const uint8_t *data,
                             size_t len,
                             nl_global *net,
                             void *arg)
{
    struct bulk_test *t = (struct bulk_test *)arg;

    t->accepted = client;
    t->reads++;
    t->biggest_read   = std::max(t->biggest_read, len);
    t->biggest_buffer = std::max(t->biggest_buffer, client->data_in.size);

    if (t->ordered
        && memcmp(data, t->sent.data() + t->received, len) != 0) {
        t->ordered = false;
    }
    t->received += len;

    if (t->received >= t->sent.size()) {
        NL_loop_stop();
    }
}

static void bulk_client_connected(nl_socket *s, nl_global *net, void *arg)
{
    struct bulk_test *t = (struct bulk_test *)arg;

    NL_socket_write(s, (void *)t->sent.data(), t->sent.size(), NL_DATA_COPY);
}

/*
    16 MB through a socket : what is read is given as it comes, in parts of
    a bounded size, and the buffer of the socket doesn't keep its size
*/
TEST(Socket, BulkRead)
{
    struct bulk_test t;
    nl_global *g_net = NL_init();
    nl_socket *server, *client;

    t.sent.resize(16 * 1024 * 1024);
    for (size_t i = 0; i < t.sent.size(); i++) {
        t.sent[i] = (char)(i * 7 + (i >> 13));
    }
    t.received       = 0;
    t.ordered        = true;
    t.reads          = 0;
    t.biggest_read   = 0;
    t.biggest_buffer = 0;
    t.accepted       = NULL;

    server = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    server->callbacks.on_read = bulk_server_read;
    server->callbacks.arg     = &t;
    ASSERT_NE(NL_socket_listen(server, 47331, "127.0.0.1", 0, 1), -1);

    client = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    client->callbacks.on_connected = bulk_client_connected;
    client->callbacks.arg          = &t;
    ASSERT_NE(NL_socket_connect(client, 47331, "127.0.0.1", 0), -1);

    NL_timer_create(g_net, 10000, cork_stop, NULL);

    auto start = std::chrono::steady_clock::now();
    nl_running = 1;
    NL_loop_run(g_net);
    auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                  std::chrono::steady_clock::now() - start)
                  .count();

    printf("[ BulkRead ] %d reads, biggest %zu, buffer up to %zu, %zu after, "
           "%lld ms\n",
           t.reads, t.biggest_read, t.biggest_buffer,
           t.accepted ? t.accepted->data_in.size : 0, (long long)ms);

    EXPECT_EQ(t.received, t.sent.size());
    EXPECT_TRUE(t.ordered);
    EXPECT_LE(t.biggest_read, (size_t)NL_SOCKET_READ_MAX + 65536);
    ASSERT_TRUE(t.accepted != NULL);
    EXPECT_LE(t.accepted->data_in.size, (size_t)NL_SOCKET_READ_KEEP);

    NL_destroy(g_net);
}

/* The loop's tests don't have the POSIX functions of src/Port on Windows */
#ifdef _WIN32
#define test_setenv(name, value) _putenv_s(name, value)
#define test_unsetenv(name) _putenv_s(name, "")
#else
#define test_setenv(name, value) setenv(name, value, 1)
#define test_unsetenv(name) unsetenv(name)
#endif

struct next_test
{
    int connected;
    int disconnected;
};

/*
    An address of this machine where nothing listens, so that refuses at
    once. Any of 127.0.0.0/8 but 127.0.0.1 where the loopback has them all
    (Linux, Windows). The loopback of macOS only has 127.0.0.1 : what is sent
    to another one gets no answer, and the connection waits instead of being
    refused. The address of another interface there, none on a machine that
    has no network.
*/
static std::string refusing_address()
{
#ifdef __APPLE__
    struct ifaddrs *list = NULL;
    std::string found;

    if (getifaddrs(&list) != 0) {
        return found;
    }

    for (struct ifaddrs *cur = list; cur != NULL; cur = cur->ifa_next) {
        char text[INET_ADDRSTRLEN];

        if (cur->ifa_addr == NULL || cur->ifa_addr->sa_family != AF_INET
            || !(cur->ifa_flags & IFF_UP) || (cur->ifa_flags & IFF_LOOPBACK)) {
            continue;
        }

        if (inet_ntop(AF_INET, &((struct sockaddr_in *)cur->ifa_addr)->sin_addr,
                      text, sizeof(text))
            != NULL) {
            found = text;
            break;
        }
    }

    freeifaddrs(list);

    return found;
#else
    return "127.0.0.2";
#endif
}

static void next_connected(nl_socket *s, nl_global *net, void *arg)
{
    ((struct next_test *)arg)->connected++;
    NL_loop_stop();
}

static void next_disconnected(nl_socket *s, nl_global *net, void *arg)
{
    ((struct next_test *)arg)->disconnected++;
    NL_loop_stop();
}

/*
    A name with two addresses, of which the first refuses : the second one
    is tried. The name is given by a hosts file of the test (CARES_HOSTS).
*/
TEST(Socket, NextAddress)
{
    struct next_test t = { 0, 0 };
    const char *tmp    = getenv("TEMP") ? getenv("TEMP") : "/tmp";
    std::string hosts  = std::string(tmp) + "/nl-unittest-hosts";
    std::string refuses = refusing_address();

    if (refuses.empty()) {
        GTEST_SKIP() << "No address of this machine but 127.0.0.1";
    }

    FILE *fp = fopen(hosts.c_str(), "w");

    ASSERT_TRUE(fp != NULL);
    fprintf(fp, "%s next.nl.test\n127.0.0.1 next.nl.test\n", refuses.c_str());
    fclose(fp);

    test_setenv("CARES_HOSTS", hosts.c_str());

    nl_global *g_net = NL_init();
    nl_socket *server, *client;

    /* Only on 127.0.0.1 : the other address refuses */
    server = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    ASSERT_NE(NL_socket_listen(server, 47332, "127.0.0.1", 0, 1), -1);

    client = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    client->callbacks.on_connected  = next_connected;
    client->callbacks.on_disconnect = next_disconnected;
    client->callbacks.arg           = &t;
    ASSERT_NE(NL_socket_connect(client, 47332, "next.nl.test", 0), -1);

    NL_timer_create(g_net, 10000, cork_stop, NULL);

    auto start = std::chrono::steady_clock::now();
    nl_running = 1;
    NL_loop_run(g_net);
    auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                  std::chrono::steady_clock::now() - start)
                  .count();

    printf("[ NextAddress ] connected %d, disconnected %d, %lld ms\n",
           t.connected, t.disconnected, (long long)ms);

    EXPECT_EQ(t.connected, 1);
    EXPECT_EQ(t.disconnected, 0);

    test_unsetenv("CARES_HOSTS");
    remove(hosts.c_str());

    NL_destroy(g_net);
}

struct listen_test
{
    int accepted;
    int disconnected;
};

static void listen_accepted(nl_socket *server,
                            nl_socket *client,
                            nl_global *net,
                            void *arg)
{
    ((struct listen_test *)arg)->accepted++;
    NL_loop_stop();
}

static void listen_disconnected(nl_socket *s, nl_global *net, void *arg)
{
    ((struct listen_test *)arg)->disconnected++;
    NL_loop_stop();
}

/*
    A listen that fails (its port is taken) closes the descriptor of the
    socket, which is still to destroy by who made it. Destroying it must not
    close that number again : the system gave it to the next descriptor the
    process opened, here the socket of a server that then never hears of its
    clients.
*/
TEST(Socket, ListenThatFailsClosesItsDescriptorOnce)
{
    struct listen_test t = { 0, 0 };
    nl_global *g_net     = NL_init();

    nl_socket *first = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    ASSERT_NE(NL_socket_listen(first, 47341, "127.0.0.1", 0, 0), -1);

    nl_socket *failed = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    ASSERT_EQ(NL_socket_listen(failed, 47341, "127.0.0.1", 0, 0), -1);

    nl_socket *server            = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    server->callbacks.on_connect = listen_accepted;
    server->callbacks.arg        = &t;
    ASSERT_NE(NL_socket_listen(server, 47342, "127.0.0.1", 0, 0), -1);

    NL_socket_shutdown_now(failed);

    nl_socket *client               = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    client->callbacks.on_disconnect = listen_disconnected;
    client->callbacks.arg           = &t;
    ASSERT_NE(NL_socket_connect(client, 47342, "127.0.0.1", 0), -1);

    NL_timer_create(g_net, 5000, cork_stop, NULL);

    nl_running = 1;
    NL_loop_run(g_net);

    printf("[ ListenThatFails ] accepted %d, disconnected %d\n", t.accepted,
           t.disconnected);

    EXPECT_EQ(t.accepted, 1);
    EXPECT_EQ(t.disconnected, 0);

    NL_destroy(g_net);
}

/* A server that isn't of the loop, whose sockets block */
static int broken_listen(uint16_t port)
{
    struct sockaddr_in addr;
    int reuse = 1;

    memset(&addr, 0, sizeof(addr));
    addr.sin_family      = AF_INET;
    addr.sin_port        = htons(port);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);

    int fd = (int)socket(AF_INET, SOCK_STREAM, 0);

    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, (const char *)&reuse,
               sizeof(reuse));

    if (bind(fd, (struct sockaddr *)&addr, sizeof(addr)) != 0
        || listen(fd, 1) != 0) {
        sclose(fd);
        return -1;
    }

    return fd;
}

struct broken_test
{
    int broken;
    std::string got;
};

static void broken_read(nl_socket *s, const uint8_t *data, size_t len,
                        nl_global *net, void *arg)
{
    ((struct broken_test *)arg)->got.append((const char *)data, len);
}

static void broken_closed(nl_socket *s, nl_global *net, void *arg)
{
    ((struct broken_test *)arg)->broken = NL_socket_is_broken(s);
    NL_loop_stop();
}

// A connection that was lost isn't an end the peer chose
TEST(Socket, Broken)
{
    for (int reset = 0; reset < 2; reset++) {
        struct broken_test t = { -1, "" };
        nl_global *g_net     = NL_init();
        int server           = broken_listen(27362);

        ASSERT_NE(server, -1);

        nl_socket *client = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
        client->callbacks.on_read       = broken_read;
        client->callbacks.on_disconnect = broken_closed;
        client->callbacks.arg           = &t;
        ASSERT_NE(NL_socket_connect(client, 27362, "127.0.0.1", 0), -1);

        int accepted = (int)accept(server, NULL, NULL);

        send(accepted, "abc", 3, 0);

        if (reset) {
            /* Closed with a reset */
            struct linger linger = { 1, 0 };

            setsockopt(accepted, SOL_SOCKET, SO_LINGER, (const char *)&linger,
                       sizeof(linger));
        }

        std::thread closer([&] {
            std::this_thread::sleep_for(std::chrono::milliseconds(50));
            sclose(accepted);
        });

        NL_timer_create(g_net, 2000, cork_stop, NULL);
        nl_running = 1;
        NL_loop_run(g_net);
        closer.join();

        EXPECT_EQ(t.broken, reset);
        EXPECT_EQ(t.got, "abc");
        sclose(server);
        NL_destroy(g_net);
    }
}

static void connect_closed(nl_socket *s, nl_global *net, void *arg)
{
    ++*(int *)arg;
}

// The local port is taken : the socket was left as it was, and nothing was ever told
TEST(Socket, LocalPortTaken)
{
    nl_global *g_net = NL_init();
    int closed       = 0;

    // On every address, as the client takes it : Windows shares a port that is taken on one of them
    nl_socket *taken = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    ASSERT_NE(NL_socket_listen(taken, 27366, "0.0.0.0", 0, 0), -1);

    int server = broken_listen(27367);
    ASSERT_NE(server, -1);

    nl_socket *client               = NL_socket_new(NL_SOCKET_PT_TCP, 0, g_net);
    client->callbacks.on_disconnect = connect_closed;
    client->callbacks.arg           = &closed;

    EXPECT_EQ(NL_socket_connect(client, 27367, "127.0.0.1", 27366), -1);
    EXPECT_EQ(client->states.state, NL_SOCKET_ST_OFFLINE);
    EXPECT_EQ(closed, 1);

    sclose(server);
    NL_destroy(g_net);
}

/*
    The whole path is given to the system (it had 14 bytes of it), and one that
    is too long is refused rather than cut
*/
TEST(Socket, UnixPath)
{
    nl_global *g_net = NL_init();
    int closed       = 0;
    struct sockaddr_un addr;
    const std::string path = "nidium-unittests-unix.socket";

    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    memcpy(addr.sun_path, path.c_str(), path.size());

    remove(path.c_str());
    int server = (int)socket(AF_UNIX, SOCK_STREAM, 0);
    ASSERT_NE(server, -1);
    ASSERT_EQ(bind(server, (struct sockaddr *)&addr, sizeof(addr)), 0);
    ASSERT_EQ(listen(server, 1), 0);

    nl_socket *client = NL_socket_new(NL_SOCKET_PT_UNIX, 0, g_net);
    ASSERT_TRUE(client != NULL);
    EXPECT_EQ(NL_socket_connect(client, 1, path.c_str(), 0), 0);

    nl_socket *refused               = NL_socket_new(NL_SOCKET_PT_UNIX, 0, g_net);
    refused->callbacks.on_disconnect = connect_closed;
    refused->callbacks.arg           = &closed;
    EXPECT_EQ(NL_socket_connect(refused, 1, std::string(sizeof(addr.sun_path), 'a').c_str(), 0), -1);
    EXPECT_EQ(closed, 1);

    sclose(server);
    remove(path.c_str());
    NL_destroy(g_net);
}
