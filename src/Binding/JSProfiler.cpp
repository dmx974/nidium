/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSProfiler.h"

#include <time.h>
#include <unistd.h>

#include <algorithm>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#include "Binding/JSApi.h"
#include "Binding/JSGlobal.h"
#include "Binding/JSModules.h"
#include "Binding/JSUtils.h"
#include "Core/Utils.h"

namespace Nidium {
namespace Binding {

std::atomic<bool> JSProfiler::s_InFrame{ false };
std::atomic<bool> JSProfiler::s_InJS{ false };
std::atomic<v8::Isolate *> JSProfiler::s_MainCx{ nullptr };

namespace {

/* The nodes that aren't JavaScript : their frame has the same index */
enum SpecialNode
{
    kNode_Root    = 0,
    kNode_Program = 1,
    kNode_Idle    = 2,
    kNode_GC      = 3,
    kNode_Count
};

const char *const kSpecialNames[kNode_Count]
    = { "(root)", "(program)", "(idle)", "(garbage collector)" };

/* The deepest stack recorded : the oldest frames are dropped */
const uint32_t kMaxFrames = 128;

/*
    The shortest interval the sampler sleeps for, in µs : under it, it waits
    for the time of each sample without sleeping, and a core is busy for as
    long as the profile runs. The timers of Windows (the high resolution ones
    too, see nanosleep() in Port) end a wait on a tick of the clock of the
    system, and the ticks are 0.51 ms apart or a millisecond, depending on what
    else runs : a profile asked at 500 µs had a sample per interval or one
    every two, for a whole run, one run in three. Waking up earlier to get the
    tick before fixes the first case, nothing fixes the second. The profiler of
    V8 does the same there for the same reason (its precise sampling).
*/
#ifdef _WIN32
const int64_t kShortestSleep = 1000;
#else
const int64_t kShortestSleep = 0;
#endif

/*
    Between two readings of the clock, while the sampler waits without sleeping :
    the other threads that are ready run first (the sample is then late). Not
    on macOS, where a thread that yields while its processor has something else
    to run is given the lowest priority for a while (sched_yield() depresses
    it, for up to a quantum) : on the runners of the CI a sampler that yielded
    took 16 samples in 200 ms, less than when it slept.
*/
inline void WaitAwake()
{
#ifndef __APPLE__
    std::this_thread::yield();
#endif
}

/* The clock of performance.now(), in µs : the frames of nidium use it too */
int64_t NowMicroseconds()
{
    static const uint64_t origin
        = static_cast<uint64_t>(JSGlobal::TimeOriginMs() * 1e6 + 0.5);

    return static_cast<int64_t>(Core::Utils::GetTick() - origin) / 1000;
}

struct Frame
{
    std::string name;
    std::string url;
    uint32_t line;
    uint32_t column;
};

struct Sample
{
    int node;
    int64_t time;
};

/*
    One profile at a time, of the main context. What the two threads share is
    under |lock| : the request waiting for the callback, and the samples (always
    added in the order of their time : the callback keeps the lock while it
    captures the stack). The frames and the nodes are only used by the main thread.
*/
struct Session
{
    v8::Isolate *cx = nullptr;
    int64_t interval = 1000;
    int64_t startTime = 0;
    /* Only the samples of the last |ring| µs are kept (0 : all of them) */
    int64_t ring = 0;
    /* Some went out of the ring : what is kept starts after |startTime| (under |lock|) */
    bool dropped = false;

    std::thread thread;
    std::atomic<bool> running{ false };
    std::atomic<bool> inGC{ false };

    std::mutex lock;
    /* An interrupt was requested and the callback didn't run yet */
    bool pending = false;
    /* The times of the samples that the callback will take */
    std::vector<int64_t> pendingTimes;
    std::deque<Sample> samples;

