/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>

#ifndef _NL_COMMON_H_
#define _NL_COMMON_H_

#ifndef USE_SPECIFIC_HANDLER
#ifdef __linux__
#define USE_EPOLL_HANDLER
#elif defined(__APPLE__)
#define USE_KQUEUE_HANDLER
#elif defined(_WIN32)
#define USE_WEPOLL_HANDLER
#else
#error "No suitable IO handler found"
#endif
#endif

#ifdef _WIN32
#include "port/windows.h"
#else
#include "port/POSIX.h"
#endif

#define NL_WAKEUP_CALLBACKS_MAX 8

#ifndef NL_TIMER_RESOLUTION
#define NL_TIMER_RESOLUTION 8 /* ms */
#endif

#define nl_min(val1, val2) ((val1 > val2) ? (val2) : (val1))
#define nl_max(val1, val2) ((val1 < val2) ? (val2) : (val1))

#define CONST_STR_LEN(x) x, x ? sizeof(x) - 1 : 0
#define CONST_STR_LEN2(x) x ? sizeof(x) - 1 : 0, x

#define _NL_ABS_MASK(val) (val >> (sizeof(int) * 8 - 1))
#define NL_ABS(val) (val + _NL_ABS_MASK(val)) ^ _NL_ABS_MASK(val)

typedef struct _nl_global nl_global;

#include "nl_events.h"
#include "nl_timers_next.h"

#include "nl_ssl.h"

#include "nl_hash.h"
#include "nl_log.h"

struct _nl_global {
    void *ctx; /* public */
    nl_ssl_t *ssl_global_ctx;
    unsigned int seed;
    struct _fdevent events;
    struct {
        struct ares_channeldata *channel;
        struct {
            struct _ares_sockets *list;
            size_t size;
            size_t used;
        } sockets;
        /* Runs while queries are pending, to handle their timeouts */
        void *timer;
        /*
            What tells that the name servers may not be the ones that were
            read anymore : the file that names them, as it was then, and on
            Windows and iOS, which have no such file, when they were last read (ms)
        */
        struct {
            int64_t inode;
            int64_t size;
            int64_t seconds;
            int64_t nanoseconds;
            int64_t checked;
        } config;
    } dns;

    nl_timers timersng;
    int is_running;

    uint32_t failed_write_count;
    uint64_t total_memory_buffered;

    int (*kill_handler)(int code, struct _nl_global *net);

    /* See NL_loop_wakeup() */
    struct {
        struct {
            void (*callback)(struct _nl_global *net, void *arg);
            void *arg;
        } callbacks[NL_WAKEUP_CALLBACKS_MAX];
        int pending; /* atomic */
    } wakeup;

    /*
        Called around what a turn of the loop runs (the events of the sockets,
        the wake up callbacks, the timers) : after its wait, and before the
        next one. For what must be set up and cleaned once for all the
        callbacks of a turn.
    */
    struct {
        void (*begin)(struct _nl_global *net, void *arg);
        void (*end)(struct _nl_global *net, void *arg);
        void *arg;
    } turn;

    int urandom_fd;

    /*
        The masking keys of the WebSocket clients, read from the system 64
        at a time : not a system call for each frame.
    */
    struct {
        uint32_t keys[64];
        unsigned int left;
    } ws_keys;

    nl_logger_t logger;
};

#endif

