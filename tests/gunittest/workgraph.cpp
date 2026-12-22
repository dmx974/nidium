/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
/*
    What runs the nodes of the audio graph on several threads (AV/dsp/WorkGraph.h) :
    each step once a round, after the ones it needs, the pinned ones on the
    thread that asks.
*/
#include <algorithm>
#include <atomic>
#include <chrono>
#include <random>
#include <thread>
#include <vector>

#include "unittest.h"

#include <AV/dsp/WorkGraph.h>

using Nidium::AV::DSP::WorkGraph;

namespace {

/* A plan, and what its rounds do : each step works out a number from the ones it needs */
struct Rounds
{
    std::vector<std::vector<int>> needs;
    std::vector<bool> pinned;
    std::vector<uint64_t> values;
    std::vector<int> runs;
    std::vector<int> pinnedOrder;
    std::atomic<int> errors{ 0 };
    std::thread::id caller = std::this_thread::get_id();
    int spin   = 0;
    int refuse = -1;

    Rounds(int steps, int mostNeeds, int pinnedPercent, unsigned seed)
    {
        std::mt19937 random(seed);

        for (int i = 0; i < steps; i++) {
            std::vector<int> list;
            for (int n = i ? static_cast<int>(random() % (mostNeeds + 1)) : 0; n > 0; n--) {
                list.push_back(static_cast<int>(random() % i));
            }
            needs.push_back(list);
            pinned.push_back(static_cast<int>(random() % 100) < pinnedPercent);
        }
        values.resize(steps);
        runs.resize(steps);
    }

    void plan(WorkGraph &graph)
    {
        graph.begin();
        for (size_t i = 0; i < needs.size(); i++) {
            graph.step(pinned[i]);
            for (int step : needs[i]) {
                graph.needs(step);
            }
        }
        graph.end();
    }

    void clear()
    {
        std::fill(values.begin(), values.end(), 0);
        std::fill(runs.begin(), runs.end(), 0);
        pinnedOrder.clear();
    }

    static bool Work(void *context, int step, int)
    {
        Rounds *self = static_cast<Rounds *>(context);
        uint64_t sum = static_cast<uint64_t>(step) + 1;

        if (self->pinned[step]) {
            if (std::this_thread::get_id() != self->caller) {
                self->errors++;
            } else {
                self->pinnedOrder.push_back(step);
            }
        }
        for (int needed : self->needs[step]) {
            /* Without the step it needs, this is a zero (and a race, for a sanitizer) */
            if (!self->values[needed]) {
                self->errors++;
            }
            sum = sum * 31 + self->values[needed];
        }
        for (volatile int i = 0; i < self->spin; i = i + 1) {
        }
        self->values[step] = sum ? sum : 1;
        self->runs[step]++;

        return step != self->refuse;
    }

    void check(WorkGraph &graph, int threads, const std::vector<uint64_t> &expected)
    {
        this->clear();
        ASSERT_TRUE(graph.run(threads, &Rounds::Work, this));
        ASSERT_EQ(errors.load(), 0);
        for (size_t i = 0; i < runs.size(); i++) {
            ASSERT_EQ(runs[i], 1) << "step " << i;
        }
        ASSERT_TRUE(std::is_sorted(pinnedOrder.begin(), pinnedOrder.end()));
        ASSERT_EQ(values, expected);
    }
};

} // namespace

TEST(WorkGraph, SameResultOnAnyNumberOfThreads)
{
    for (unsigned seed = 1; seed <= 12; seed++) {
        Rounds rounds(20 + seed * 60, 1 + seed % 4, seed % 3 ? 0 : 15, seed);
        WorkGraph graph;

        rounds.spin = 200;
        rounds.plan(graph);
        rounds.clear();
        ASSERT_TRUE(graph.run(1, &Rounds::Work, &rounds));
        const std::vector<uint64_t> alone = rounds.values;

        for (int threads : { 2, 3, 8, 16 }) {
            for (int round = 0; round < 20; round++) {
                rounds.check(graph, threads, alone);
                if (HasFatalFailure()) {
                    FAIL() << "seed " << seed << ", " << threads << " threads, round " << round;
                }
            }
        }
    }
}

