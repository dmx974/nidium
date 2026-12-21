/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include "ares.h"
#ifndef _WIN32
#include <netdb.h>
#include <unistd.h>
#include <arpa/inet.h>
#endif

#include <stdlib.h>
#include <string.h>
#include "nl_common.h"
#include "nl_dns.h"
#include "nl_events.h"

#include <stdio.h>

#include <fcntl.h>
#ifndef _WIN32
#include <sys/stat.h>
#include <time.h>
#endif
#ifdef __APPLE__
#include <TargetConditionals.h>
#endif

/*
    Systems without a file that names the name servers : Windows, and iOS (c-ares asks
    the configuration of the system there, as on macOS, which also keeps a file)
*/
#if defined(_WIN32) || (defined(__APPLE__) && TARGET_OS_IPHONE)
#define NL_DNS_NO_CONFIG_FILE 1
#endif

/*
    c-ares closes its sockets itself, and tells us about it with
    ares_socket_cb(read = 0, write = 0)
*/
static void ares_io(int fd, int ev, void *data, nl_global *net)
{
    ares_fd_events_t event;

    event.fd     = fd;
    event.events = (ev & EVENT_READ ? ARES_FD_EVENT_READ : 0)
                   | (ev & EVENT_WRITE ? ARES_FD_EVENT_WRITE : 0);

    ares_process_fds(net->dns.channel, &event, 1, ARES_PROCESS_FLAG_NONE);
}

static void ares_socket_cb(void *data, ares_socket_t s, int read, int write)
{
    nl_global *net = data;
    struct _ares_sockets *slot = NULL;
    size_t i;

    int listenfor = (read ? EVENT_READ : 0) | (write ? EVENT_WRITE : 0);

    for (i = 0; i < net->dns.sockets.size; i++) {
        struct _ares_sockets *cur = &net->dns.sockets.list[i];

        if (cur->s.fd == s) {
            /* Modify or delete the object (+ return) */
            if (!listenfor) {
                events_del(s, net);
                cur->s.fd = 0;
                net->dns.sockets.used--;
            } else {
                events_mod((nl_event_descriptor *)cur, listenfor | EVENT_LEVEL,
                           net);
            }
            return;
        } else if (slot == NULL && cur->s.fd == 0) {
            slot = cur;
        }
    }

    if (!listenfor) {
        return;
    }

    if (slot == NULL) {
        /*
            The slots can't move : the event loop keeps their address.
            c-ares uses one or two sockets per name server.
        */
        NL_ERROR("loop", "[DNS] Too many sockets (%d)\n",
                  (int)net->dns.sockets.size);
        return;
    }

    slot->s.fd   = s;
    slot->s.type = NL_EVENT_DELEGATE;
    slot->on_io  = ares_io;
    slot->data   = NULL;
    net->dns.sockets.used++;

    events_add((nl_event_descriptor *)slot, listenfor | EVENT_LEVEL, net);
}

/*
    Timeouts and retries : c-ares has to be called even when nothing happens
    on its sockets. This timer runs as long as there are pending queries.
*/
static int ares_timer_cleared(void *arg)
{
    nl_global *net = arg;

    net->dns.timer = NULL;

    return 0;
}

static int ares_timer(void *arg)
{
    nl_global *net = arg;
    struct timeval tv, *ptv;

    ares_process_fds(net->dns.channel, NULL, 0, ARES_PROCESS_FLAG_NONE);

    if (ares_queue_active_queries(net->dns.channel) == 0) {
        /* Returning 0 destroys the timer, see ares_timer_cleared() */
        return 0;
    }

    ptv = ares_timeout(net->dns.channel, NULL, &tv);
    if (ptv == NULL) {
        return 250;
    }

    return nl_max(10, nl_min(1000, (int)(ptv->tv_sec * 1000
                                           + ptv->tv_usec / 1000 + 1)));
}

static void ares_timer_start(nl_global *net)
{
    nl_timer_t *timer;

    if (net->dns.timer != NULL
        || ares_queue_active_queries(net->dns.channel) == 0) {
        return;
    }

    if ((timer = NL_timer_create(net, 50, ares_timer, net)) == NULL) {
        return;
    }

    NL_timer_setclearfunc(timer, ares_timer_cleared);
    net->dns.timer = timer;
}

