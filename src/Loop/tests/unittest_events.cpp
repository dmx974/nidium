/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <nl_netlib.h>

//@TODO: int events_add(nl_event_descriptor *evd, int bitadd, nl_global *ape);
//@TODO: int events_mod(nl_event_descriptor *evd, int bitadd, nl_global *ape);
//@TODO: int events_del(int fd, nl_global *ape);
//@TODO: nl_event_descriptor *events_get_current_evd(struct _fdevent *ev, int
//i);
//@TODO: int events_poll(struct _fdevent *ev, int timeout_ms);
//@TODO: void events_shrink(struct _fdevent *ev);
//@TODO: void events_setsize(struct _fdevent *ev, int size);
//@TODO: int event_kqueue_init(struct _fdevent *ev);
//@TODO: int event_epoll_init(struct _fdevent *ev);
//@TODO: int events_revent(struct _fdevent *ev, int i);

TEST(Events, Init)
{
    nl_global *g_ape;


    g_ape = NL_init();
    EXPECT_TRUE(g_ape->events.basemem > 0);
    EXPECT_EQ(g_ape->events.nfd, 0);
    EXPECT_TRUE(g_ape->events.handler != 0);

    NL_destroy(g_ape);
}


// {{{ NL_loop_wakeup()
#include <chrono>
#include <thread>

#include <nl_events_loop.h>

static uint64_t wakeup_now_ms()
{
    return std::chrono::duration_cast<std::chrono::milliseconds>(
               std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

struct wakeup_test {
    nl_global *ape;
    int called;
    int timedout;
    int wakeAgain;
    uint64_t calledAt;
};

static void wakeup_callback(nl_global *ape, void *arg)
{
    struct wakeup_test *test = (struct wakeup_test *)arg;

    test->called++;
    test->calledAt = wakeup_now_ms();

    if (test->wakeAgain > 0) {
        test->wakeAgain--;
        NL_loop_wakeup(ape);
        // Asked twice before the loop handles it : still one call
        NL_loop_wakeup(ape);
        return;
    }

    NL_loop_stop();
}

static int wakeup_timeout(void *arg)
{
    struct wakeup_test *test = (struct wakeup_test *)arg;

    test->timedout = 1;
    NL_loop_stop();

    return 0;
}

static void wakeup_thread(struct wakeup_test *test)
{
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    NL_loop_wakeup(test->ape);
}

// A thread interrupts a loop that has nothing to do before a long time
TEST(Events, WakeupFromThread)
{
    struct wakeup_test test = { NL_init(), 0, 0, 0, 0 };
    nl_running = 1;

    EXPECT_TRUE(test.ape->events.wakeup != NULL);

    NL_loop_add_wakeup_callback(test.ape, wakeup_callback, &test);
    NL_timer_create(test.ape, 5000, wakeup_timeout, &test);

    uint64_t start = wakeup_now_ms();

    std::thread thread(wakeup_thread, &test);
    NL_loop_run(test.ape);
    thread.join();

    EXPECT_EQ(test.called, 1);
    EXPECT_EQ(test.timedout, 0);
    EXPECT_GE(test.calledAt - start, 40u);
    EXPECT_LT(test.calledAt - start, 1000u);

    nl_running = 1;
    NL_destroy(test.ape);
}

// Asked before the loop runs, several times : one call
TEST(Events, WakeupBeforeTheLoop)
{
    struct wakeup_test test = { NL_init(), 0, 0, 0, 0 };

    nl_running = 1;

    NL_loop_add_wakeup_callback(test.ape, wakeup_callback, &test);
    NL_timer_create(test.ape, 5000, wakeup_timeout, &test);

    NL_loop_wakeup(test.ape);
    NL_loop_wakeup(test.ape);
    NL_loop_wakeup(test.ape);

    NL_loop_run(test.ape);

    EXPECT_EQ(test.called, 1);
    EXPECT_EQ(test.timedout, 0);

    nl_running = 1;
    NL_destroy(test.ape);
}

// Asked by the callback itself : called again
TEST(Events, WakeupFromTheCallback)
{
    struct wakeup_test test = { NL_init(), 0, 0, 2, 0 };

    nl_running = 1;

    NL_loop_add_wakeup_callback(test.ape, wakeup_callback, &test);
    NL_timer_create(test.ape, 5000, wakeup_timeout, &test);

    NL_loop_wakeup(test.ape);
    NL_loop_run(test.ape);

    EXPECT_EQ(test.called, 3);
    EXPECT_EQ(test.timedout, 0);

    nl_running = 1;
    NL_destroy(test.ape);
}
// }}}

struct wakeup_many {
    nl_global *ape;
    int first;
    int second;
};

static void wakeup_first(nl_global *ape, void *arg);

static void wakeup_second(nl_global *ape, void *arg)
{
    struct wakeup_many *test = (struct wakeup_many *)arg;

    test->second++;

    if (test->second == 1) {
        // The first one is not called anymore
        NL_loop_remove_wakeup_callback(ape, wakeup_first, test);
        NL_loop_wakeup(ape);
    } else {
        NL_loop_stop();
    }
}

static void wakeup_first(nl_global *ape, void *arg)
{
    ((struct wakeup_many *)arg)->first++;
}

// Several callbacks : all are called, until they are removed
TEST(Events, WakeupCallbacks)
{
    struct wakeup_many test = { NL_init(), 0, 0 };
    struct wakeup_test timeout = { test.ape, 0, 0, 0, 0 };

    nl_running = 1;

    EXPECT_EQ(NL_loop_add_wakeup_callback(test.ape, wakeup_first, &test), 1);
    EXPECT_EQ(NL_loop_add_wakeup_callback(test.ape, wakeup_second, &test), 1);
    NL_timer_create(test.ape, 5000, wakeup_timeout, &timeout);

    NL_loop_wakeup(test.ape);
    NL_loop_run(test.ape);

    EXPECT_EQ(test.first, 1);
    EXPECT_EQ(test.second, 2);
    EXPECT_EQ(timeout.timedout, 0);

    // No more room after NL_WAKEUP_CALLBACKS_MAX
    int added = 0;

    for (int i = 0; i < NL_WAKEUP_CALLBACKS_MAX + 2; i++) {
        added += NL_loop_add_wakeup_callback(test.ape, wakeup_first, &added);
    }

    EXPECT_EQ(added, NL_WAKEUP_CALLBACKS_MAX - 1);

    nl_running = 1;
    NL_destroy(test.ape);
}
