/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "AV/dsp/WorkGraph.h"

#include <algorithm>
#include <chrono>

#if defined(__x86_64__) || defined(_M_X64)
#include <immintrin.h>
#endif

namespace Nidium {
namespace AV {
namespace DSP {

using Clock = std::chrono::steady_clock;

/* How long a worker without work looks for some before it goes back to sleep : what waking it up costs */
static constexpr std::chrono::microseconds kPatience{ 40 };

static double Since(Clock::time_point start)
{
    return std::chrono::duration<double>(Clock::now() - start).count();
}

static inline void Pause()
{
#if defined(__x86_64__) || defined(_M_X64)
    _mm_pause();
#elif defined(__aarch64__)
    __asm__ __volatile__("isb");
#endif
}

WorkGraph::~WorkGraph()
{
    {
        std::lock_guard<std::mutex> lock(m_Mutex);
        m_Quit = true;
    }
    m_Wake.notify_all();

    for (std::thread &worker : m_Workers) {
        worker.join();
    }
}

void WorkGraph::begin()
{
    m_Nodes.clear();
    m_Needs.clear();
    m_LastNeed.clear();
    m_PinnedSteps.clear();
}

void WorkGraph::step(bool pinned)
{
    Node node;

    node.pinned = pinned;

    if (pinned) {
        m_PinnedSteps.push_back(static_cast<int>(m_Nodes.size()));
    }

    m_Nodes.push_back(node);
    m_LastNeed.push_back(-1);
}

void WorkGraph::needs(int step)
{
    const int last = static_cast<int>(m_Nodes.size()) - 1;

    if (m_LastNeed[step] == last) {
        return;
    }

    m_LastNeed[step] = last;
    m_Nodes[last].needs++;
    m_Nodes[step].count++;
    m_Needs.emplace_back(last, step);
}

void WorkGraph::end()
{
    const size_t count = m_Nodes.size();
    int total = 0, longest = 0;

    for (Node &node : m_Nodes) {
        node.first = total;
        total += node.count;
        node.count = 0;
    }

    m_Next.resize(total);

    /* How long the way to each step is : they come in their order, so what one needs is known */
    m_Length.assign(count, 0);

    size_t at = 0;

    for (size_t i = 0; i < count; i++) {
        for (; at < m_Needs.size() && m_Needs[at].first == static_cast<int>(i); at++) {
            const int needed = m_Needs[at].second;
            Node &node       = m_Nodes[needed];

            m_Next[node.first + node.count++] = static_cast<int>(i);
            m_Length[i]                       = std::max(m_Length[i], m_Length[needed]);
        }

        if (!m_Nodes[i].pinned) {
            longest = std::max(longest, ++m_Length[i]);
        }
    }

    const int shared = static_cast<int>(count - m_PinnedSteps.size());

    m_Width = longest ? std::max(1, shared / longest) : 1;

    if (count > m_Room) {
        m_Room = count * 2;
        m_Waits.reset(new std::atomic<int>[m_Room]);
        m_Ready.reset(new std::atomic<int>[m_Room]);
    }
    m_Times.resize(kMaxThreads);
}

bool WorkGraph::run(int threads, Work work, void *context)
{
    const int count = static_cast<int>(m_Nodes.size());

    m_Threads = std::clamp(std::min(threads, m_Width), 1, kMaxThreads);

    if (m_Threads == 1) {
        return this->runAlone(work, context);
    }

    /* Two at a time : what makes a thread takes a part of the deadline of this round */
    for (int i = 0; i < 2 && this->made() < m_Threads - 1; i++) {
        m_Workers.emplace_back(&WorkGraph::worker, this, this->made() + 1);
    }
    m_Threads = std::min(m_Threads, this->made() + 1);

    /* Nobody is inside : see the end */
    m_Work       = work;
    m_Context    = context;
    m_NextPinned = 0;
    m_Failed.store(false, std::memory_order_relaxed);
    m_Head.store(0, std::memory_order_relaxed);
    m_Tail.store(0, std::memory_order_relaxed);
    m_Left.store(count, std::memory_order_relaxed);

    for (Time &time : m_Times) {
        time = Time();
    }

    for (int i = 0; i < count; i++) {
        m_Waits[i].store(m_Nodes[i].needs, std::memory_order_relaxed);
        m_Ready[i].store(-1, std::memory_order_relaxed);
    }

    for (int i = 0; i < count; i++) {
        if (!m_Nodes[i].needs && !m_Nodes[i].pinned) {
            this->push(i);
        }
    }

    m_Open.store(true);
    this->wake(m_Tail.load(std::memory_order_relaxed) - 1);

    this->take(0);

    /*
        A worker that wakes up late says it's inside, then finds the round
        closed ; one that found it open is waited for. Both are in the one
        order of the sequentially consistent operations, so none can be in
        what the next round (or plan()) changes.
    */
    m_Open.store(false);
    while (m_Inside.load() != 0) {
        Pause();
    }

    m_Shared = m_Pinned = 0;
    for (const Time &time : m_Times) {
        m_Shared += time.shared;
        m_Pinned += time.pinned;
    }

    return !m_Failed.load(std::memory_order_relaxed);
}

bool WorkGraph::runAlone(Work work, void *context)
{
    const int count  = static_cast<int>(m_Nodes.size());
    const auto start = Clock::now();
    bool done        = true;

    m_Pinned = 0;

    for (int i = 0; done && i < count; i++) {
        if (m_Nodes[i].pinned) {
            const auto from = Clock::now();
            done            = work(context, i, 0);
            m_Pinned += Since(from);
        } else {
            done = work(context, i, 0);
        }
    }

    m_Shared = std::max(0.0, Since(start) - m_Pinned);

    return done;
}

void WorkGraph::worker(int thread)
{
    void *state = m_Hooks.enter ? m_Hooks.enter(m_Hooks.context) : nullptr;

    for (;;) {
        {
            std::unique_lock<std::mutex> lock(m_Mutex);
            m_Wake.wait(lock, [this] { return m_Calls > 0 || m_Quit; });

            if (m_Quit) {
                break;
            }
            m_Calls--;
        }

        m_Inside.fetch_add(1);
        if (m_Open.load()) {
            this->take(thread);
        }
        m_Inside.fetch_sub(1);
    }

    if (m_Hooks.leave) {
        m_Hooks.leave(m_Hooks.context, state);
    }
}

void WorkGraph::take(int thread)
{
    Time &time       = m_Times[thread];
    const bool calls = thread == 0;
    bool working     = false;
    int step         = -1;
    Clock::time_point since;

    /* From the time it had something to do to the time it hasn't */
    auto rest = [&] {
        if (working) {
            time.shared += Since(since);
            working = false;
        }
    };

    for (;;) {
        /* Only this thread can run them, and others may wait for them */
        if (calls && m_NextPinned < static_cast<int>(m_PinnedSteps.size())
            && m_Waits[m_PinnedSteps[m_NextPinned]].load(std::memory_order_acquire) == 0) {
            if (step >= 0) {
                this->push(step);
                this->wake(1);
            }
            step = m_PinnedSteps[m_NextPinned++];
            rest();
        } else if (step < 0) {
            step = this->pop();
        }

        if (step < 0) {
            rest();

            const auto from = Clock::now();
            bool found      = false;

            while (!found && m_Left.load(std::memory_order_acquire) != 0) {
                for (int i = 0; i < 16; i++) {
                    Pause();
                }
                found = m_Head.load(std::memory_order_relaxed) < m_Tail.load(std::memory_order_acquire)
                        || (calls && m_NextPinned < static_cast<int>(m_PinnedSteps.size())
                            && m_Waits[m_PinnedSteps[m_NextPinned]].load(std::memory_order_acquire) == 0);

                if (!found && Clock::now() - from > kPatience) {
                    if (!calls) {
                        return;
                    }
                    /* A worker may need the processor to end its step */
                    std::this_thread::yield();
                }
            }

            if (!found) {
                return;
            }
            continue;
        }

        const bool pinned = m_Nodes[step].pinned;

        if (pinned || !working) {
            since   = Clock::now();
            working = !pinned;
        }

        if (!m_Failed.load(std::memory_order_relaxed) && !m_Work(m_Context, step, thread)) {
            m_Failed.store(true, std::memory_order_relaxed);
        }

        if (pinned) {
            time.pinned += Since(since);
        }

        step = this->finish(step);
    }
}

/* What the step allows : one step to go on with (or -1), the others for who is free */
int WorkGraph::finish(int step)
{
    const Node &node = m_Nodes[step];
    int next         = -1;
    int given        = 0;

    for (int i = node.first; i < node.first + node.count; i++) {
        const int after = m_Next[i];

        if (m_Waits[after].fetch_sub(1, std::memory_order_acq_rel) != 1 || m_Nodes[after].pinned) {
            continue;
        }

        if (next < 0) {
            next = after;
        } else {
            this->push(after);
            given++;
        }
    }

    if (given) {
        this->wake(given);
    }

    /* The last thing it does : the round ends, and what it was in changes, when nothing is left */
    m_Left.fetch_sub(1, std::memory_order_acq_rel);

    return next;
}

void WorkGraph::push(int step)
{
    m_Ready[m_Tail.fetch_add(1, std::memory_order_acq_rel)].store(step, std::memory_order_release);
}

int WorkGraph::pop()
{
    int head = m_Head.load(std::memory_order_relaxed);

    while (head < m_Tail.load(std::memory_order_acquire)) {
        const int step = m_Ready[head].load(std::memory_order_acquire);

        if (step < 0) {
            /* Who took the place writes the step there now */
            return -1;
        }
        if (m_Head.compare_exchange_weak(head, head + 1, std::memory_order_acq_rel)) {
            return step;
        }
    }

    return -1;
}

/* Up to |threads| of the workers that sleep, within what the round was given */
void WorkGraph::wake(int threads)
{
    const int asleep = m_Threads - 1 - m_Inside.load(std::memory_order_relaxed);

    threads = std::min(threads, asleep);
    if (threads <= 0) {
        return;
    }

    {
        std::lock_guard<std::mutex> lock(m_Mutex);
        m_Calls = std::max(m_Calls, threads);
    }

    for (int i = 0; i < threads; i++) {
        m_Wake.notify_one();
    }
}

} // namespace DSP
} // namespace AV
} // namespace Nidium
