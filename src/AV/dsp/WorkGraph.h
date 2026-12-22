/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef av_dsp_workgraph_h__
#define av_dsp_workgraph_h__

#include <atomic>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <thread>
#include <utility>
#include <vector>

namespace Nidium {
namespace AV {
namespace DSP {

/*
    Steps that need the ones before them (the nodes of an audio graph), run
    again and again by one thread or by several.

    A step runs once every step it needs has, on whichever thread is free : a
    thread goes on with what the step it just ran allows (what that step made
    is in its cache), and gives the others what it can't take itself. A step
    that is pinned runs on the thread that calls run(), in the order it was
    given : it belongs to that thread (an engine of JS). What comes out is
    then the same whatever the number of threads.

    Nothing is allocated nor locked for the time of a step. The threads are
    made the first time they are asked for, and sleep between two rounds.

    The plan and the rounds are for one thread at a time.
*/
class WorkGraph
{
public:
    /*
        What a thread is given when it starts and has taken back when it ends
        (the priority of a thread with a deadline). enter() returns what
        leave() is given.
    */
    struct ThreadHooks
    {
        void *(*enter)(void *context)              = nullptr;
        void (*leave)(void *context, void *state)  = nullptr;
        void *context                              = nullptr;
    };

    /* Runs the step on a thread (0 : the one that called run()). False : what follows isn't run */
    using Work = bool (*)(void *context, int step, int thread);

    /* The most threads a round can have, the one that calls included */
    static constexpr int kMaxThreads = 32;

    WorkGraph() = default;
    explicit WorkGraph(const ThreadHooks &hooks) : m_Hooks(hooks) {}
    ~WorkGraph();
    WorkGraph(const WorkGraph &) = delete;
    WorkGraph &operator=(const WorkGraph &) = delete;

    /*
        The plan : each step in an order that is right for one thread, then the
        steps it needs, which came before it (given twice, one counts once).
    */
    void begin();
    void step(bool pinned);
    void needs(int step);
    void end();

    /* One round. False when a step said so */
    bool run(int threads, Work work, void *context);

    /*
        How many threads the plan has work for : the steps that aren't pinned,
        over the longest way through them.
    */
    int width() const
    {
        return m_Width;
    }
    /* How many threads the last round was given, and the seconds they worked, pinned steps apart */
    int threads() const
    {
        return m_Threads;
    }
    double shared() const
    {
        return m_Shared;
    }
    double pinned() const
    {
        return m_Pinned;
    }

    /* The threads that were made */
    int made() const
    {
        return static_cast<int>(m_Workers.size());
    }

private:
    struct Node
    {
        /* How many steps it needs, and the ones that need it (in m_Next) */
        int needs = 0;
        int first = 0, count = 0;
        bool pinned = false;
    };
    /* What each thread worked, on a cache line of its own */
    struct alignas(64) Time
    {
        double shared = 0, pinned = 0;
    };

    bool runAlone(Work work, void *context);
    void worker(int thread);
    /* Runs what is ready until the round ends (or, for a worker, until nothing is for a while) */
    void take(int thread);
    int finish(int step);
    void push(int step);
    int pop();
    void wake(int threads);

    ThreadHooks m_Hooks;
    std::vector<Node> m_Nodes;
    /* The plan as it's given : the step that needs, the step it needs */
    std::vector<std::pair<int, int>> m_Needs;
    /* The longest way to each step, and the last step that needed it */
    std::vector<int> m_Length, m_LastNeed;
    std::vector<int> m_Next;
    size_t m_Room = 0;
    std::vector<int> m_PinnedSteps;
    int m_Width = 1;

    /* The round */
    Work m_Work     = nullptr;
    void *m_Context = nullptr;
    int m_Threads   = 1;
    int m_NextPinned = 0;
    double m_Shared = 0, m_Pinned = 0;
    std::unique_ptr<std::atomic<int>[]> m_Waits;
    std::vector<Time> m_Times;
    std::atomic<bool> m_Failed{ false };

    /*
        The steps that are ready : a step is put there once a round at most,
        so the list has the size of the plan and never wraps.
    */
    std::unique_ptr<std::atomic<int>[]> m_Ready;
    alignas(64) std::atomic<int> m_Head{ 0 };
    alignas(64) std::atomic<int> m_Tail{ 0 };
    alignas(64) std::atomic<int> m_Left{ 0 };

    /* A worker says it's inside before it asks if a round is open : see run() */
    alignas(64) std::atomic<int> m_Inside{ 0 };
    std::atomic<bool> m_Open{ false };

    std::mutex m_Mutex;
    std::condition_variable m_Wake;
    int m_Calls = 0;
    bool m_Quit = false;
    std::vector<std::thread> m_Workers;
};

} // namespace DSP
} // namespace AV
} // namespace Nidium

#endif
