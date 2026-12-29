/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include "nl_netlib.h"
#include "nl_common.h"
#include "nl_dns.h"
#include "nl_ssl.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <signal.h>
#include <time.h>
#include <sys/types.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <ares.h>

#ifndef _WIN32
#include <unistd.h>
#endif

int nl_running = 1;

/* The instance of the current thread */
static _Thread_local nl_global *g_NLThreadContext = NULL;

nl_global *NL_init()
{
    nl_global *net;
    struct _fdevent *fdev;

#ifdef _WIN32
    nl_winsock_init();
#else
    signal(SIGPIPE, SIG_IGN);
#endif

    if ((net = malloc(sizeof(*net))) == NULL) return NULL;
    fdev          = &net->events;
    fdev->handler = EVENT_UNKNOWN;
#ifdef USE_EPOLL_HANDLER
    fdev->handler = EVENT_EPOLL;
#endif
#ifdef USE_KQUEUE_HANDLER
    fdev->handler = EVENT_KQUEUE;
#endif
#ifdef USE_WEPOLL_HANDLER
    fdev->handler = EVENT_WEPOLL;
#endif

    net->is_running = 1;

    net->timersng.run_in_low_resolution = 0;
    net->timersng.heap                  = NULL;
    net->timersng.heap_len              = 0;
    net->timersng.heap_size             = 0;
    net->timersng.pending               = NULL;
    net->timersng.processing            = 0;
    net->timersng.head_async            = NULL;
    net->timersng.tail_async            = NULL;
    net->timersng.last_async            = 0;
    net->timersng.last_identifier       = 0;
    net->timersng.index                 = NULL;
    net->timersng.index_len             = 0;
    net->timersng.index_size            = 0;

    net->ctx          = NULL;
    net->kill_handler = NULL;

    memset(&net->wakeup, 0, sizeof(net->wakeup));
    memset(&net->turn, 0, sizeof(net->turn));

    nl_dns_init(net);

    nl_ssl_library_init();
    if ((net->ssl_global_ctx = nl_ssl_init_global_client_ctx()) == NULL) {
        printf("[Error] SSL: failed to init global CTX\n");
    }

    events_init(net);

    net->failed_write_count    = 0;
    net->total_memory_buffered = 0;
    net->ws_keys.left          = 0;

#ifdef _WIN32
    /* nl_random_bytes() */
    net->urandom_fd = -1;
#else
    net->urandom_fd = open("/dev/urandom", O_RDONLY);

    if (net->urandom_fd == -1) {
        printf("Can not open /dev/urandom\n");
        return NULL;
    }
#endif
    memset(&net->logger, 0, sizeof(net->logger));

    /* Store net in a Thread local storage */
    if (g_NLThreadContext != NULL) {
        printf("[Error] An instance of the loop already exists in the current thread\n");
        return NULL;
    }

    g_NLThreadContext = net;

    return net;
}

nl_global *NL_get()
{
    return g_NLThreadContext;
}

void NL_destroy(nl_global *net)
{
    //  destroying dns
    struct _ares_sockets *as;
    size_t i;

    ares_cancel(net->dns.channel);
    as = net->dns.sockets.list;

    for (i = 0; i < net->dns.sockets.size; i++) {
        events_del(as->s.fd, net);
        as++;
    }

    free(net->dns.sockets.list);
    net->dns.sockets.size = 0;
    net->dns.sockets.used = 0;
    ares_destroy(net->dns.channel);
    ares_library_cleanup();

    //  destroying events
    events_destroy(&net->events);
    // destroying timers
    NL_timers_destroy_all(net);

    if (net->ssl_global_ctx) {
        nl_ssl_shutdown(net->ssl_global_ctx);
        nl_ssl_destroy(net->ssl_global_ctx);
    }
    nl_ssl_library_destroy();

#ifndef _WIN32
    close(net->urandom_fd);
#endif
    if (net->logger.cleanup) {
        net->logger.cleanup(net->logger.ctx, net->logger.cb_args);
    }
    //  destroying rest
    free(net);

    g_NLThreadContext = NULL;
}