/*
    c-ares reads the name servers of the system when the channel is created.
    It only follows them with its own event thread, which our event loop
    replaces : a process started before the network was up, or still running
    when the network changes, kept servers that don't answer. They are read
    again, before a name is looked up, when they may have changed.

    Where a file names them, that is when the file isn't what it was (its
    inode, its size, its time). Windows has no such file, the servers are the
    ones of its network adapters, and neither has iOS, where a phone goes from
    a network to another all day : they are read again NL_DNS_RECHECK_MS after
    the time before, at the next lookup.
*/
#ifdef NL_DNS_NO_CONFIG_FILE
#define NL_DNS_RECHECK_MS 5000

static int ares_config_changed(nl_global *net)
{
#ifdef _WIN32
    int64_t now = (int64_t)GetTickCount64();
#else
    struct timespec ts;
    int64_t now;

    clock_gettime(CLOCK_MONOTONIC, &ts);
    /* Never 0, which is "not read yet" */
    now = (int64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000 + 1;
#endif

    if (net->dns.config.checked != 0
        && now - net->dns.config.checked < NL_DNS_RECHECK_MS) {
        return 0;
    }

    net->dns.config.checked = now;

    return 1;
}
#else
#define NL_DNS_CONFIG "/etc/resolv.conf"

static int ares_config_changed(nl_global *net)
{
    struct stat st;
    int64_t inode = 0, size = 0, seconds = 0, nanoseconds = 0;

    /* A file that isn't there is a state like another */
    if (stat(NL_DNS_CONFIG, &st) == 0) {
        inode   = (int64_t)st.st_ino;
        size    = (int64_t)st.st_size;
        seconds = (int64_t)st.st_mtime;
#ifdef __APPLE__
        nanoseconds = (int64_t)st.st_mtimespec.tv_nsec;
#else
        nanoseconds = (int64_t)st.st_mtim.tv_nsec;
#endif
    }

    if (net->dns.config.inode == inode && net->dns.config.size == size
        && net->dns.config.seconds == seconds
        && net->dns.config.nanoseconds == nanoseconds) {
        return 0;
    }

    net->dns.config.inode       = inode;
    net->dns.config.size        = size;
    net->dns.config.seconds     = seconds;
    net->dns.config.nanoseconds = nanoseconds;

    return 1;
}
#endif

/*
    ares_reinit() reads the configuration on a thread of its own, and would
    tell us about the sockets from there. Another channel reads it here, and
    its servers are given to ours when they aren't the ones it has : c-ares
    sends the pending queries of the servers that are gone to the new ones.
*/
void nl_dns_refresh(nl_global *net)
{
    ares_channel_t *fresh;
    char *servers, *current;

    if (ares_init_options(&fresh, NULL, 0) != ARES_SUCCESS) {
        return;
    }

    servers = ares_get_servers_csv(fresh);
    current = ares_get_servers_csv(net->dns.channel);

    if (servers != NULL && (current == NULL || strcmp(servers, current) != 0)) {
        ares_set_servers_ports_csv(net->dns.channel, servers);
    }

    if (servers != NULL) {
        ares_free_string(servers);
    }
    if (current != NULL) {
        ares_free_string(current);
    }

    ares_destroy(fresh);
}

int nl_dns_init(nl_global *net)
{
    struct ares_options opt;
    int ret;

    if (ares_library_init(ARES_LIB_INIT_ALL) != 0) {
        return -1;
    }

    memset(&opt, 0, sizeof(opt));

    net->dns.sockets.list = calloc(32, sizeof(struct _ares_sockets));
    net->dns.sockets.size = 32;
    net->dns.sockets.used = 0;
    net->dns.timer        = NULL;

    opt.sock_state_cb      = ares_socket_cb;
    opt.sock_state_cb_data = net;

    /* At the moment we only use one dns channel */
    if ((ret = ares_init_options(&net->dns.channel, &opt,
                                 ARES_OPT_SOCK_STATE_CB))
        != ARES_SUCCESS) {

        return -1;
    }

    /* The servers were just read : what they are compared with starts here */
    memset(&net->dns.config, 0, sizeof(net->dns.config));
    ares_config_changed(net);

    return 0;
}

static int params_free(void *arg)
{
    free(arg);
    return 0;
}

static void ares_getaddrinfo_cb(void *arg, int status, int timeouts,
                                struct ares_addrinfo *res)
{
    struct _nl_dns_cb_argv *params = arg;
    struct ares_addrinfo_node *node;
    char ret[46];
    nl_global *net = params->net;

    params->done = 1;

    if (params->invalidate) {
        if (res) {
            ares_freeaddrinfo(res);
        }
        free(params);
        return;
    }

    /* only return the first address */
    for (node = (status == ARES_SUCCESS && res ? res->nodes : NULL);
         node != NULL && node->ai_family != AF_INET; node = node->ai_next) {
    }

    if (node != NULL && params->more_count != NULL) {
        /* The others, for when the first one doesn't answer */
        struct ares_addrinfo_node *other;
        int count = 0;

        for (other = node->ai_next; other != NULL && count < params->more_max;
             other = other->ai_next) {
            if (other->ai_family == AF_INET) {
                params->more[count++]
                    = ((struct sockaddr_in *)other->ai_addr)->sin_addr;
            }
        }

        *params->more_count = count;
    }

    if (node != NULL
        && inet_ntop(AF_INET, &((struct sockaddr_in *)node->ai_addr)->sin_addr,
                     ret, sizeof(ret))
               != NULL) {
        params->callback(ret, params->arg, ARES_SUCCESS);
    } else {
        params->callback(NULL, params->arg,
                         status == ARES_SUCCESS ? ARES_ENOTFOUND : status);
    }

    if (res) {
        ares_freeaddrinfo(res);
    }

    timer_dispatch_async(params_free, params);
}

nl_dns_state *nl_gethostbyname(const char *host,
                                 nl_gethostbyname_callback callback, void *arg,
                                 nl_global *net)
{
    return nl_gethostbyname_all(host, callback, arg, net, NULL, NULL, 0);
}

nl_dns_state *nl_gethostbyname_all(const char *host,
                                     nl_gethostbyname_callback callback,
                                     void *arg, nl_global *net,
                                     struct in_addr *more, uint8_t *count,
                                     int max)
{
    struct in_addr addr4;

    if (count != NULL) {
        *count = 0;
    }

    if (inet_pton(AF_INET, host, &addr4) == 1) {
        callback(host, arg, ARES_SUCCESS);

        return NULL;
    } else {
        struct _nl_dns_cb_argv *cb = malloc(sizeof(*cb));
        struct ares_addrinfo_hints hints;

        /*
            The sockets only handle IPv4. CARES_HOSTS names another hosts
            file (the tests give a name several addresses with it) : only
            when it's set, c-ares fails without it.
        */
        memset(&hints, 0, sizeof(hints));
        hints.ai_family   = AF_INET;
        hints.ai_socktype = SOCK_STREAM;
        hints.ai_flags    = ARES_AI_NOSORT;

        if (getenv("CARES_HOSTS") != NULL) {
            hints.ai_flags |= ARES_AI_ENVHOSTS;
        }

        cb->net        = net;
        cb->callback   = callback;
        cb->origin     = host;
        cb->arg        = arg;
        cb->invalidate = 0;
        cb->done       = 0;
        cb->more       = more;
        cb->more_count = count;
        cb->more_max   = max;

        if (ares_config_changed(net)) {
            nl_dns_refresh(net);
        }

        ares_getaddrinfo(net->dns.channel, host, NULL, &hints,
                         ares_getaddrinfo_cb, cb);

        ares_timer_start(net);

        if (cb->done) {
            return NULL;
        }

        return cb;
    }
}

void nl_dns_invalidate(nl_dns_state *state)
{
    if (state != NULL) {
        state->invalidate = 1;
    }
}

