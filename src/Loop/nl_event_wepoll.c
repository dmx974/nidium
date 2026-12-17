/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The event handler of Windows : wepoll, the API of epoll on top of the
    "AFD" polling of Winsock (https://github.com/piscisaureus/wepoll).

    wepoll has no edge triggered mode (EPOLLET), which the sockets of
    the loop are written for : they read until EAGAIN, and wait for
    EPOLLOUT only after a write that would block. A writable socket is always
    reported in level triggered mode, so EPOLLOUT is only asked for when a
    write blocked (events_want_write(), NL_EVD_WANT_WRITE), and removed once
    it was reported : what the edge of epoll gives. Reading until EAGAIN works
    the same in both modes.

    NL_loop_wakeup() posts a packet to the completion port wepoll waits on
    (epoll_wake(), added to the copy of wepoll in third-party/wepoll) : the
    wait returns |wakeup_evd|, and there is nothing to read after. It was a
    datagram on a pair of UDP sockets of the loopback, 3.5 times slower
    (5.2 us from the call to the end of the wait, 1.5 us with the port : see
    tests/bench/loop-wake).
*/

#include "nl_common.h"
#include "nl_events.h"
#include "nl_socket.h"

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef USE_WEPOLL_HANDLER

#include <mmsystem.h>

static uint32_t event_wepoll_mask(nl_event_descriptor *evd, int bitadd)
{
    uint32_t events = EPOLLPRI;

    if (bitadd & EVENT_READ) {
        events |= EPOLLIN | EPOLLRDHUP;
    }

    if (bitadd & EVENT_WRITE) {
        if (bitadd & EVENT_LEVEL) {
            events |= EPOLLOUT;
        } else {
            /* Reported once : the edge of a socket that becomes writable */
            evd->flags |= NL_EVD_WANT_WRITE;
        }
    }

    if (evd->flags & NL_EVD_WANT_WRITE) {
        events |= EPOLLOUT;
    }

    return events;
}

static int event_wepoll_ctl(struct _fdevent *ev, int op,
                            nl_event_descriptor *evd, uint32_t events)
{
    struct epoll_event kev;

    memset(&kev, 0, sizeof(kev));
    kev.events   = events;
    kev.data.ptr = evd;

    return epoll_ctl(ev->epoll_handle, op, (SOCKET)evd->fd, &kev) == -1 ? -1
                                                                         : 1;
}

static int event_wepoll_add(struct _fdevent *ev, nl_event_descriptor *evd,
                            int bitadd)
{
    evd->flags &= ~NL_EVD_WANT_WRITE;

    return event_wepoll_ctl(ev, EPOLL_CTL_ADD, evd,
                            event_wepoll_mask(evd, bitadd));
}

static int event_wepoll_mod(struct _fdevent *ev, nl_event_descriptor *evd,
                            int bitadd)
{
    return event_wepoll_ctl(ev, EPOLL_CTL_MOD, evd,
                            event_wepoll_mask(evd, bitadd));
}

static int event_wepoll_del(struct _fdevent *ev, int fd)
{
    /* A closed socket is removed by wepoll : this one is still open */
    epoll_ctl(ev->epoll_handle, EPOLL_CTL_DEL, (SOCKET)fd, NULL);

    return 1;
}

static int event_wepoll_poll(struct _fdevent *ev, int64_t timeout_ns)
{
    int nfds, i;
    /* Rounded up : a timer is never executed before its time */
    int64_t timeout_ms = (timeout_ns + 999999) / 1000000;

    if (timeout_ms > INT32_MAX) {
        timeout_ms = INT32_MAX;
    }

    nfds = epoll_wait(ev->epoll_handle, ev->events, ev->basemem,
                      (int)timeout_ms);

    if (nfds <= 0) {
        return nfds;
    }

    /*
        A socket that was waiting to be writable is told once : it goes back
        to reading only, before its callback asks for EPOLLOUT again if a
        write still blocks. Done here, while every descriptor reported is
        still alive (a callback can close a socket).
    */
    for (i = 0; i < nfds; i++) {
        nl_event_descriptor *evd = ev->events[i].data.ptr;

        if ((ev->events[i].events & (EPOLLOUT | EPOLLERR | EPOLLHUP))
            && (evd->flags & NL_EVD_WANT_WRITE)) {

            evd->flags &= ~NL_EVD_WANT_WRITE;
            event_wepoll_ctl(ev, EPOLL_CTL_MOD, evd,
                             EPOLLPRI | EPOLLIN | EPOLLRDHUP);
        }
    }

    return nfds;
}

static nl_event_descriptor *event_wepoll_get_evd(struct _fdevent *ev, int i)
{
    return (nl_event_descriptor *)ev->events[i].data.ptr;
}

static void event_wepoll_setsize(struct _fdevent *ev, int size)
{
    ev->events = realloc(ev->events, sizeof(struct epoll_event) * (size));
}

static int event_wepoll_revent(struct _fdevent *ev, int i)
{
    int bitret      = 0;
    uint32_t events = ev->events[i].events;

    if (events & (EPOLLIN | EPOLLRDHUP | EPOLLPRI)) {
        bitret = EVENT_READ;
    }
    if (events & EPOLLOUT) {
        bitret |= EVENT_WRITE;
    }
    /*
        An error (a failed connect(), a reset) : what epoll reports with
        EPOLLIN, the read gives the error
    */
    if (events & (EPOLLERR | EPOLLHUP)) {
        bitret |= EVENT_READ;
    }

    return bitret;
}

/* Thread safe */
static void event_wepoll_wakeup(struct _fdevent *ev)
{
    epoll_wake(ev->epoll_handle, &ev->wakeup_evd);
}

static int event_wepoll_reload(struct _fdevent *ev)
{
    if (ev->epoll_handle) {
        epoll_close(ev->epoll_handle);
    }
    if ((ev->epoll_handle = epoll_create1(0)) == NULL) {
        return 0;
    }

    return 1;
}

int event_wepoll_init(struct _fdevent *ev)
{
    nl_winsock_init();

    /*
        The waits of Windows are rounded to its timer resolution (15.6ms by
        default) : 1ms, for the timers of the loop (the frames, ...)
    */
    timeBeginPeriod(1);

    if ((ev->epoll_handle = epoll_create1(0)) == NULL) {
        return 0;
    }

    ev->events = malloc(sizeof(struct epoll_event) * (ev->basemem));

    ev->add             = event_wepoll_add;
    ev->del             = event_wepoll_del;
    ev->poll            = event_wepoll_poll;
    ev->get_current_evd = event_wepoll_get_evd;
    ev->setsize         = event_wepoll_setsize;
    ev->revent          = event_wepoll_revent;
    ev->reload          = event_wepoll_reload;
    ev->mod             = event_wepoll_mod;

    /* Nothing to acknowledge : a packet is reported once */
    ev->wakeup_evd.flags = 0;
    ev->wakeup           = event_wepoll_wakeup;

#ifdef DEBUG
    NL_DEBUG("loop", "[Event] Event loop started using wepoll\n");
#endif
    return 1;
}

#else
int event_wepoll_init(struct _fdevent *ev)
{
    (void)ev;
    return 0;
}
#endif
