/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jsprofiler_h__
#define binding_jsprofiler_h__

#include <atomic>

#include "Binding/ClassMapper.h"

namespace Nidium {
namespace Binding {

/*
    A sampling profiler of the JavaScript of the main thread (require("Profiler")).

    A thread wakes up at each interval and asks the engine to call
    InterruptCallback() at the next interrupt check of the JavaScript that runs
    (a loop, a call). The callback records the stack there. A request that is
    still waiting at the next interval means that no JavaScript ran meanwhile :
    the sample is the garbage collector, a frame of nidium (layout, drawing) or
    the loop waiting (idle).

    Off, it costs nothing : no thread, and no interrupt is ever requested (the
    callback, added once, is then never called).
*/
class JSProfiler : public ClassMapper<JSProfiler>
{
public:
    static void RegisterObject(v8::Isolate *cx);
    static v8::Local<v8::Object> RegisterModule(v8::Isolate *cx);
    static JSFunctionSpec *ListStaticMethods();

    /* Stops the sampler : before the context is destroyed */
    static void Shutdown();

    /* A frame of nidium is running (Frontend::Context::frame()) */
    static void SetInFrame(bool inFrame)
    {
        s_InFrame.store(inFrame, std::memory_order_relaxed);
    }
    static bool IsInFrame();

    /* JavaScript runs on the main thread (the outermost JSAutoEntry) */
    static void SetInJS(v8::Isolate *cx, bool inJS);
    static bool IsInJS();

protected:
    /* start([interval in µs], [{ring: seconds}]) : false if it already runs */
    NIDIUM_DECL_JSCALL_STATIC(start);
    /* stop() : the profile, or null if it wasn't running */
    NIDIUM_DECL_JSCALL_STATIC(stop);
    /* take([since µs]) : the samples after |since|, while it keeps running */
    NIDIUM_DECL_JSCALL_STATIC(take);
    NIDIUM_DECL_JSCALL_STATIC(isRunning);

private:
    static std::atomic<bool> s_InFrame;
    static std::atomic<bool> s_InJS;
    static std::atomic<v8::Isolate *> s_MainCx;
};

} // namespace Binding
} // namespace Nidium

#endif
