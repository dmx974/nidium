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

#include <js/SavedFrameAPI.h>
#include <js/Stack.h>

namespace Nidium {
namespace Binding {

std::atomic<bool> JSProfiler::s_InFrame{ false };
std::atomic<bool> JSProfiler::s_InJS{ false };
std::atomic<JSContext *> JSProfiler::s_MainCx{ nullptr };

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
    JSContext *cx = nullptr;
    int64_t interval = 1000;
    int64_t startTime = 0;
    /* Only the samples of the last |ring| µs are kept (0 : all of them) */
    int64_t ring = 0;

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
        }
    }
}
/* The context that has the interrupt callback (it can't be removed) */
JSContext *g_CallbackCx = nullptr;
/*
    SliceCallback() is in the chain of the GC slice callbacks of the main
    context while a session runs, and after it when another callback was
    chained over it (it then only forwards)
*/
bool g_SliceInstalled                   = false;
JS::GCSliceCallback g_PrevSliceCallback = nullptr;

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

std::string StringOf(JSContext *cx, JS::HandleString str)
{
    if (!str) {
        return std::string();
    }
    JSAutoByteString bytes;
    if (!bytes.encodeUtf8(cx, str)) {
        JS_ClearPendingException(cx);
        return std::string();
    }
    return std::string(bytes.ptr());
}

/* The frame of a SavedFrame, known by its source, line and column (converted once) */
int FrameFor(Session *s, JSContext *cx, JS::HandleObject saved)
{
    uint32_t sourceId = 0, line = 0;
    JS::TaggedColumnNumberOneOrigin column;

    JS::GetSavedFrameSourceId(cx, nullptr, saved, &sourceId,
                              JS::SavedFrameSelfHosted::Exclude);
    JS::GetSavedFrameLine(cx, nullptr, saved, &line,
                          JS::SavedFrameSelfHosted::Exclude);
    JS::GetSavedFrameColumn(cx, nullptr, saved, &column,
                            JS::SavedFrameSelfHosted::Exclude);

    uint32_t col = column.oneOriginValue();
    /* 20 bits of line, 12 of column are enough to tell the places apart */
    uint64_t key = (uint64_t(sourceId) << 32) | ((line & 0xFFFFF) << 12)
                   | (col & 0xFFF);

    auto it = s->frameIds.find(key);
    if (it != s->frameIds.end()) {
        return it->second;
    }

    JS::RootedString name(cx), url(cx);
    JS::GetSavedFrameFunctionDisplayName(cx, nullptr, saved, &name,
                                         JS::SavedFrameSelfHosted::Exclude);
    JS::GetSavedFrameSource(cx, nullptr, saved, &url,
                            JS::SavedFrameSelfHosted::Exclude);

    int id = static_cast<int>(s->frames.size());
    s->frames.push_back({ StringOf(cx, name), StringOf(cx, url), line, col });
    s->frameIds.emplace(key, id);

    return id;
}