    std::vector<Frame> frames;
    std::unordered_map<uint64_t, int> frameIds;
    std::vector<int> parents;
    std::vector<int> nodeFrames;
    std::unordered_map<uint64_t, int> nodeIds;
};

Session *g_Session = nullptr;

/* Under the lock */
void AddSample(Session *s, int node, int64_t time)
{
    s->samples.push_back({ node, time });
    if (s->ring) {
        while (!s->samples.empty() && s->samples.front().time < time - s->ring) {
            s->samples.pop_front();
            s->dropped = true;
        }
    }
}

int NodeFor(Session *s, int parent, int frame)
{
    uint64_t key = (uint64_t(uint32_t(parent)) << 32) | uint32_t(frame);
    auto it = s->nodeIds.find(key);
    if (it != s->nodeIds.end()) {
        return it->second;
    }

    int id = static_cast<int>(s->parents.size());
    s->parents.push_back(parent);
    s->nodeFrames.push_back(frame);
    s->nodeIds.emplace(key, id);

    return id;
}

std::string StringOf(v8::Isolate *cx, v8::Local<v8::String> str)
{
    if (str.IsEmpty()) {
        return std::string();
    }
    JSAutoByteString bytes;
    if (!bytes.encodeUtf8(cx, str)) {
        return std::string();
    }
    return std::string(bytes.ptr());
}

/* The frame of a stack frame, known by its source, line and column (converted once) */
int FrameFor(Session *s, v8::Isolate *cx, v8::Local<v8::StackFrame> saved)
{
    uint32_t sourceId = static_cast<uint32_t>(saved->GetScriptId());
    uint32_t line     = static_cast<uint32_t>(std::max(saved->GetLineNumber(), 0));
    uint32_t col      = static_cast<uint32_t>(std::max(saved->GetColumn(), 0));

    /* 20 bits of line, 12 of column are enough to tell the places apart */
    uint64_t key = (uint64_t(sourceId) << 32) | ((line & 0xFFFFF) << 12)
                   | (col & 0xFFF);

    auto it = s->frameIds.find(key);
    if (it != s->frameIds.end()) {
        return it->second;
    }

    v8::Local<v8::String> name = saved->GetFunctionName();
    v8::Local<v8::String> url  = saved->GetScriptName();

    int id = static_cast<int>(s->frames.size());
    s->frames.push_back({ StringOf(cx, name), StringOf(cx, url), line, col });
    s->frameIds.emplace(key, id);

    return id;
}

/* The node of the current stack of the main thread */
int CaptureNode(Session *s, v8::Isolate *cx)
{
    v8::HandleScope scope(cx);
    v8::Local<v8::StackTrace> stack
        = v8::StackTrace::CurrentStackTrace(cx, static_cast<int>(kMaxFrames));

    if (stack.IsEmpty()) {
        return kNode_Program;
    }

    /* The youngest frame first */
    int frames[kMaxFrames];
    uint32_t count = 0;
    int total      = stack->GetFrameCount();

    for (int i = 0; i < total && count < kMaxFrames; i++) {
        v8::Local<v8::StackFrame> frame = stack->GetFrame(cx, static_cast<uint32_t>(i));
        if (frame.IsEmpty()) {
            break;
        }
        frames[count++] = FrameFor(s, cx, frame);
    }

    if (count == 0) {
        return kNode_Program;
    }

    int node = kNode_Root;
    while (count > 0) {
        node = NodeFor(s, node, frames[--count]);
    }

    return node;
}

/* Asked by the sampler thread (Isolate::RequestInterrupt()), run by the thread of the isolate */
void InterruptCallback(v8::Isolate *cx, void *)
{
    Session *s = g_Session;
    if (!s || !s->running.load() || cx != s->cx) {
        return;
    }

    std::lock_guard<std::mutex> guard(s->lock);
    if (!s->pending) {
        return;
    }
    s->pending = false;

    if (!s->pendingTimes.empty()) {
        int node = CaptureNode(s, cx);
        for (int64_t time : s->pendingTimes) {
            AddSample(s, node, time);
        }
        s->pendingTimes.clear();
    }
}

/*
    The collector : every pause is between the two callbacks (V8 has no slice
    callback, the steps of an incremental marking aren't told)
*/
void GCStart(v8::Isolate *cx, v8::GCType, v8::GCCallbackFlags)
{
    Session *s = g_Session;
    if (s) {
        s->inGC.store(true);
    }
}

void GCEnd(v8::Isolate *cx, v8::GCType, v8::GCCallbackFlags)
{
    Session *s = g_Session;
    if (s) {
        s->inGC.store(false);
    }
}

int OutsideNode(Session *s)
{
    if (s->inGC.load()) {
        return kNode_GC;
    }
    return JSProfiler::IsInFrame() ? kNode_Program : kNode_Idle;
}

/*
    At each interval : outside of JavaScript, the sample is taken at once.
    In JavaScript, an interrupt is requested, and the callback takes the sample
    at the next check of the engine (a loop, a call). A request that waits
    longer (a long native call made by the JavaScript) gets the samples of the
    next intervals too, taken from the same stack. If the JavaScript ended
    before the callback ran, they go to "(program)".
*/
void SamplerThread(Session *s)
{
    int64_t next = NowMicroseconds();
    /*
        How late the last sleep of a sampler ended, in µs, kept from a profile to
        the next. A sleep that ends more than an interval late skips samples : a
        virtual machine does that at any interval (1 ms asked lasts 7 on the macOS
        runners of the CI : a sample in seven), and Windows now and then at a
        millisecond. The sampler then waits without sleeping, as it does under
        kShortestSleep, and tries a sleep again once the samples it would lose are
        a sixteenth of the ones taken since, at most.
    */
    static std::atomic<int64_t> s_Late{ 0 };
    int64_t awake = 16 * (s_Late.load() / s->interval);

    while (s->running.load()) {
        next += s->interval;
        int64_t now = NowMicroseconds();
        if (next <= now) {
            /*
                Late (the timers of the system are coarser than the interval, or
                this thread wasn't scheduled) : the ticks missed are skipped, two
                samples never have the same time
            */
            next = now + s->interval;
        }

        if (s->interval < kShortestSleep || awake > 0) {
            if (awake > 0) {
                awake--;
            }
            while (NowMicroseconds() < next && s->running.load()) {
                WaitAwake();
            }
            now = NowMicroseconds();
        } else {
            struct timespec ts;
            int64_t wait = next - now;
            ts.tv_sec    = static_cast<time_t>(wait / 1000000);
            ts.tv_nsec   = static_cast<long>((wait % 1000000) * 1000);
            nanosleep(&ts, nullptr);

            now = NowMicroseconds();

            int64_t late = std::max<int64_t>(now - next, 0);
            s_Late.store(late);
            if (late >= s->interval) {
                awake = std::max<int64_t>(64, 16 * (late / s->interval));
            }
        }

        if (!s->running.load()) {
            break;
        }

        bool inJS    = JSProfiler::IsInJS();
        bool request = false;
        {
            std::lock_guard<std::mutex> guard(s->lock);
            if (s->pending) {
                if (inJS) {
                    s->pendingTimes.push_back(now);
                } else {
                    for (int64_t time : s->pendingTimes) {
                        AddSample(s, kNode_Program, time);
                    }
                    s->pendingTimes.clear();
                    AddSample(s, OutsideNode(s), now);
                }
            } else if (!inJS) {
                AddSample(s, OutsideNode(s), now);
            } else {
                s->pending = true;
                s->pendingTimes.push_back(now);
                request = true;
            }
        }

        if (request) {
            s->cx->RequestInterrupt(InterruptCallback, nullptr);
        }
    }
}

/* Ends the session : the thread is joined, the callbacks forget it */
Session *EndSession()
{
    Session *s = g_Session;
    if (!s) {
        return nullptr;
    }

    s->running.store(false);
    if (s->thread.joinable()) {
        s->thread.join();
    }

    s->cx->RemoveGCPrologueCallback(GCStart);
    s->cx->RemoveGCEpilogueCallback(GCEnd);
    g_Session = nullptr;

    return s;
}

bool SetArray(v8::Isolate *cx, v8::Local<v8::Object> obj, const char *name, const std::vector<double> &values)
{
    v8::Local<v8::Object> array = JSUtils::NewArray(cx, static_cast<uint32_t>(values.size()));
    if (array.IsEmpty()) {
        return false;
    }
    for (size_t i = 0; i < values.size(); i++) {
        if (!JSUtils::DefineElement(cx, array, static_cast<uint32_t>(i),
                                   v8::Number::New(cx, values[i]))) {
            return false;
        }
    }
    v8::Local<v8::Value> val = array;
    return JSUtils::SetProperty(cx, obj, name, val);
}

bool SetString(v8::Isolate *cx, v8::Local<v8::Object> obj, const char *name, const std::string &str)
{
    v8::Local<v8::String> jstr = JSUtils::NewString(cx, str.data(), str.size());
    if (jstr.IsEmpty()) {
        return false;
    }
    v8::Local<v8::Value> val = v8::Local<v8::Value>(jstr);
    return JSUtils::SetProperty(cx, obj, name, val);
}

bool SetNumber(v8::Isolate *cx, v8::Local<v8::Object> obj, const char *name, double value)
{
    v8::Local<v8::Value> val = v8::Number::New(cx, value);
    return JSUtils::SetProperty(cx, obj, name, val);
}

/*
    {startTime, endTime, interval (µs), frames: [{functionName, url, lineNumber,
    columnNumber}] (from 1, where the frame was), parents: [node -> parent node],
    nodeFrames: [node -> frame], samples: [node], timestamps: [µs]}. The node 0 is
    the root, the frames 0 to 3 "(root)", "(program)", "(idle)" and "(garbage collector)".
*/
v8::Local<v8::Object> ProfileObject(v8::Isolate *cx,
                        Session *s,
                        const std::vector<Sample> &taken,
                        int64_t startTime,
                        int64_t endTime)
{
    v8::Local<v8::Object> profile = JSUtils::NewObject(cx);
    if (profile.IsEmpty()) {
        return v8::Local<v8::Object>();
    }

    v8::Local<v8::Object> frames = JSUtils::NewArray(cx, static_cast<uint32_t>(s->frames.size()));
    if (frames.IsEmpty()) {
        return v8::Local<v8::Object>();
    }
    for (size_t i = 0; i < s->frames.size(); i++) {
        v8::Local<v8::Object> f = JSUtils::NewObject(cx);
        const Frame &frame = s->frames[i];
        if (f.IsEmpty() || !SetString(cx, f, "functionName", frame.name)
            || !SetString(cx, f, "url", frame.url)
            || !SetNumber(cx, f, "lineNumber", frame.line)
            || !SetNumber(cx, f, "columnNumber", frame.column)
            || !JSUtils::DefineElement(cx, frames, static_cast<uint32_t>(i), f)) {
            return v8::Local<v8::Object>();
        }
    }
    v8::Local<v8::Value> framesVal = frames;

    std::vector<double> parents(s->parents.begin(), s->parents.end());
    std::vector<double> nodeFrames(s->nodeFrames.begin(), s->nodeFrames.end());
    std::vector<double> samples, timestamps;
    samples.reserve(taken.size());
    timestamps.reserve(taken.size());
    for (const Sample &sample : taken) {
        samples.push_back(sample.node);
        timestamps.push_back(static_cast<double>(sample.time));
    }

    if (!SetNumber(cx, profile, "startTime", static_cast<double>(startTime))
        || !SetNumber(cx, profile, "endTime", static_cast<double>(endTime))
        || !SetNumber(cx, profile, "interval", static_cast<double>(s->interval))
        || !JSUtils::SetProperty(cx, profile, "frames", framesVal)
        || !SetArray(cx, profile, "parents", parents)
        || !SetArray(cx, profile, "nodeFrames", nodeFrames)
        || !SetArray(cx, profile, "samples", samples)
        || !SetArray(cx, profile, "timestamps", timestamps)) {
        return v8::Local<v8::Object>();
    }

    return profile;
}

} // namespace

bool JSProfiler::IsInFrame()
{
    return s_InFrame.load(std::memory_order_relaxed);
}

void JSProfiler::SetInJS(v8::Isolate *cx, bool inJS)
{
    if (cx == s_MainCx.load(std::memory_order_relaxed)) {
        s_InJS.store(inJS, std::memory_order_relaxed);
    }
}

bool JSProfiler::IsInJS()
{
    return s_InJS.load(std::memory_order_relaxed);
}

bool JSProfiler::JSStatic_start(v8::Isolate *cx, JSCallArgs &args)
{
    double interval = 1000;
    if (args.length() > 0 && !args[0]->IsUndefined() && !JSUtils::ToNumber(cx, args[0], &interval)) {
        return false;
    }
    /* From 100 µs to 1 s */
    interval = std::max(100.0, std::min(1000000.0, interval));

    /* {ring: seconds} : only the last seconds are kept, take() reads them */
    double ring = 0;
    if (args.length() > 1 && args[1]->IsObject()) {
        v8::Local<v8::Object> options = args[1].As<v8::Object>();
        v8::Local<v8::Value> val;
        if (!JSUtils::GetProperty(cx, options, "ring", &val)) {
            return false;
        }
        if (!val->IsUndefined() && !JSUtils::ToNumber(cx, val, &ring)) {
            return false;
        }
        ring = std::max(0.0, std::min(3600.0, ring));
    }

    if (g_Session) {
        args.rval().setBoolean(false);
        return true;
    }

    if (cx != s_MainCx.load()) {
        JSUtils::ReportError(cx, "Only the main thread can be profiled");
        return false;
    }

    Session *s   = new Session();
    s->cx        = cx;
    s->interval  = static_cast<int64_t>(interval);
    s->startTime = NowMicroseconds();
    s->ring      = static_cast<int64_t>(ring * 1e6);

    for (int i = 0; i < kNode_Count; i++) {
        s->frames.push_back({ kSpecialNames[i], "", 0, 0 });
        if (i == kNode_Root) {
            s->parents.push_back(-1);
            s->nodeFrames.push_back(kNode_Root);
        } else {
            NodeFor(s, kNode_Root, i);
        }
    }

    cx->AddGCPrologueCallback(GCStart);
    cx->AddGCEpilogueCallback(GCEnd);
    s->running.store(true);
    g_Session = s;
    s->thread = std::thread(SamplerThread, s);

    args.rval().setBoolean(true);
    return true;
}

bool JSProfiler::JSStatic_stop(v8::Isolate *cx, JSCallArgs &args)
{
    if (!g_Session || g_Session->cx != cx) {
        args.rval().setNull();
        return true;
    }

    int64_t endTime = NowMicroseconds();
    Session *s      = EndSession();

    /* The samples the callback didn't take yet : the JavaScript ran until here */
    if (!s->pendingTimes.empty()) {
        int node = CaptureNode(s, cx);
        for (int64_t time : s->pendingTimes) {
            AddSample(s, node, time);
        }
        s->pendingTimes.clear();
    }

    std::vector<Sample> taken(s->samples.begin(), s->samples.end());
    /*
        The profile starts when it was asked, however late its first sample came
        (the first sleep of the sampler, on a machine whose sleeps are late), unless
        the samples kept aren't the first ones
    */
    int64_t startTime = s->startTime;
    if (s->dropped && !taken.empty()) {
        startTime = std::max(startTime, taken.front().time - s->interval);
    }

    v8::Local<v8::Object> profile = ProfileObject(cx, s, taken, startTime, endTime);
    delete s;

    if (profile.IsEmpty()) {
        return false;
    }

    args.rval().setObject(profile);
    return true;
}

bool JSProfiler::JSStatic_take(v8::Isolate *cx, JSCallArgs &args)
{
    Session *s = g_Session;
    if (!s || s->cx != cx) {
        args.rval().setNull();
        return true;
    }

    double since = 0;
    if (args.length() > 0 && !args[0]->IsUndefined() && !JSUtils::ToNumber(cx, args[0], &since)) {
        return false;
    }

    int64_t endTime = NowMicroseconds();
    std::vector<Sample> taken;
    int64_t first;
    {
        std::lock_guard<std::mutex> guard(s->lock);
        auto it = std::upper_bound(s->samples.begin(), s->samples.end(), static_cast<int64_t>(since),
                                   [](int64_t t, const Sample &sample) { return t < sample.time; });
        taken.assign(it, s->samples.end());
        if (s->samples.empty()) {
            first = endTime;
        } else {
            first = s->dropped ? s->samples.front().time - s->interval
                               : s->startTime;
        }
    }

    int64_t startTime = std::max({ static_cast<int64_t>(since), s->startTime, first });

    v8::Local<v8::Object> profile = ProfileObject(cx, s, taken, startTime, endTime);
    if (profile.IsEmpty()) {
        return false;
    }

    args.rval().setObject(profile);
    return true;
}

bool JSProfiler::JSStatic_isRunning(v8::Isolate *cx, JSCallArgs &args)
{
    args.rval().setBoolean(g_Session != nullptr);
    return true;
}

void JSProfiler::Shutdown()
{
    delete EndSession();
    s_MainCx.store(nullptr);
    s_InJS.store(false);
}

JSFunctionSpec *JSProfiler::ListStaticMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN_STATIC(JSProfiler, start, 0),
        CLASSMAPPER_FN_STATIC(JSProfiler, stop, 0),
        CLASSMAPPER_FN_STATIC(JSProfiler, take, 0),
        CLASSMAPPER_FN_STATIC(JSProfiler, isRunning, 0),
        JS_FS_END
    };

    return funcs;
}

void JSProfiler::RegisterObject(v8::Isolate *cx)
{
    /* Only the main context registers its global objects (NidiumJS) */
    s_MainCx.store(cx);
    JSModules::RegisterEmbedded("Profiler", JSProfiler::RegisterModule);
}

v8::Local<v8::Object> JSProfiler::RegisterModule(v8::Isolate *cx)
{
    v8::Local<v8::Object> profiler = JSProfiler::ExposeObject(cx, "Profiler");

    return profiler;
}

} // namespace Binding
} // namespace Nidium
