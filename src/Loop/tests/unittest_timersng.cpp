/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

#include <stdlib.h>
#include <string.h>

#include "unittest.h"

#include <nl_netlib.h>
#include <nl_events_loop.h>

static int counter;

static int shutdown_loop_on_timer(void *param)
{
    int *val;

    val = (int *)param;
    if (*val == 200) {
        counter--;
    }
    if (*val == 100) {
        counter--;
    }
    if (counter == 0) {
        nl_running = 0;
    }
    return 0;
}

static int shutdown_loop_on_timeout(void *param)
{
    int *val;

    val = (int *)param;
    if (*val == 199) {
        counter--;
    }
    if (counter == 0) {
        NL_loop_stop();
    }
    return 10;
}


TEST(TimersNg, Timer)
{
    nl_global *g_net;
    nl_timer_t *timer1, *timer2, *dummy;
    int val1, val2, *dv;

    val1 = 20;
    val2 = 10;

    g_net = NL_init();

    // see if we can find some none exisiting id
    dummy = NL_timer_getbyid(g_net, 1);
    EXPECT_TRUE(dummy == NULL);

    // see if we can find some none exisiting id, 0 is the first right?
    dummy = NL_timer_getbyid(g_net, 0);
    EXPECT_TRUE(dummy == NULL);

    // let's add a timer
    timer1
        = NL_timer_create(g_net, val1, shutdown_loop_on_timer, (void *)&val1);
    EXPECT_EQ(NL_timer_getid(timer1), 1);
    dummy = NL_timer_getbyid(g_net, 1);
    dv = (int *)NL_timer_getarg(dummy);
    EXPECT_EQ(*dv, val1);

    // let's add a another timer
    timer2
        = NL_timer_create(g_net, val2, shutdown_loop_on_timer, (void *)&val2);
    EXPECT_EQ(NL_timer_getid(timer2), 2);
    dummy = NL_timer_getbyid(g_net, 2);
    dv = (int *)NL_timer_getarg(dummy);
    EXPECT_EQ(*dv, val2);

    // can we still find the correct one?
    dummy = NL_timer_getbyid(g_net, 2);
    EXPECT_EQ(dummy, timer2);

    // let's delete a timer
    NL_timer_destroy(g_net, dummy);
    dummy = NL_timer_getbyid(g_net, 2);
    EXPECT_TRUE(dummy == NULL);

    // let's add it again
    timer2
        = NL_timer_create(g_net, val2, shutdown_loop_on_timer, (void *)&val2);
    EXPECT_EQ(NL_timer_getid(timer2), 3);

    nl_running = g_net->is_running = 0;
    NL_loop_run(g_net);

    // all timers should be clear
    dummy = NL_timer_getbyid(g_net, 2);
    EXPECT_TRUE(dummy == NULL);

    // Add one and clear it
    timer2
        = NL_timer_create(g_net, val2, shutdown_loop_on_timer, (void *)&val2);
    EXPECT_EQ(NL_timer_getid(timer2), 4);
    timer1
        = NL_timer_create(g_net, val2, shutdown_loop_on_timer, (void *)&val2);
    EXPECT_EQ(NL_timer_getid(timer1), 5);
    NL_timer_clearbyid(g_net, NL_timer_getid(timer2), 4);

    dummy = NL_timer_getbyid(g_net, 5);
    EXPECT_TRUE(dummy == timer1);

    NL_destroy(g_net);
}

TEST(TimersNg, Interval)
{
    nl_global *g_net;
    nl_timer_t *interval, *dummy;
    int val;

    val   = 199;
    g_net = NL_init();

    // let's add a timeout
    interval = NL_timer_create(g_net, 1, shutdown_loop_on_timeout, &val);
    EXPECT_EQ(NL_timer_getid(interval), 1);

    counter     = 200;
    nl_running = 1;
    NL_loop_run(g_net);

    // all timers should be clear
    dummy = NL_timer_getbyid(g_net, 2);
    EXPECT_TRUE(dummy == NULL);

    NL_destroy(g_net);
}


#include <algorithm>
#include <cmath>
#include <vector>
#include <chrono>
#include <thread>

