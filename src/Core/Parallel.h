/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef core_parallel_h__
#define core_parallel_h__

#include <functional>

namespace Nidium {
namespace Core {

/*
    Work that is cut in parts which don't depend on each other, and that must be over before anything else is done :
    the long lists of a frame. The parts are run by this thread and by a few others, which only exist once something
    was given to them and sleep in between.

    What |work| does must be good for any thread : no JS, no OpenGL, nothing that another part writes.
*/
class Parallel
{
public:
    /* How many threads share the work, this one included. NIDIUM_FRAME_THREADS=<n> says another number */
    static int Threads();

    /* Calls work(0) to work(parts - 1), returns once all of them did */
    static void Run(int parts, const std::function<void(int)> &work);
};

} // namespace Core
} // namespace Nidium

#endif
