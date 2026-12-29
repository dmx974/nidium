/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include "nl_common.h"
#include "nl_events.h"
#include "nl_socket.h"
#include "nl_timers_next.h"
#include "nl_events_loop.h"

#ifndef _WIN32
#include <sys/time.h>
#include <poll.h>
#endif
#include <stdio.h>
#include <stddef.h>
#include <stdlib.h>

#ifdef _WIN32
typedef WSAPOLLFD nl_pollfd;
#define nl_poll(fds, n, ms) WSAPoll((fds), (ULONG)(n), (ms))
#else
typedef struct pollfd nl_pollfd;
#define nl_poll(fds, n, ms) poll((fds), (nfds_t)(n), (ms))
#endif

extern int nl_running;

void NL_loop_stop()
{
    nl_running = 0;
}

/*
    Without a handler able to interrupt its poll(), the loop looks at the
    flag at this interval
*/
#define NL_WAKEUP_POLL_INTERVAL_MS 8

int NL_loop_add_wakeup_callback(nl_global *net,
                                 nl_wakeup_callback_t callback, void *arg)
{
    int i;

    for (i = 0; i < NL_WAKEUP_CALLBACKS_MAX; i++) {
        if (net->wakeup.callbacks[i].callback == NULL) {
            net->wakeup.callbacks[i].callback = callback;
            net->wakeup.callbacks[i].arg      = arg;

            return 1;
        }
    }

    return 0;
}

void NL_loop_remove_wakeup_callback(nl_global *net,
                                     nl_wakeup_callback_t callback, void *arg)
{
    int i;

    for (i = 0; i < NL_WAKEUP_CALLBACKS_MAX; i++) {
        if (net->wakeup.callbacks[i].callback == callback
            && net->wakeup.callbacks[i].arg == arg) {
            net->wakeup.callbacks[i].callback = NULL;
            net->wakeup.callbacks[i].arg      = NULL;
        }
    }
}

void NL_loop_wakeup(nl_global *net)
{
    /* Already asked, and not handled yet : the loop is going to see it */
    if (__atomic_exchange_n(&net->wakeup.pending, 1, __ATOMIC_SEQ_CST)) {
        return;
    }

    if (net->events.wakeup) {
        net->events.wakeup(&net->events);
    }
}

/*
    The events |bitev| (EVENT_READ, EVENT_WRITE) of |cursocket|, as the loop
    handles them : accept, read, the jobs waiting to be written, connected
*/
static void nl_loop_dispatch_socket(nl_global *net,
                                     nl_socket *cursocket,
                                     int bitev)
{
    int fd = cursocket->s.fd;

    if (cursocket->states.type == NL_SOCKET_TP_SERVER) {
        if (bitev & EVENT_READ) {
            if (cursocket->states.proto == NL_SOCKET_PT_TCP
                || cursocket->states.proto == NL_SOCKET_PT_SSL) {
                nl_socket_accept(cursocket);
            } else {
                nl_socket_read_udp(cursocket);
            }
        }
    } else if (cursocket->states.type == NL_SOCKET_TP_CLIENT) {
        /* unset this before READ event because read can invoke
         * writes */
        if (bitev & EVENT_WRITE) {
            cursocket->states.flags &= ~NL_SOCKET_WOULD_BLOCK;
        }

        if (cursocket->states.proto != NL_SOCKET_PT_UDP && (bitev & EVENT_READ)
            && nl_socket_read(cursocket) == -1) {

            /* nl_socket is planned to be released after the
             * for block */
            return;
        } else if (cursocket->states.proto == NL_SOCKET_PT_UDP
                   && (bitev & EVENT_READ)) {

            nl_socket_read_udp(cursocket);
        }

        if (bitev & EVENT_WRITE) {
            if (cursocket->states.state == NL_SOCKET_ST_ONLINE
                && !(cursocket->states.flags & NL_SOCKET_WOULD_BLOCK)) {

                /*
                    Execute the jobs list.
                    If the job list is done (returns 1), call
                   drain callback.
                */
                // NL_DEBUG("loop", "[Loop] Do job...%d\n",
                // (cursocket->states.events_flags &
                // EVENT_WRITE));
                if (nl_socket_do_jobs(cursocket) == 1
                    && cursocket->callbacks.on_drain != NULL) {
                    cursocket->callbacks.on_drain(cursocket, net,
                                                  cursocket->callbacks.arg);
                }

            } else if (cursocket->states.state == NL_SOCKET_ST_PROGRESS) {
                int ret;
                /* An int : Winsock fails with less */
                int serror           = 0;
                socklen_t serror_len = sizeof(serror);

                if ((ret = getsockopt(fd, SOL_SOCKET, SO_ERROR, &serror,
                                      &serror_len))
                        == 0
                    && serror == 0) {

                    cursocket->states.state = NL_SOCKET_ST_ONLINE;

                    nl_socket_connected(cursocket);

                } else if (!nl_socket_connect_next(cursocket)) {
                    /* No other address of the name to try */
                    nl_socket_destroy(cursocket);
                }
            }
        }
    } /* else if (cursocket->states.type ==
     NL_SOCKET_TP_UNKNOWN) {

     }*/
}

