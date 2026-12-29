/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#ifndef __NL_EVENTS_LOOP_H_
#define __NL_EVENTS_LOOP_H_

#include "nl_common.h"

#ifdef __cplusplus
extern "C" {
#endif


/* Runs the loop until NL_loop_stop() : what calls it doesn't get back before */
void NL_loop_run(nl_global *net);
void NL_loop_stop();

/*
    One turn of the loop, for a loop of the system that drives this one (a
    CFRunLoop, which has to own the main thread on iOS) : waits for events
    for |timeout_ns| at most (0 : doesn't wait), handles them, calls the wake
    up callbacks if a wake up was asked, and runs the timers that are due.
    Returns in how many nanoseconds the next timer is due (0 if it's already
    late, or when a NL_async() is to run) : the time to wait at most before the next turn.
    NL_loop_run() is this in a loop. A turn doesn't look at what stops the
    loop (NL_loop_stop()) : who calls it does.
*/
int64_t NL_loop_step(nl_global *net, int64_t timeout_ns);

/*
    A file descriptor that is readable when the loop has events to handle,
    wake ups included (its kqueue, or epoll) : what a loop of the system
    watches to call NL_loop_step(). -1 where there's none (Windows : the
    loop waits on a completion port).
*/
int NL_loop_fd(nl_global *net);

/*
    A nested loop limited to some sockets (a debugger paused in a callback of
    the loop talks with its client) : waits at most |timeout_ms| (-1 : no
    limit) for the events of |sockets| and handles them as NL_loop_run()
    does (accept for a server, read, write what waits, connection). Nothing
    else runs : the timers, the other sockets, the wake up callbacks wait for
    the loop. The sockets that are closed are skipped.

    Returns the number of sockets that had events (0 : the time ran out),
    -1 on error.
*/
int NL_loop_run_sockets(nl_global *net,
                         struct _nl_socket **sockets,
                         int count,
                         int timeout_ms);

typedef void (*nl_wakeup_callback_t)(nl_global *net, void *arg);

/*
    Ask the loop to call the wake up callbacks, as soon as possible if it's
    waiting for events. This is the only function of the loop that can be
    called from any thread.
    The callbacks are called once on the thread of the loop, whatever the
    number of calls made before they run. All of them are called : each one
    has to check if it has something to do.
*/
void NL_loop_wakeup(nl_global *net);

/*
    From the thread of the loop only. At most NL_WAKEUP_CALLBACKS_MAX
    callbacks : returns 0 when there is no room left.
*/
int NL_loop_add_wakeup_callback(nl_global *net,
                                 nl_wakeup_callback_t callback, void *arg);
void NL_loop_remove_wakeup_callback(nl_global *net,
                                     nl_wakeup_callback_t callback, void *arg);

#ifdef __cplusplus
}
#endif

#endif