static uint64_t test_now_ns()
{
    return std::chrono::duration_cast<std::chrono::nanoseconds>(
               std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

static int stop_loop(void *param)
{
    NL_loop_stop();

    return 0;
}

struct order_timer {
    std::vector<order_timer *> *order;
    int ms;
    /* When it's due : the loop read its clock between these two */
    uint64_t earliest, latest;
};

static int order_cb(void *param)
{
    struct order_timer *t = (struct order_timer *)param;

    t->order->push_back(t);

    return 0;
}

/*
    The timers are executed by schedule, whatever the order they were
    created in. A schedule is the time a timer was created at and its delay,
    and creating 300 of them takes the time the machine gives : on a macOS
    runner of the CI the thread was stopped twice meanwhile, for 12 and 23
    ms (2026-12-21), and the timers created after were rightly run after
    ones with a longer delay, which the test compared until then.
*/
TEST(TimersNg, Order)
{
    nl_global *g_net = NL_init();
    std::vector<order_timer *> order;
    std::vector<order_timer> timers(300);
    /* The clock of the loop and this one are two clocks */
    const uint64_t slack = 100000;

    srand(42);

    for (auto &t : timers) {
        t.order = &order;
        t.ms    = 1 + rand() % 40;

        t.earliest = test_now_ns() + t.ms * 1000000ULL;
        NL_timer_create(g_net, t.ms, order_cb, &t);
        t.latest = test_now_ns() + t.ms * 1000000ULL;
    }

    NL_timer_create(g_net, 80, stop_loop, NULL);

    nl_running = 1;
    NL_loop_run(g_net);

    ASSERT_EQ(order.size(), timers.size());

    for (size_t i = 1; i < order.size(); i++) {
        /* Not one that was due after the next one */
        EXPECT_LE(order[i - 1]->earliest, order[i]->latest + slack)
            << "at " << i << " : " << order[i - 1]->ms << " ms then "
            << order[i]->ms << " ms";
    }

    NL_destroy(g_net);
}

struct churn_state {
    nl_global *net;
    std::vector<uint64_t> ids;
    int fired;
    int cleared;
    int clearfunc;
};

static int churn_cleared(void *param)
{
    ((struct churn_state *)param)->clearfunc++;

    return 0;
}

static int churn_cb(void *param)
{
    struct churn_state *st = (struct churn_state *)param;

    st->fired++;

    // Clear a random timer (maybe this one, maybe one already gone)
    if (!st->ids.empty()) {
        size_t idx = rand() % st->ids.size();

        if (NL_timer_getbyid(st->net, st->ids[idx]) != NULL) {
            st->cleared++;
        }

        NL_timer_clearbyid(st->net, st->ids[idx], 1);
        st->ids.erase(st->ids.begin() + idx);
    }

    // And create one from the callback, sometimes
    if (rand() % 3 == 0) {
        nl_timer_t *timer
            = NL_timer_create(st->net, rand() % 10, churn_cb, st);

        NL_timer_setclearfunc(timer, churn_cleared);
        st->ids.push_back(NL_timer_getid(timer));
    }

    return rand() % 4 == 0 ? 0 : 1 + rand() % 5;
}

// Timers created, cleared and destroyed from callbacks : nothing is lost or freed twice
TEST(TimersNg, Churn)
{
    struct churn_state st;
    int created = 0;

    st.net     = NL_init();
    st.fired   = 0;
    st.cleared = 0;
    st.clearfunc = 0;

    srand(1234);

    for (int i = 0; i < 500; i++) {
        nl_timer_t *timer
            = NL_timer_create(st.net, rand() % 30, churn_cb, &st);

        NL_timer_setclearfunc(timer, churn_cleared);
        st.ids.push_back(NL_timer_getid(timer));
        created++;
    }

    NL_timer_create(st.net, 60, stop_loop, NULL);

    nl_running = 1;
    NL_loop_run(st.net);

    EXPECT_GT(st.fired, 500);
    EXPECT_GT(st.cleared, 0);

    uint64_t last = st.net->timersng.last_identifier;

    NL_destroy(st.net);

    // One clear function call per timer created (all but the one stopping the loop)
    EXPECT_EQ((uint64_t)st.clearfunc, last - 1);
}

struct inpass_state {
    nl_global *net;
    int outer;
    int inner;
    int inner_when_outer_returned;
};

static int inpass_inner(void *param)
{
    ((struct inpass_state *)param)->inner++;

    return 0;
}

static int inpass_outer(void *param)
{
    struct inpass_state *st = (struct inpass_state *)param;

    st->outer++;

    // Already due, but must wait for the next nl_timers_process()
    NL_timer_create(st->net, 0, inpass_inner, st);

    return 0;
}

TEST(TimersNg, CreatedDuringProcess)
{
    struct inpass_state st = { NL_init(), 0, 0, 0 };

    NL_timer_create(st.net, 0, inpass_outer, &st);

    nl_timers_process(st.net);

    EXPECT_EQ(st.outer, 1);
    EXPECT_EQ(st.inner, 0);

    nl_timers_process(st.net);

    EXPECT_EQ(st.inner, 1);
    EXPECT_EQ(st.net->timersng.heap_len, 0u);
    EXPECT_TRUE(st.net->timersng.pending == NULL);

    NL_destroy(st.net);
}

struct self_state {
    nl_global *net;
    nl_timer_t *timer;
    int count;
    int cleared;
    int mode;
};

static int self_cleared(void *param)
{
    ((struct self_state *)param)->cleared++;

    return 0;
}

static int self_cb(void *param)
{
    struct self_state *st = (struct self_state *)param;

    st->count++;

    if (st->mode == 0) {
        NL_timer_clearbyid(st->net, NL_timer_getid(st->timer), 1);
    } else {
        NL_timer_destroy(st->net, st->timer);
    }

    // Still asks to be called again
    return 1;
}

// A timer clearing or destroying itself from its callback
TEST(TimersNg, ClearItself)
{
    for (int mode = 0; mode < 2; mode++) {
        struct self_state st = { NL_init(), NULL, 0, 0, mode };

        st.timer = NL_timer_create(st.net, 1, self_cb, &st);
        NL_timer_setclearfunc(st.timer, self_cleared);

        NL_timer_create(st.net, 20, stop_loop, NULL);

        nl_running = 1;
        NL_loop_run(st.net);

        EXPECT_EQ(st.count, 1);
        EXPECT_EQ(st.cleared, 1);

        NL_destroy(st.net);
    }
}

struct late_state {
    nl_global *net;
    uint64_t due;
    double worst;
    int left;
};

static int late_cb(void *param)
{
    struct late_state *st = (struct late_state *)param;
    uint64_t now          = test_now_ns();

    if (now > st->due) {
        st->worst = std::max(st->worst, (now - st->due) / 1000000.);
    }

    if (--st->left == 0) {
        NL_loop_stop();
        return 0;
    }

    st->due = now + 2000000;
    NL_timer_create(st->net, 2, late_cb, st);

    return 0;
}

// How late the loop of this machine runs a timer, in ms : the most of eight
// timers of 2ms. A fraction of a millisecond, but on a virtual machine (the
// macOS runners of the CI wake up 5 to 9ms late)
static double loop_lateness()
{
    struct late_state st;

    st.net   = NL_init();
    st.worst = 0;
    st.left  = 8;
    st.due   = test_now_ns() + 2000000;

    NL_timer_create(st.net, 2, late_cb, &st);
    NL_timer_create(st.net, 2000, stop_loop, NULL);

    nl_running = 1;
    NL_loop_run(st.net);
    NL_destroy(st.net);

    return st.worst;
}

struct interval_state {
    uint64_t start;
    int interval;
    std::vector<uint64_t> times;
};

static int interval_cb(void *param)
{
    struct interval_state *st = (struct interval_state *)param;
    uint64_t begin            = test_now_ns();

    st->times.push_back(begin - st->start);

    // Some work, 30% of the interval : the next call must not be delayed by it.
    // Not a sleep, which lasts what the machine makes of it
    while (test_now_ns() - begin < (uint64_t)st->interval * 300000) {
    }

    if (st->times.size() == 20) {
        NL_loop_stop();
        return 0;
    }

    return st->interval;
}

// 20 calls of an interval of |interval| ms, or the ones it had after 60 intervals
static void run_interval(struct interval_state *st, int interval)
{
    nl_global *net = NL_init();

    st->interval = interval;
    st->times.clear();
    st->start = test_now_ns();

    NL_timer_create(net, interval, interval_cb, st);
    NL_timer_create(net, interval * 60, stop_loop, NULL);

    nl_running = 1;
    NL_loop_run(net);
    NL_destroy(net);
}

// 20 calls, each one 30% of work : the last one 20 intervals after the start.
// It was 26 when the interval was counted from the call (some margin for a
// busy machine)
static bool interval_kept(const struct interval_state &st)
{
    if (st.times.size() != 20) {
        return false;
    }

    double last = st.times.back() / 1000000.;

    return last > st.interval * 20 - 0.5 && last < st.interval * 23.;
}

// An interval doesn't drift
TEST(TimersNg, IntervalWithoutDrift)
{
    // 5ms where the loop is on time ; an interval the machine can keep otherwise
    // (a call that is more than an interval late skips the ones it missed)
    double late = loop_lateness();
    struct interval_state st;
    int interval = std::max(5, (int)ceil(late * 4));

    // What a machine does to the loop isn't steady : a runner of the CI was on
    // time for the 16ms of loop_lateness(), then late enough during the 300 of
    // the test to skip calls (18 of 20 in 60 intervals). A timer that drifts is
    // late by a part of its interval, whatever the interval ; a machine is late
    // by milliseconds, which are less of a longer one. An interval the machine
    // didn't keep is tried again four times longer, three times in all.
    for (int attempt = 0; attempt < 3; attempt++, interval *= 4) {
        run_interval(&st, interval);

        if (interval_kept(st)) {
            break;
        }

        printf("[ Interval ] %dms : %d calls, the last one after %.1fms\n", st.interval,
               (int)st.times.size(), st.times.empty() ? 0. : st.times.back() / 1000000.);
    }

    ASSERT_EQ(st.times.size(), 20u) << "interval of " << st.interval
                                    << "ms, the loop is " << late << "ms late";

    double last = st.times.back() / 1000000.;

    EXPECT_GT(last, st.interval * 20 - 0.5);
    EXPECT_LT(last, st.interval * 23.) << "the loop is " << late << "ms late";
}

// {{{ Index of the timers by identifier
#include <algorithm>
#include <random>

static int never_called(void *param)
{
    ADD_FAILURE() << "a cleared timer was executed";

    return 0;
}

static int count_cleared(void *param)
{
    (*(int *)param)++;

    return 0;
}

// Thousands of timers cleared by identifier in any order : each one is found
// until it's destroyed, and only then
TEST(TimersNg, ClearByIdIndex)
{
    nl_global *g_net = NL_init();
    std::mt19937 gen(483);
    std::vector<uint64_t> ids;
    int cleared = 0;

    for (int i = 0; i < 5000; i++) {
        // Odd identifiers : the ones that stay
        NL_timer_create(g_net, 60000 + gen() % 10000, never_called, NULL);

        // Even : the ones that are cleared (the clear function gets the argument)
        nl_timer_t *timer = NL_timer_create(g_net, 60000 + gen() % 10000, never_called, &cleared);
        NL_timer_setclearfunc(timer, count_cleared);
        ids.push_back(NL_timer_getid(timer));
    }

    nl_timer_t *first = NL_timer_getbyid(g_net, 1);
    ASSERT_TRUE(first != NULL);
    EXPECT_EQ(NL_timer_getid(first), 1u);

    std::shuffle(ids.begin(), ids.end(), gen);

    for (size_t i = 0; i < ids.size(); i++) {
        ASSERT_TRUE(NL_timer_getbyid(g_net, ids[i]) != NULL);
        // Protected : only cleared when forced
        NL_timer_clearbyid(g_net, ids[i], 0);
        ASSERT_TRUE(NL_timer_getbyid(g_net, ids[i]) != NULL);
        NL_timer_clearbyid(g_net, ids[i], 1);
    }

    // Destroyed by the next process : the others are still there
    EXPECT_EQ(g_net->timersng.heap_len, 5000u);
    EXPECT_EQ(cleared, 0);

    nl_timers_process_ns(g_net);

    EXPECT_EQ(cleared, 5000);
    EXPECT_EQ(g_net->timersng.index_len, 5000u);

    for (size_t i = 0; i < ids.size(); i++) {
        EXPECT_TRUE(NL_timer_getbyid(g_net, ids[i]) == NULL);
    }
    for (uint64_t id = 1; id <= 10000; id += 2) {
        ASSERT_TRUE(NL_timer_getbyid(g_net, id) != NULL);
        EXPECT_EQ(NL_timer_getid(NL_timer_getbyid(g_net, id)), id);
    }
    EXPECT_TRUE(NL_timer_getbyid(g_net, 10001) == NULL);
    EXPECT_TRUE(NL_timer_getbyid(g_net, 0) == NULL);

    NL_timers_destroy_all(g_net);

    EXPECT_EQ(g_net->timersng.index_len, 0u);
    EXPECT_TRUE(g_net->timersng.index == NULL);

    NL_destroy(g_net);
}
// }}}

// {{{ NL_timers_destroy_unprotected()
static int count_deleted(void *param)
{
    (*static_cast<int *>(param))++;

    return 0;
}

/*
    The ones that aren't protected all go, whatever their order in the heap :
    each removal changes it, and one could take a place that was seen already
*/
TEST(TimersNg, DestroyUnprotected)
{
    std::mt19937 gen(1);

    for (int round = 0; round < 300; round++) {
        nl_global *g_net = NL_init();
        int deleted = 0, unprotected = 0;
        const int count = 2 + round % 40;

        for (int i = 0; i < count; i++) {
            nl_timer_t *timer = NL_timer_create(g_net, 1000 + gen() % 5000,
                                                never_called, &deleted);

            NL_timer_setclearfunc(timer, count_deleted);

            if (gen() % 3) {
                NL_timer_unprotect(timer);
                unprotected++;
            }
        }

        NL_timers_destroy_unprotected(g_net);

        ASSERT_EQ(deleted, unprotected) << "round " << round;
        ASSERT_EQ(g_net->timersng.heap_len, (size_t)(count - unprotected));

        NL_timers_destroy_all(g_net);
        ASSERT_EQ(deleted, count);

        NL_destroy(g_net);
    }
}
// }}}

// {{{ NL_async()
struct async_state {
    nl_global *net;
    std::vector<int> calls;
    int cleared;
    int left;
};

struct async_arg {
    struct async_state *st;
    int id;
};

static int async_cb(void *param)
{
    struct async_arg *a = (struct async_arg *)param;

    a->st->calls.push_back(a->id);

    return 0;
}

static int async_cleared(void *param)
{
    ((struct async_arg *)param)->st->cleared++;

    return 0;
}

/* 4 is made by 1 : after the ones that wait already */
static int async_makes_another(void *param)
{
    struct async_arg *a = (struct async_arg *)param;

    async_cb(param);
    NL_async(a->st->net, async_cb, a + 3);

    return 0;
}

TEST(TimersNg, AsyncOrder)
{
    struct async_state st = { NL_init(), {}, 0, 0 };
    struct async_arg args[4];

    for (int i = 0; i < 4; i++) {
        args[i] = { &st, i + 1 };
    }

    NL_async(st.net, async_makes_another, &args[0]);
    NL_async(st.net, async_cb, &args[1]);
    NL_async(st.net, async_cb, &args[2]);

    nl_timers_process(st.net);
    nl_timers_process(st.net);

    EXPECT_EQ(st.calls, (std::vector<int>{ 1, 2, 3, 4 }));

    NL_destroy(st.net);
}

static int async_again(void *param)
{
    struct async_state *st = (struct async_state *)param;

    if (--st->left > 0) {
        NL_async(st->net, async_again, st);
    } else {
        NL_loop_stop();
    }

    return 0;
}

/* The loop doesn't wait for an event nor for a timer while one is to run */
TEST(TimersNg, AsyncDoesNotWait)
{
    struct async_state st = { NL_init(), {}, 0, 100 };

    NL_timer_create(st.net, 5000, never_called, NULL);
    NL_async(st.net, async_again, &st);

    EXPECT_EQ(NL_loop_step(st.net, 0), 0);

    uint64_t start = test_now_ns();

    nl_running = 1;
    NL_loop_run(st.net);
    nl_running = 1;

    EXPECT_EQ(st.left, 0);
    EXPECT_LT((test_now_ns() - start) / 1000000, 2000u);

    NL_destroy(st.net);
}

static int async_destroys(void *param)
{
    async_cb(param);
    NL_timers_destroy_unprotected(((struct async_arg *)param)->st->net);

    return 0;
}

/* What JS asked is dropped when its engine goes, also from one of them */
TEST(TimersNg, AsyncDestroyed)
{
    struct async_state st = { NL_init(), {}, 0, 0 };
    struct async_arg args[3];

    for (int i = 0; i < 3; i++) {
        args[i] = { &st, i + 1 };
        NL_async_setclearfunc(
            NL_async(st.net, i ? async_cb : async_destroys, &args[i]),
            async_cleared);
    }

    nl_timers_process(st.net);

    EXPECT_EQ(st.calls, (std::vector<int>{ 1 }));
    EXPECT_EQ(st.cleared, 3);

    NL_destroy(st.net);
}
// }}}

// {{{ What ends a turn
static void turn_makes_timer(nl_global *net, void *arg)
{
    if ((*static_cast<int *>(arg))++ == 0) {
        NL_timer_create(net, 20, never_called, NULL);
    }
}

static void turn_makes_async(nl_global *net, void *arg)
{
    if ((*static_cast<int *>(arg))++ == 0) {
        NL_async(net, never_called, NULL);
    }
}

/* The hook that ends a turn runs JS : a timer it makes counts in how long the loop waits */
TEST(TimersNg, CreatedAtTheEndOfATurn)
{
    nl_global *g_net = NL_init();
    int turns        = 0;

    NL_timer_create(g_net, 5000, never_called, NULL);

    g_net->turn.arg = &turns;
    g_net->turn.end = turn_makes_timer;

    EXPECT_LE(NL_loop_step(g_net, 0), 20 * 1000000LL);

    turns           = 0;
    g_net->turn.end = turn_makes_async;

    EXPECT_EQ(NL_loop_step(g_net, 0), 0);

    NL_destroy(g_net);
}
// }}}