int NL_loop_run_sockets(nl_global *net,
                         nl_socket **sockets,
                         int count,
                         int timeout_ms)
{
    nl_pollfd stackfds[16];
    nl_socket *stacksockets[16];
    nl_pollfd *fds     = stackfds;
    nl_socket **polled = stacksockets;
    int i, n = 0, nfd, handled = 0;

    if (count > 16) {
        fds    = malloc(sizeof(*fds) * count);
        polled = malloc(sizeof(*polled) * count);
        if (fds == NULL || polled == NULL) {
            free(fds);
            free(polled);
            return -1;
        }
    }

    for (i = 0; i < count; i++) {
        nl_socket *socket = sockets[i];

        /* Closed : its descriptor is gone (the memory stays until the timers run) */
        if (socket == NULL || socket->states.state == NL_SOCKET_ST_OFFLINE
            || socket->states.state == NL_SOCKET_ST_SHUTDOWN) {
            continue;
        }

        fds[n].fd      = socket->s.fd;
        fds[n].events  = POLLIN;
        fds[n].revents = 0;

        /* Writable only matters when something waits to be written, or to
           know a connection is established (the loop asks for the same) */
        if (socket->states.type == NL_SOCKET_TP_CLIENT
            && ((socket->states.flags & NL_SOCKET_WOULD_BLOCK)
                || socket->states.state == NL_SOCKET_ST_PROGRESS)) {
            fds[n].events |= POLLOUT;
        }

        polled[n++] = socket;
    }

    if (n == 0) {
        handled = 0;
        goto done;
    }

    nfd = nl_poll(fds, n, timeout_ms < 0 ? -1 : timeout_ms);

    if (nfd < 0) {
        handled = -1;
        goto done;
    }

    for (i = 0; i < n && nfd > 0; i++) {
        int bitev = 0;

        if (fds[i].revents == 0) {
            continue;
        }

        if (fds[i].revents & (POLLIN | POLLHUP | POLLERR)) {
            bitev |= EVENT_READ;
        }
        if (fds[i].revents & POLLOUT) {
            bitev |= EVENT_WRITE;
        }

        /* Closed by the events of a socket before it in the list */
        if (bitev && polled[i]->states.state != NL_SOCKET_ST_OFFLINE) {
            nl_loop_dispatch_socket(net, polled[i], bitev);
            handled++;
        }
    }

done:
    if (fds != stackfds) {
        free(fds);
        free(polled);
    }

    return handled;
}

int NL_loop_fd(nl_global *net)
{
#ifdef USE_KQUEUE_HANDLER
    return net->events.kq_fd;
#elif defined USE_EPOLL_HANDLER
    return net->events.epoll_fd;
#else
    /* wepoll waits on a completion port, which nothing else can watch */
    return -1;
#endif
}

int64_t NL_loop_step(nl_global *net, int64_t timeout_ns)
{
    int nfd, fd, bitev;
    nl_event_descriptor *evd;
    nl_socket *cursocket;
    int i;

    if (timeout_ns < 0) {
        timeout_ns = 0;
    }

    events_shrink(&net->events);

    if (net->events.wakeup == NULL
        && timeout_ns > (int64_t)NL_WAKEUP_POLL_INTERVAL_MS * 1000000) {
        timeout_ns = (int64_t)NL_WAKEUP_POLL_INTERVAL_MS * 1000000;
    }

    if ((nfd = events_poll(&net->events, timeout_ns)) == -1) {
        nfd = 0;
    }

    if (net->turn.begin) {
        net->turn.begin(net, net->turn.arg);
    }

    for (i = 0; i < nfd; i++) {
        if ((evd = events_get_current_evd(&net->events, i)) == NULL) {
            continue;
        }

        cursocket = NL_EVENT_SOCKET_PTR(evd);

        bitev = events_revent(&net->events, i);

        /* assuming that nl_event_descriptor is the first member */
        fd = evd->fd;

        switch (evd->type) {
            case NL_EVENT_SOCKET:
                nl_loop_dispatch_socket(net, cursocket, bitev);
                break;
            case NL_EVENT_DELEGATE:
                ((struct _nl_fd_delegate *)evd)
                    ->on_io(fd, bitev, ((struct _nl_fd_delegate *)evd)->data,
                            net); /* punning */
                break;
            case NL_EVENT_WAKEUP:
                if (net->events.wakeup_ack) {
                    net->events.wakeup_ack(&net->events);
                }
                break;
            default:
                break;
        }
    }

    /*
        The flag is cleared before the callback runs : a wake up asked
        while it runs gives another call.
    */
    if (__atomic_exchange_n(&net->wakeup.pending, 0, __ATOMIC_SEQ_CST)) {
        for (i = 0; i < NL_WAKEUP_CALLBACKS_MAX; i++) {
            /* A callback can remove itself, or another one */
            if (net->wakeup.callbacks[i].callback) {
                net->wakeup.callbacks[i].callback(
                    net, net->wakeup.callbacks[i].arg);
            }
        }
    }

    nl_timers_process_ns(net);

    if (net->turn.end) {
        net->turn.end(net, net->turn.arg);
    }

    /* Last : what ends the turn makes timers too */
    return nl_timers_next_ns(net);
}

void NL_loop_run(nl_global *net)
{
    /* In nanoseconds */
    int64_t nexttimeout = 1000000;

event_loop:
    while (net->is_running && nl_running) {
        nexttimeout = NL_loop_step(net, nexttimeout);
    }

    if (net->is_running && net->kill_handler && net->kill_handler(0, net)) {
        nl_running = 1;
        goto event_loop;
    }
#ifdef DEBUG
    NL_DEBUG("loop", "[Loop] exiting event loop...\n");
#endif
}