/* The node of the current stack of the main thread */
int CaptureNode(Session *s, JSContext *cx)
{
    JS::RootedObject stack(cx);

    if (!JS::CaptureCurrentStack(cx, &stack,
                                 JS::StackCapture(JS::MaxFrames(kMaxFrames)))) {
        JS_ClearPendingException(cx);
        return kNode_Program;
    }

    /* The youngest frame first */
    int frames[kMaxFrames];
    uint32_t count = 0;
    JS::RootedObject frame(cx, stack);
    JS::RootedObject parent(cx);

    while (frame && count < kMaxFrames) {
        frames[count++] = FrameFor(s, cx, frame);
        if (JS::GetSavedFrameParent(cx, nullptr, frame, &parent,
                                    JS::SavedFrameSelfHosted::Exclude)
            != JS::SavedFrameResult::Ok) {
            break;
        }
        frame = parent;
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

bool InterruptCallback(JSContext *cx)
{
    Session *s = g_Session;
    if (!s || !s->running.load() || cx != s->cx) {
        return true;
    }

    std::lock_guard<std::mutex> guard(s->lock);
    if (!s->pending) {
        return true;
    }
    s->pending = false;

    if (!s->pendingTimes.empty()) {
        int node = CaptureNode(s, cx);
        for (int64_t time : s->pendingTimes) {
            AddSample(s, node, time);
        }
        s->pendingTimes.clear();
    }

    return true;
}

void SliceCallback(JSContext *cx, JS::GCProgress progress, const JS::GCDescription &desc)
{
    Session *s = g_Session;
    if (s) {
        if (progress == JS::GC_SLICE_BEGIN) {
            s->inGC.store(true);
        } else if (progress == JS::GC_SLICE_END) {
            s->inGC.store(false);
        }
    }

    if (g_PrevSliceCallback) {
        g_PrevSliceCallback(cx, progress, desc);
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

        struct timespec ts;
        int64_t wait = next - now;
        ts.tv_sec    = static_cast<time_t>(wait / 1000000);
        ts.tv_nsec   = static_cast<long>((wait % 1000000) * 1000);
        nanosleep(&ts, nullptr);
        now = NowMicroseconds();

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
            JS_RequestInterruptCallback(s->cx);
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

    /*
        Another callback chained over this one (the frame records install theirs
        at the first frame) : this one stays in the chain, and only forwards
    */
    if (g_SliceInstalled) {
        JS::GCSliceCallback current = JS::SetGCSliceCallback(s->cx, g_PrevSliceCallback);
        if (current != SliceCallback) {
            JS::SetGCSliceCallback(s->cx, current);
        } else {
            g_SliceInstalled    = false;
            g_PrevSliceCallback = nullptr;
        }
    }
    g_Session = nullptr;

    return s;
}

bool SetArray(JSContext *cx, JS::HandleObject obj, const char *name, const std::vector<double> &values)
{
    JS::RootedObject array(cx, JS::NewArrayObject(cx, values.size()));
    if (!array) {
        return false;
    }
    for (size_t i = 0; i < values.size(); i++) {
        if (!JS_DefineElement(cx, array, static_cast<uint32_t>(i), values[i], JSPROP_ENUMERATE)) {
            return false;
        }
    }
    JS::RootedValue val(cx, JS::ObjectValue(*array));
    return JS_SetProperty(cx, obj, name, val);
}

bool SetString(JSContext *cx, JS::HandleObject obj, const char *name, const std::string &str)
{
    JS::RootedString jstr(cx, JS_NewStringCopyUTF8N(cx, JS::UTF8Chars(str.data(), str.size())));
    if (!jstr) {
        return false;
    }
    JS::RootedValue val(cx, JS::StringValue(jstr));
    return JS_SetProperty(cx, obj, name, val);
}

bool SetNumber(JSContext *cx, JS::HandleObject obj, const char *name, double value)
{
    JS::RootedValue val(cx, JS::NumberValue(value));
    return JS_SetProperty(cx, obj, name, val);
}

/*
    {startTime, endTime, interval (µs), frames: [{functionName, url, lineNumber,
    columnNumber}] (from 1, where the frame was), parents: [node -> parent node],
    nodeFrames: [node -> frame], samples: [node], timestamps: [µs]}. The node 0 is
    the root, the frames 0 to 3 "(root)", "(program)", "(idle)" and "(garbage collector)".
*/
JSObject *ProfileObject(JSContext *cx,
                        Session *s,
                        const std::vector<Sample> &taken,
                        int64_t startTime,
                        int64_t endTime)
{
    JS::RootedObject profile(cx, JS_NewPlainObject(cx));
    if (!profile) {
        return nullptr;
    }

    JS::RootedObject frames(cx, JS::NewArrayObject(cx, s->frames.size()));
    if (!frames) {
        return nullptr;
    }
    for (size_t i = 0; i < s->frames.size(); i++) {
        JS::RootedObject f(cx, JS_NewPlainObject(cx));
        const Frame &frame = s->frames[i];
        if (!f || !SetString(cx, f, "functionName", frame.name)
            || !SetString(cx, f, "url", frame.url)
            || !SetNumber(cx, f, "lineNumber", frame.line)
            || !SetNumber(cx, f, "columnNumber", frame.column)
            || !JS_DefineElement(cx, frames, static_cast<uint32_t>(i), f, JSPROP_ENUMERATE)) {
            return nullptr;
        }
    }
    JS::RootedValue framesVal(cx, JS::ObjectValue(*frames));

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
        || !JS_SetProperty(cx, profile, "frames", framesVal)
        || !SetArray(cx, profile, "parents", parents)
        || !SetArray(cx, profile, "nodeFrames", nodeFrames)
        || !SetArray(cx, profile, "samples", samples)
        || !SetArray(cx, profile, "timestamps", timestamps)) {
        return nullptr;
    }

    return profile;
}

} // namespace

bool JSProfiler::IsInFrame()
{
    return s_InFrame.load(std::memory_order_relaxed);
}

void JSProfiler::SetInJS(JSContext *cx, bool inJS)
{
    if (cx == s_MainCx.load(std::memory_order_relaxed)) {
        s_InJS.store(inJS, std::memory_order_relaxed);
    }
}

bool JSProfiler::IsInJS()
{
    return s_InJS.load(std::memory_order_relaxed);
}

bool JSProfiler::JSStatic_start(JSContext *cx, JS::CallArgs &args)
{
    double interval = 1000;
    if (args.length() > 0 && !args[0].isUndefined() && !JS::ToNumber(cx, args[0], &interval)) {
        return false;
    }
    /* From 100 µs to 1 s */
    interval = std::max(100.0, std::min(1000000.0, interval));

    /* {ring: seconds} : only the last seconds are kept, take() reads them */
    double ring = 0;
    if (args.length() > 1 && args[1].isObject()) {
        JS::RootedObject options(cx, &args[1].toObject());
        JS::RootedValue val(cx);
        if (!JS_GetProperty(cx, options, "ring", &val)) {
            return false;
        }
        if (!val.isUndefined() && !JS::ToNumber(cx, val, &ring)) {
            return false;
        }
        ring = std::max(0.0, std::min(3600.0, ring));
    }

    if (g_Session) {
        args.rval().setBoolean(false);
        return true;
    }

    if (cx != s_MainCx.load()) {
        JS_ReportErrorUTF8(cx, "Only the main thread can be profiled");
        return false;
    }

    if (g_CallbackCx != cx) {
        if (!JS_AddInterruptCallback(cx, InterruptCallback)) {
            JS_ReportErrorUTF8(cx, "Can't add the interrupt callback of the profiler");
            return false;
        }
        g_CallbackCx = cx;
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

    if (!g_SliceInstalled) {
        g_PrevSliceCallback = JS::SetGCSliceCallback(cx, SliceCallback);
        g_SliceInstalled    = true;
    }
    s->running.store(true);
    g_Session = s;
    s->thread = std::thread(SamplerThread, s);

    args.rval().setBoolean(true);
    return true;
}

bool JSProfiler::JSStatic_stop(JSContext *cx, JS::CallArgs &args)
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
    int64_t startTime = s->startTime;
    if (s->ring && !taken.empty()) {
        startTime = std::max(startTime, taken.front().time - s->interval);
    }

    JS::RootedObject profile(cx, ProfileObject(cx, s, taken, startTime, endTime));
    delete s;

    if (!profile) {
        return false;
    }

    args.rval().setObject(*profile);
    return true;
}

bool JSProfiler::JSStatic_take(JSContext *cx, JS::CallArgs &args)
{
    Session *s = g_Session;
    if (!s || s->cx != cx) {
        args.rval().setNull();
        return true;
    }

    double since = 0;
    if (args.length() > 0 && !args[0].isUndefined() && !JS::ToNumber(cx, args[0], &since)) {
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
        first = s->samples.empty() ? endTime : s->samples.front().time - s->interval;
    }

    int64_t startTime = std::max({ static_cast<int64_t>(since), s->startTime, first });

    JS::RootedObject profile(cx, ProfileObject(cx, s, taken, startTime, endTime));
    if (!profile) {
        return false;
    }

    args.rval().setObject(*profile);
    return true;
}

bool JSProfiler::JSStatic_isRunning(JSContext *cx, JS::CallArgs &args)
{
    args.rval().setBoolean(g_Session != nullptr);
    return true;
}

void JSProfiler::Shutdown()
{
    delete EndSession();
    g_CallbackCx        = nullptr;
    g_SliceInstalled    = false;
    g_PrevSliceCallback = nullptr;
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

void JSProfiler::RegisterObject(JSContext *cx)
{
    /* Only the main context registers its global objects (NidiumJS) */
    s_MainCx.store(cx);
    JSModules::RegisterEmbedded("Profiler", JSProfiler::RegisterModule);
}

JSObject *JSProfiler::RegisterModule(JSContext *cx)
{
    JS::RootedObject profiler(cx, JSProfiler::ExposeObject(cx, "Profiler"));

    return profiler;
}

} // namespace Binding
} // namespace Nidium
