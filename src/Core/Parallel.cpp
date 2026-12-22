/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Core/Parallel.h"

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <cstdlib>
#include <mutex>
#include <thread>

namespace Nidium {
namespace Core {

namespace {

struct Crew
{
    std::mutex lock;
    std::condition_variable wake, idle;
    /* What is to do, null once every part was taken */
    const std::function<void(int)> *work = nullptr;
    std::atomic<int> next                = 0;
    int parts                            = 0;
    /* The threads that may still use |work| */
    int inside     = 0;
    uint64_t round = 0;
    /* Held by the one who has something to do : the others do their work alone */
    std::mutex caller;

    explicit Crew(int others)
    {
        for (int i = 0; i < others; i++) {
            /* They end with the process (Core::Utils::Exit()) */
            std::thread([this]() { this->run(); }).detach();
        }
    }

    void takeParts(const std::function<void(int)> &todo)
    {
        for (int part; (part = next.fetch_add(1)) < parts;) {
            todo(part);
        }
    }

    void run()
    {
        std::unique_lock<std::mutex> hold(lock);
        uint64_t seen = 0;

        for (;;) {
            wake.wait(hold, [&]() { return work && round != seen; });
            seen = round;
            inside++;

            const std::function<void(int)> &todo = *work;

            hold.unlock();
            this->takeParts(todo);
            hold.lock();

            if (--inside == 0) {
                idle.notify_one();
            }
        }
    }
};

} // namespace

int Parallel::Threads()
{
    static const int threads = []() {
        const char *asked = getenv("NIDIUM_FRAME_THREADS");

        return asked ? std::clamp(atoi(asked), 1, 64)
                     : std::clamp(static_cast<int>(std::thread::hardware_concurrency()) / 2, 1, 6);
    }();

    return threads;
}

void Parallel::Run(int parts, const std::function<void(int)> &work)
{
    if (parts > 1 && Threads() > 1) {
        /* Never destroyed : its threads outlive the globals */
        static Crew &crew = *new Crew(Threads() - 1);

        if (crew.caller.try_lock()) {
            {
                std::lock_guard<std::mutex> hold(crew.lock);

                crew.work  = &work;
                crew.parts = parts;
                crew.next  = 0;
                crew.round++;
            }
            crew.wake.notify_all();
            crew.takeParts(work);
            {
                std::unique_lock<std::mutex> hold(crew.lock);

                crew.work = nullptr;
                crew.idle.wait(hold, [&]() { return crew.inside == 0; });
            }
            crew.caller.unlock();

            return;
        }
    }

    for (int part = 0; part < parts; part++) {
        work(part);
    }
}

} // namespace Core
} // namespace Nidium
