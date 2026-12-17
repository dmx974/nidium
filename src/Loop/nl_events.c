/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include "nl_common.h"
#include "nl_events.h"
#include "nl_socket.h"

#include <stdlib.h>
#include <stdio.h>
#ifndef _WIN32
#include <unistd.h>
#endif

#define NL_DEFAULT_EVENTS_SIZE 32


int events_add(nl_event_descriptor *evd, int bitadd, nl_global *ape)
{
    struct _fdevent *ev = &ape->events;

    ev->nfd++;

    if (ev->nfd > ev->basemem) {
        events_setsize(ev, ev->basemem << 1);
    }

    evd->flags = 0;

    if (ev->add(ev, evd, bitadd) == -1) {
        return -1;
    }

    return 1;
}

int events_mod(nl_event_descriptor *evd, int bitadd, nl_global *ape)
{
    struct _fdevent *ev = &ape->events;

    return ev->mod ? ev->mod(ev, evd, bitadd) : -1;
}

void events_want_write(nl_event_descriptor *evd, nl_global *ape)
{
#ifdef USE_WEPOLL_HANDLER
    if (!(evd->flags & NL_EVD_WANT_WRITE)) {
        events_mod(evd, EVENT_READ | EVENT_WRITE, ape);
    }
#else
    (void)evd;
    (void)ape;
#endif
}

int events_del(int fd, nl_global *ape)
{
    struct _fdevent *ev = &ape->events;
    ape->events.nfd--;

    if (ev->del) {
        ev->del(ev, fd);
    }

    /*if (ev->del(ev, fd) == -1) {
        return -1;
    }*/

    return 1;
}

/*
    http://graphics.stanford.edu/~seander/bithacks.html#RoundUpPowerOf2
*/
static unsigned int _nextpoweroftwo(unsigned int v)
{
    v--;
    v |= v >> 1;
    v |= v >> 2;
    v |= v >> 4;
    v |= v >> 8;
    v |= v >> 16;
    v++;
    return v;
}

void events_shrink(struct _fdevent *ev)
{
    int curmem = ev->basemem;

    if (curmem == NL_DEFAULT_EVENTS_SIZE) {
        return;
    }

    int prevmem = curmem >> 1;

    if (ev->nfd >= prevmem) {
        return;
    }

    events_setsize(ev,
                   nl_max(NL_DEFAULT_EVENTS_SIZE, _nextpoweroftwo(ev->nfd)));
}

int events_poll(struct _fdevent *ev, int64_t timeout_ns)
{
    int nfds;

    if ((nfds = ev->poll(ev, timeout_ns)) == -1) {
        return -1;
    }

    return nfds;
}


nl_event_descriptor *events_get_current_evd(struct _fdevent *ev, int i)
{
    return ev->get_current_evd(ev, i);
}


void events_setsize(struct _fdevent *ev, int size)
{
    ev->basemem = size;
    ev->setsize(ev, size);
}

int events_revent(struct _fdevent *ev, int i)
{
    return ev->revent(ev, i);
}

/*
int events_reload(struct _fdevent *ev)
{
    return ev->reload(ev);
}
*/

int events_init(nl_global *ape)
{
    ape->events.basemem = NL_DEFAULT_EVENTS_SIZE;
    ape->events.nfd     = 0;

    ape->events.wakeup          = NULL;
    ape->events.wakeup_ack      = NULL;
    ape->events.wakeup_evd.fd   = -1;
    ape->events.wakeup_evd.type = NL_EVENT_WAKEUP;

    switch (ape->events.handler) {
        case EVENT_EPOLL:
            return event_epoll_init(&ape->events);
            break;
        case EVENT_KQUEUE:
            return event_kqueue_init(&ape->events);
            break;
        case EVENT_WEPOLL:
            return event_wepoll_init(&ape->events);
            break;
        case EVENT_UNKNOWN:
        case EVENT_DEVPOLL:
        case EVENT_POLL:
        default:
            break;
    }

    return -1;
}

void events_destroy(struct _fdevent *ev)
{
    /* free should be delegated to the corresponding subclass */
    free(ev->events); // @TODO:  del events and close fd's?

    ev->add             = NULL;
    ev->mod             = NULL;
    ev->del             = NULL;
    ev->poll            = NULL;
    ev->revent          = NULL;
    ev->reload          = NULL;
    ev->setsize         = NULL;
    ev->get_current_evd = NULL;
    ev->wakeup          = NULL;
    ev->wakeup_ack      = NULL;

#ifdef USE_WEPOLL_HANDLER
    /* Two sockets, see nl_event_wepoll.c */
    if (ev->wakeup_evd.fd != -1) {
        sclose(ev->wakeup_evd.fd);
        ev->wakeup_evd.fd = -1;
    }
    if (ev->wakeup_send_fd != -1) {
        sclose(ev->wakeup_send_fd);
        ev->wakeup_send_fd = -1;
    }
    if (ev->epoll_handle) {
        epoll_close(ev->epoll_handle);
        ev->epoll_handle = NULL;
    }
#else
    if (ev->wakeup_evd.fd != -1) {
        close(ev->wakeup_evd.fd);
        ev->wakeup_evd.fd = -1;
    }
#endif
}

