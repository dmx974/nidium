/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_TIMERS_NEXT_H
#define __NL_TIMERS_NEXT_H

#include <stdint.h>
#include <stddef.h>

typedef struct _nl_global nl_global;
typedef int (*NL_timer_callback_t)(void *arg);
typedef struct _nl_timer_t nl_timer_t;
typedef struct _nl_timer_async_t nl_timer_async_t;

enum { NL_TIMER_IS_PROTECTED = 1 << 0, NL_TIMER_IS_CLEARED = 1 << 1 };


typedef struct _nl_timers {
    /* Binary heap, the next timer to execute first */
    nl_timer_t **heap;
    size_t heap_len;
    size_t heap_size;
    /* Timers that are out of the heap until the end of nl_timers_process() */
    nl_timer_t *pending;
    /* nl_timers_process() is executing the timers */
    int processing;

    /* In the order of the calls : head_async is the next one to run */
    nl_timer_async_t *head_async;
    nl_timer_async_t *tail_async;
    uint64_t last_async;

    /*
        Every timer that isn't freed, by its identifier (open addressing,
        linear probing) : NL_timer_getbyid() and NL_timer_clearbyid() don't go
        through the heap. |index_size| is 0 or a power of two.
    */
    nl_timer_t **index;
    size_t index_len;
    size_t index_size;

    uint64_t last_identifier;
    int run_in_low_resolution;
} nl_timers;

#ifdef __cplusplus
extern "C" {
#endif


nl_timer_t *NL_timer_create(nl_global *nl_ctx, int ms,
                              NL_timer_callback_t cb, void *arg);
nl_timer_t *NL_timer_getbyid(nl_global *nl_ctx, uint64_t identifier);

uint64_t NL_timer_getid(nl_timer_t *timer);

void NL_timer_destroy(nl_global *nl_ctx, nl_timer_t *timer);
void NL_timers_destroy_unprotected(nl_global *nl_ctx);
void NL_timers_destroy_all(nl_global *nl_ctx);
void NL_timer_clearbyid(nl_global *nl_ctx, uint64_t identifier, int force);
void NL_timer_setlowresolution(nl_global *nl_ctx, int low);
void NL_timer_unprotect(nl_timer_t *timer);
void NL_timer_setclearfunc(nl_timer_t *timer, NL_timer_callback_t cb);

void *NL_timer_getarg(nl_timer_t *timer);

/*
    Runs |cb| once, before the timers of the next turn of the loop, which
    doesn't wait. In the order of the calls ; one asked by another runs after
    the ones that wait already.
*/
nl_timer_async_t *NL_async(nl_global *nl_ctx, NL_timer_callback_t cb,
                             void *arg);
void NL_async_setclearfunc(nl_timer_async_t *async, NL_timer_callback_t cb);

/*
    Execute the timers that are due, and return the time to wait before the
    next one : in milliseconds (at least 1), or in nanoseconds (0 if it's
    already late, or when a NL_async() is to run).
*/
int nl_timers_process(nl_global *nl_ctx);
int64_t nl_timers_process_ns(nl_global *nl_ctx);
/* This time, asked again : what ran since can have made timers */
int64_t nl_timers_next_ns(nl_global *nl_ctx);

#ifdef __cplusplus
}
#endif

#define timer_dispatch_async(callback, params)                                 \
    NL_timer_create(net, 0, callback, params)
#define timer_dispatch_async_unprotected(callback, params)                     \
    NL_timer_unprotect(NL_timer_create(net, 0, callback, params))

#endif