/* The threads are late for some rounds and come in the next ones : short rounds, one after the other */
TEST(WorkGraph, ShortRoundsInARow)
{
    Rounds rounds(24, 1, 10, 7);
    WorkGraph graph;

    rounds.plan(graph);
    rounds.clear();
    ASSERT_TRUE(graph.run(1, &Rounds::Work, &rounds));
    const std::vector<uint64_t> alone = rounds.values;

    for (int round = 0; round < 20000; round++) {
        rounds.check(graph, 4, alone);
        if (HasFatalFailure()) {
            FAIL() << "round " << round;
        }
    }
}

/* Another plan while the threads of the last round may still be waking up */
TEST(WorkGraph, AnotherPlanBetweenTheRounds)
{
    WorkGraph graph;

    for (unsigned seed = 1; seed <= 600; seed++) {
        Rounds rounds(1 + seed % 90, 2, 5, seed);

        rounds.plan(graph);
        rounds.clear();
        ASSERT_TRUE(graph.run(1, &Rounds::Work, &rounds));
        const std::vector<uint64_t> alone = rounds.values;

        for (int round = 0; round < 3; round++) {
            rounds.check(graph, 6, alone);
            if (HasFatalFailure()) {
                FAIL() << "seed " << seed;
            }
        }
    }
}

/* A pinned step at the start holds everything back : the threads that went to sleep are called again */
TEST(WorkGraph, ThreadsComeBackAfterAStepThatHoldsThem)
{
    WorkGraph graph;
    Rounds rounds(1, 0, 100, 1);

    for (int i = 1; i <= 64; i++) {
        rounds.needs.push_back({ 0 });
        rounds.pinned.push_back(false);
    }
    rounds.values.resize(65);
    rounds.runs.resize(65);
    rounds.plan(graph);
    EXPECT_EQ(graph.width(), 64);

    struct Slow
    {
        std::atomic<int> others{ 0 };

        static bool Work(void *context, int step, int thread)
        {
            if (thread) {
                static_cast<Slow *>(context)->others++;
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(step ? 1 : 5));
            return true;
        }
    } slow;

    for (int i = 0; i < 4; i++) {
        ASSERT_TRUE(graph.run(8, &Slow::Work, &slow));
    }
    EXPECT_EQ(graph.threads(), 8);
    EXPECT_GT(slow.others.load(), 64);
    EXPECT_GT(graph.shared(), 0.05);
    EXPECT_GT(graph.pinned(), 0.004);
}

TEST(WorkGraph, AStepThatFailsEndsTheRound)
{
    for (int threads : { 1, 4 }) {
        Rounds rounds(200, 2, 0, 3);
        WorkGraph graph;

        /* Everything needs the first one */
        for (size_t i = 1; i < rounds.needs.size(); i++) {
            rounds.needs[i].push_back(0);
        }
        rounds.refuse = 0;
        rounds.plan(graph);
        rounds.clear();
        EXPECT_FALSE(graph.run(threads, &Rounds::Work, &rounds));

        for (size_t i = 1; i < rounds.runs.size(); i++) {
            ASSERT_EQ(rounds.runs[i], 0);
        }

        /* And the next round is a round */
        rounds.refuse = -1;
        rounds.clear();
        EXPECT_TRUE(graph.run(threads, &Rounds::Work, &rounds));
        EXPECT_EQ(rounds.errors.load(), 0);
    }
}

/* A chain is for one thread, and nothing is made for it */
TEST(WorkGraph, AChainStaysOnOneThread)
{
    WorkGraph graph;

    graph.begin();
    for (int i = 0; i < 50; i++) {
        graph.step(false);
        if (i) {
            graph.needs(i - 1);
        }
    }
    graph.end();

    EXPECT_EQ(graph.width(), 1);
    EXPECT_TRUE(graph.run(8, [](void *, int, int thread) { return thread == 0; }, nullptr));
    EXPECT_EQ(graph.made(), 0);

    graph.begin();
    graph.end();
    EXPECT_TRUE(graph.run(8, [](void *, int, int) { return false; }, nullptr));
}
