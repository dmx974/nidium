/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSDocument.h"

#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include <ctype.h>

#include <cmath>

#include "include/core/SkData.h"
#include "include/core/SkTypeface.h"

#include "Binding/JSUtils.h"
#include "Binding/JSGlobal.h"

#include "Frontend/NML.h"
#include "Graphics/CanvasHandler.h"
#include "Graphics/Image.h"
#include "Graphics/Paragraph.h"
#include "Graphics/SkiaContext.h"
#include "Binding/JSCanvas.h"
#include "Binding/JSCanvas2DContext.h"
#include "Graphics/Canvas3DContext.h"
#include "Binding/JSImageData.h"

using Nidium::Core::Path;
using Nidium::Core::Hash;
using Nidium::Core::PtrAutoDelete;
using Nidium::IO::Stream;
using Nidium::Graphics::Image;
using Nidium::Graphics::CanvasHandler;
using Nidium::Graphics::SkiaContext;
using Nidium::Frontend::Context;
using Nidium::Frontend::NML;
using Nidium::Interface::UIInterface;


namespace Nidium {
namespace Binding {


bool JSDocument::m_ShowFPS = false;


struct _nidium_document_restart_async
{
    UIInterface *ui;
    char *location;
};


static int nidium_document_restart(void *param)
{
    struct _nidium_document_restart_async *ndra
        = (struct _nidium_document_restart_async *)param;

    ndra->ui->replaceApplication(ndra->location);

    free(ndra->location);
    free(ndra);

    return 0;
}


bool JSDocument::JS_run(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> location;
    if (!ConvertArgs(cx, args, 1, &location)) {
        return false;
    }

    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();
    JSAutoByteString locationstr(cx, location);

    struct _nidium_document_restart_async *ndra
        = (struct _nidium_document_restart_async *)malloc(sizeof(*ndra));

    ndra->location = strdup(locationstr.ptr());
    ndra->ui       = NUI;

    nl_global *net = NidiumJS::GetObject(cx)->m_Net;
    timer_dispatch_async(nidium_document_restart, ndra);

    return true;
}

static int nidium_document_back(void *param)
{
    static_cast<UIInterface *>(param)->backToApplication();

    return 0;
}

bool JSDocument::JS_canGoBack(v8::Isolate *cx)
{
    return Context::GetObject<Frontend::Context>(cx)->getUI()->hasPreviousApplication();
}

bool JSDocument::JS_back(v8::Isolate *cx)
{
    if (!this->JS_canGoBack(cx)) {
        return false;
    }

    nl_global *net = NidiumJS::GetObject(cx)->m_Net;
    timer_dispatch_async(nidium_document_back, Context::GetObject<Frontend::Context>(cx)->getUI());

    return true;
}

bool JSDocument::JS_parseNML(v8::Isolate *cx, JSCallArgs &args)
{

    v8::Local<v8::String> str;
    if (!ConvertArgs(cx, args, 1, &str)) {
        return false;
    }

    JSAutoByteString cstr;
    cstr.encodeUtf8(cx, str);

    v8::Local<v8::Object> retObj = NML::BuildLST(cx, cstr.ptr());

    args.rval().setObjectOrNull(retObj);

    return true;
}

bool JSDocument::JS_addToRootCanvas(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Object> jsCanvas;

    CanvasHandler *handler = nullptr;
    JSCanvas *canvas       = nullptr;
    CanvasHandler *rootHandler
        = Context::GetObject<Frontend::Context>(cx)->getRootHandler();

    if (!ConvertArgs(cx, args, 1, &jsCanvas)) {
        return false;
    }

    if ((canvas = JSCanvas::GetInstance(jsCanvas)) == NULL) {
        JSUtils::ReportError(cx, "addToRootCanvas() First parameter is not a Canvas Object");
        return false;
    }

    if ((handler = canvas->getHandler()) == nullptr) {
        JSUtils::ReportError(cx, "Invalid operation");
        return false;
    }

    rootHandler->addChild(handler);
    rootHandler->computeLayoutPositions();

    return true;
}

bool JSDocument::JS_getCanvasById(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> str;
    if (!ConvertArgs(cx, args, 1, &str)) {
        return false;
    }

    JSAutoByteString cid(cx, str);
    CanvasHandler *elem
        = Context::GetObject<Frontend::Context>(cx)->getCanvasById(cid.ptr());

    /* Null too for a canvas the collector found dead and didn't delete yet */
    args.rval().setObjectOrNull(JSCanvas::LiveObject(elem));

    return true;
}

bool JSDocument::JS_getCanvasByIdx(v8::Isolate *cx, JSCallArgs &args)
{
    uint64_t idx;
    double asked;
    if (!NIDIUM_JS_QUIET(cx, JSUtils::ToNumber(cx, args.get(0), &asked))
        || !(asked >= 0 && asked < 9007199254740992.)
        || (idx = static_cast<uint64_t>(asked), false)) {
        args.rval().setNull();

        return true;
    }

    CanvasHandler *elem =
        Context::GetObject<Frontend::Context>(cx)->getCanvasByIdx(idx);

    /*
        Null too for a canvas the collector found dead and didn't delete yet :
        the registries of the framework (ShadowRoot.js) keep the numbers of
        their elements and ask here which ones are still there.
    */
    args.rval().setObjectOrNull(JSCanvas::LiveObject(elem));

    return true;
}

/*
    getCanvasAt(x, y) : the canvas a press of the mouse at this point of the application would
    be given first (the last one drawn that shows there and takes the events of the mouse), as of
    the last frame, or null. What the events of the mouse say a frame later, for who is asked now :
    the DOM finds what a finger comes down on with it.
*/
v8::Local<v8::Object> JSDocument::JS_getCanvasAt(v8::Isolate *cx, double x, double y)
{
    Frontend::Context *nctx = Context::GetObject<Frontend::Context>(cx);
    CanvasHandler *root     = nctx->getRootHandler();

    if (root == nullptr || std::isnan(x) || std::isnan(y)) {
        return {};
    }

    /* From the area of the application to the window */
    CanvasHandler *found = root->canvasAt(static_cast<float>(x), static_cast<float>(y) + nctx->getContentTop());

    /* (empty, so null, for one the collector found dead and didn't delete yet) */
    return found == nullptr ? v8::Local<v8::Object>() : JSCanvas::LiveObject(found);
}

bool JSDocument::JS_getScreenData(v8::Isolate *cx, JSCallArgs &args)
{
    CanvasHandler *rootHandler
        = Context::GetObject<Frontend::Context>(cx)->getRootHandler();
    Canvas2DContext *context
        = static_cast<Canvas2DContext *>(rootHandler->getContext());

    int width = 0, height = 0;

    Context *nctx = Context::GetObject<Frontend::Context>(cx);

    /*
        The size is the one that was read : the surface of the root canvas can have another
        one (a phone whose application is scaled to fit its screen had more pixels than the
        window, and the copy below went past the end of what was read)
    */
    uint8_t *fb = nctx->getUI()->readScreenPixel(&width, &height);

    if (fb == nullptr || width <= 0 || height <= 0) {
        args.rval().setNull();

        return true;
    }

    {
        int surfaceWidth = 0, surfaceHeight = 0;

        if (context) {
            context->getSize(&surfaceWidth, &surfaceHeight);
        }

        if (surfaceWidth != width || surfaceHeight != height) {
            ndm_logf(NDM_LOG_DEBUG, "JSDocument", "getScreenData() : the window is %dx%d, its surface %dx%d",
                     width, height, surfaceWidth, surfaceHeight);
        }
    }

    /*
        The window of the application : without the title bar the framework
        draws above it (window.contentTop), whose rows come first. Nothing to
        leave out without such a bar.
    */
    int windowHeight = nctx->getUI()->getHeight();
    int barRows = windowHeight > 0
                      ? nctx->getContentTop() * height / windowHeight
                      : 0;

    if (barRows > 0 && barRows < height) {
        fb += static_cast<size_t>(barRows) * width * 4;
        height -= barRows;
    }


    v8::Local<v8::Object> arrBuffer = v8::Uint8ClampedArray::New(v8::ArrayBuffer::New(cx, (width * height * 4) * 1), 0, width * height * 4);

    // Skia *skia = context->getSurface();
    // skia->readPixels(0, 0, width, height, pixels);
    // glReadPixels(0, 0, NUII->getWidth(), NUII->getHeight(), GL_RGBA,
    // GL_UNSIGNED_BYTE,
    // NUII->getFrameBufferData());
    // glReadPixels(0, 0, width, height, GL_RGBA, GL_UNSIGNED_BYTE, pixels);

    v8::Local<v8::Value> widthVal = v8::Integer::New(cx, width);
    v8::Local<v8::Value> heightVal = v8::Integer::New(cx, height);

    {
        uint8_t * pixels = static_cast<uint8_t *>(JSUtils::ViewData(arrBuffer));
        memcpy(pixels, fb, width * height * 4);
    }

    v8::Local<v8::Value> arVal = JSUtils::ObjectOrNullValue(cx, arrBuffer);

    v8::Local<v8::Object> dataObject = JSImageData::CreateObject(cx, new JSImageData());

    JSUtils::DefineProperty(cx, dataObject, "width", widthVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);
    JSUtils::DefineProperty(cx, dataObject, "height", heightVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);
    JSUtils::DefineProperty(cx, dataObject, "data", arVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    args.rval().setObjectOrNull(dataObject);

    return true;
}

bool JSDocument::JS_toDataArray(v8::Isolate *cx, JSCallArgs &args)
{
    int width, height;

    CanvasHandler *rootHandler = Context::GetObject<Frontend::Context>(cx)->getRootHandler();
    Canvas2DContext *context = static_cast<Canvas2DContext *>(rootHandler->getContext());

    Image *simg = Image::CreateFromSkImage(Graphics::CopyOfSurface(context->getSkiaContext()->getSurface().get()));
    if (!simg) {
        JSUtils::ReportWarning(cx, "Couldnt readback snapshot surface");
        args.rval().setNull();
        return true;            
    }

    sk_sp<SkData> data = simg->getPNG();
    delete simg;

    if (!data) {
        JSUtils::ReportWarning(cx, "Couldnt read PNG data from surface");
        args.rval().setNull();
        return true;
    }

    context->getSize(&width, &height);

    v8::Local<v8::Object> arrBuffer = v8::Uint8ClampedArray::New(v8::ArrayBuffer::New(cx, (data->size()) * 1), 0, data->size());
    v8::Local<v8::Value> widthVal = v8::Integer::New(cx, width);
    v8::Local<v8::Value> heightVal = v8::Integer::New(cx, height);

    {

        uint8_t * pixels = static_cast<uint8_t *>(JSUtils::ViewData(arrBuffer));
        memcpy(pixels, data->data(), data->size());
    }

    v8::Local<v8::Value> arVal = JSUtils::ObjectOrNullValue(cx, arrBuffer);

    v8::Local<v8::Object> dataObject = JSImageData::CreateObject(cx, new JSImageData());

    JSUtils::DefineProperty(cx, dataObject, "width", widthVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);
    JSUtils::DefineProperty(cx, dataObject, "height", heightVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);
    JSUtils::DefineProperty(cx, dataObject, "data", arVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    args.rval().setObjectOrNull(dataObject);

    return true;
}

bool JSDocument::JS_setPasteBuffer(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> str;
    if (!ConvertArgs(cx, args, 1, &str)) {
        return false;
    }

    JSAutoByteString text(cx, str);
    if (!text) {
        return false;
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->setClipboardText(
        text.ptr());

    return true;
}

bool JSDocument::JS_getPasteBuffer(v8::Isolate *cx, JSCallArgs &args)
{
    char *text = Context::GetObject<Frontend::Context>(cx)
                     ->getUI()
                     ->getClipboardText();

    if (text == NULL) {
        args.rval().setNull();
        return true;
    }

    v8::Local<v8::String> jret = JSUtils::NewStringWithEncoding(cx, text, strlen(text), "utf8");

    free(text);

    if (jret.IsEmpty()) {
        return false;
    }

    args.rval().setString(jret);

    return true;
}

v8::Local<v8::Object> JSDocument::JS_getFrameStats(v8::Isolate *cx)
{
    Context *nctx = Context::GetObject<Frontend::Context>(cx);
    v8::Local<v8::Object> stats = JSUtils::NewObject(cx);

    if (stats.IsEmpty()) {
        return {};
    }

    v8::Local<v8::Value> frames = v8::Number::New(cx, static_cast<double>(nctx->getFrameCount()));
    v8::Local<v8::Value> drawn = v8::Number::New(cx, static_cast<double>(nctx->getDrawnFrameCount()));
    v8::Local<v8::Value> partial = v8::Number::New(cx, static_cast<double>(nctx->getPartialFrameCount()));
    v8::Local<v8::Value> pixels = v8::Number::New(cx, static_cast<double>(nctx->getPixelsDrawn()));
    v8::Local<v8::Value> backdrops = v8::Number::New(cx, static_cast<double>(nctx->getBackdropCount()));
    v8::Local<v8::Value> mismatches = v8::Number::New(cx, static_cast<double>(nctx->getRedrawMismatches()));
    v8::Local<v8::Value> moving = v8::Number::New(cx, static_cast<double>(nctx->getMovingCount()));

    Graphics::SurfaceCache::Stats surf = nctx->m_ContextCache.stats();
    v8::Local<v8::Value> surfaces = v8::Number::New(cx, static_cast<double>(surf.count));
    v8::Local<v8::Value> surfacesUsed = v8::Number::New(cx, static_cast<double>(surf.used));
    v8::Local<v8::Value> surfaceBytes = v8::Number::New(cx, static_cast<double>(surf.bytes));

    if (!JSUtils::SetProperty(cx, stats, "frames", frames)
        || !JSUtils::SetProperty(cx, stats, "drawn", drawn)
        || !JSUtils::SetProperty(cx, stats, "partial", partial)
        || !JSUtils::SetProperty(cx, stats, "pixels", pixels)
        || !JSUtils::SetProperty(cx, stats, "backdrops", backdrops)
        || !JSUtils::SetProperty(cx, stats, "mismatches", mismatches)
        || !JSUtils::SetProperty(cx, stats, "moving", moving)
        || !JSUtils::SetProperty(cx, stats, "surfaces", surfaces)
        || !JSUtils::SetProperty(cx, stats, "surfacesUsed", surfacesUsed)
        || !JSUtils::SetProperty(cx, stats, "surfaceBytes", surfaceBytes)) {
        return {};
    }

    /* OpenGL : the image the window is drawn in (SkiaContext::CreateGLSurface()) */
    double windowBytes = 0;
#ifndef NIDIUM_NO_OPENGL
    uint32_t windowFBO;
    int windowWidth, windowHeight;

    if (nctx->getWindowImage(&windowFBO, &windowWidth, &windowHeight)) {
        windowBytes = static_cast<double>(windowWidth) * windowHeight * 4;
    }
#endif
    v8::Local<v8::Value> windowValue = v8::Number::New(cx, windowBytes);

    /* What draws the window : its pixels are smoothed its own way, which who compares some has to know */
#if defined(NIDIUM_D3D12)
    const char *renderer = "direct3d12";
#elif defined(NIDIUM_METAL)
    const char *renderer = "metal";
#elif defined(NIDIUM_VULKAN)
    const char *renderer = "vulkan";
#else
    const char *renderer = "opengl";
#endif

    if (!JSUtils::SetProperty(cx, stats, "renderer", JSUtils::NewString(cx, renderer).As<v8::Value>())) {
        return {};
    }

    if (!JSUtils::SetProperty(cx, stats, "windowBytes", windowValue)) {
        return {};
    }

    /* Exact active render-loop breakdown of the last completed frame (excluding VSync sleep) */
    const auto &records = nctx->getFrameRecords();
    if (!records.empty()) {
        const Context::FrameRecord &last = records.back();
        double renderMs = static_cast<double>(last.steps[0]) + last.steps[1]
                        + last.steps[2] + last.steps[3] + last.steps[4]
                        + last.steps[5] + last.steps[6];
        auto setNum = [&](const char *k, double v) -> bool {
            v8::Local<v8::Value> val = v8::Number::New(cx, v);
            return JSUtils::SetProperty(cx, stats, k, val);
        };
        if (!setNum("renderMs", renderMs)
            || !setNum("jsMs", last.steps[0])
            || !setNum("layoutMs", last.steps[1])
            || !setNum("layerizeMs", last.steps[2])
            || !setNum("compositionMs", last.steps[3])
            || !setNum("drawMs", last.steps[4])
            || !setNum("flushMs", last.steps[5])
            || !setNum("eventsMs", last.steps[6])
            || !setNum("gpuWaitMs", last.steps[7])
            || !setNum("gcMs", last.gcMs)
            || !setNum("composed", static_cast<double>(last.composed))) {
            return {};
        }
    }

    return stats;
}

/*
    The memory of the application : { heap, gcNumber, surfaces, surfacesUsed,
    surfaceBytes, canvases: [{ idx, type, width, height, surface, samples,
    recording, record, cached, reason }] }, sizes in device pixels. |heap| is the JS heap (bytes of
    the GC). The surfaces are the ones of SurfaceCache (canvases destroyed
    less than 2 s ago included). Each canvas with a context : the bytes of its
    surface (|samples| > 1 : multisampled; a WebGL canvas : its framebuffer,
    estimated), of its record and of the image of its record (|cached|), and
    why a 2D canvas has a surface (|reason|, "" if it records).
*/
v8::Local<v8::Object> JSDocument::JS_getMemoryStats(v8::Isolate *cx)
{
    Context *nctx = Context::GetObject<Frontend::Context>(cx);
    Graphics::SurfaceCache::Stats surf = nctx->m_ContextCache.stats();

    v8::Local<v8::Object> stats = JSUtils::NewObject(cx);
    v8::Local<v8::Object> list = JSUtils::NewArray(cx, 0);
    if (stats.IsEmpty() || list.IsEmpty()) {
        return {};
    }

    auto num = [&](v8::Local<v8::Object> obj, const char *name, double value) {
        v8::Local<v8::Value> v = v8::Number::New(cx, value);
        return JSUtils::SetProperty(cx, obj, name, v);
    };
    auto str = [&](v8::Local<v8::Object> obj, const char *name, const char *value) {
        v8::Local<v8::String> s = JSUtils::NewString(cx, value);
        if (s.IsEmpty()) {
            return false;
        }
        v8::Local<v8::Value> v = v8::Local<v8::Value>(s);
        return JSUtils::SetProperty(cx, obj, name, v);
    };

    uint32_t n = 0;
    const auto &slots = nctx->getCanvases();
    for (size_t idx = 0; idx < slots.size(); idx++) {
        CanvasHandler *handler = slots[idx];
        Graphics::CanvasContext *context = handler ? handler->getContext() : nullptr;
        if (!context) {
            continue;
        }

        v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
        if (obj.IsEmpty()) {
            return {};
        }

        /* In device pixels */
        int width = 0, height = 0;
        context->getSize(&width, &height);

        bool ok = num(obj, "idx", static_cast<double>(idx))
                  && num(obj, "width", width) && num(obj, "height", height);

        if (context->getContextType() == Graphics::CanvasContext::CONTEXT_2D) {
            Graphics::SkiaContext *skia
                = static_cast<Canvas2DContext *>(context)->getSkiaContext();
            if (!skia) {
                continue;
            }
            const char *reason = "";
            if (!skia->isRecording()) {
                reason = handler == nctx->getRootHandler() ? "window"
                         : skia->surfaceReason()          ? skia->surfaceReason()
                                                          : "own surface";
            }
            ok = ok && str(obj, "type", "2d")
                 && num(obj, "surface", static_cast<double>(skia->surfaceBytes()))
                 && num(obj, "samples", skia->surfaceMultisampled() ? 4 : 1)
                 && num(obj, "record", static_cast<double>(skia->recordBytes()))
                 && num(obj, "cached", static_cast<double>(skia->cachedPictureBytes()))
                 && str(obj, "reason", reason);
            v8::Local<v8::Value> rec = v8::Boolean::New(cx, skia->isRecording());
            ok = ok && JSUtils::SetProperty(cx, obj, "recording", rec);
        } else {
            Graphics::Canvas3DContext *gl = static_cast<Graphics::Canvas3DContext *>(context);
            double pixels  = static_cast<double>(gl->getDeviceWidth()) * gl->getDeviceHeight();
            int samples    = gl->getSamples();
            /*
                Color and depth & stencil renderbuffers (8 bytes per sample),
                and the texture that is composed (always there, 4 bytes)
            */
            double bytes = pixels * (8 * (samples > 1 ? samples : 1) + 4);
            v8::Local<v8::Value> rec = v8::False(cx);
            ok = ok && str(obj, "type", "webgl") && num(obj, "surface", bytes)
                 && num(obj, "samples", samples > 1 ? samples : 1) && num(obj, "record", 0)
                 && num(obj, "cached", 0) && str(obj, "reason", "framebuffer")
                 && JSUtils::SetProperty(cx, obj, "recording", rec);
        }

        v8::Local<v8::Value> objVal = obj;
        if (!ok || !JSUtils::SetElement(cx, list, n++, objVal)) {
            return {};
        }
    }

    v8::Local<v8::Value> listVal = list;
    /* V8 gives the size of its heap, not a number of collections (gcNumber stays 0) */
    v8::HeapStatistics heapStats;
    cx->GetHeapStatistics(&heapStats);

    if (!num(stats, "heap", static_cast<double>(heapStats.used_heap_size()))
        || !num(stats, "gcNumber", 0)
        || !num(stats, "surfaces", static_cast<double>(surf.count))
        || !num(stats, "surfacesUsed", static_cast<double>(surf.used))
        || !num(stats, "surfaceBytes", static_cast<double>(surf.bytes))
        || !JSUtils::SetProperty(cx, stats, "canvases", listVal)) {
        return {};
    }

    return stats;
}

/*
    The records of the last frames (Context::getFrameRecords()), the ones
    after the frame |since| : [{ frame, t, js, layout, layerize, comp, draw,
    flush, events, wait, gpu, drawn, partial, pixels, composed, changed, gcMs,
    heap, damage: [x, y, width, height, ...] }]. |gpu| : the time from the
    first to the last command of the frame on the GPU (OpenGL, a timer query
    read 2 or 3 frames later; it includes the moments the GPU waits for the
    CPU), absent when it isn't known yet or can't be.
*/
v8::Local<v8::Object> JSDocument::JS_getFrameRecords(v8::Isolate *cx, std::optional<double> since, std::optional<bool> trace)
{
    Context *nctx = Context::GetObject<Frontend::Context>(cx);
    if (trace.value_or(false)) nctx->traceComposition();
    const auto &records = nctx->getFrameRecords();
    double after = since.value_or(-1);
    static const char *steps[] = { "js", "layout", "layerize", "comp", "draw", "flush", "events", "wait" };

    v8::Local<v8::Object> list = JSUtils::NewArray(cx, 0);
    if (list.IsEmpty()) {
        return {};
    }

    uint32_t n = 0;
    for (const Context::FrameRecord &r : records) {
        if (static_cast<double>(r.frame) <= after) {
            continue;
        }

        v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
        v8::Local<v8::Object> damage = JSUtils::NewArray(cx, r.damage.size());
        if (obj.IsEmpty() || damage.IsEmpty()) {
            return {};
        }

        for (size_t i = 0; i < r.damage.size(); i++) {
            v8::Local<v8::Value> v = v8::Number::New(cx, r.damage[i]);
            if (!JSUtils::SetElement(cx, damage, static_cast<uint32_t>(i), v)) {
                return {};
            }
        }

        auto num = [&](const char *name, double value) {
            v8::Local<v8::Value> v = v8::Number::New(cx, value);
            return JSUtils::SetProperty(cx, obj, name, v);
        };
        auto flag = [&](const char *name, bool value) {
            v8::Local<v8::Value> v = v8::Boolean::New(cx, value);
            return JSUtils::SetProperty(cx, obj, name, v);
        };
        v8::Local<v8::Value> damageVal = damage;
        v8::Local<v8::Value> objVal = obj;

        bool ok = num("frame", static_cast<double>(r.frame)) && num("t", r.time)
                  && num("now", r.time - JSGlobal::TimeOriginMs())
                  && flag("drawn", r.drawn) && flag("partial", r.partial)
                  && num("pixels", static_cast<double>(r.pixels)) && num("composed", r.composed)
                  && num("changed", r.changed) && num("gcMs", r.gcMs) && num("heap", r.heap)
                  && JSUtils::SetProperty(cx, obj, "damage", damageVal);
        for (int i = 0; ok && i < 8; i++) {
            ok = num(steps[i], r.steps[i]);
        }
        if (ok && r.gpuMs >= 0) {
            ok = num("gpu", r.gpuMs);
        }
        if (!ok || !JSUtils::SetElement(cx, list, n++, objVal)) {
            return {};
        }
    }

    return list;
}

// Fetch the breakdown only for a selected frame. Empty array = no changes,
// null = outside the ring or tracing was off when this frame ran.
v8::Local<v8::Object> JSDocument::JS_getFrameChanges(v8::Isolate *cx, double frame)
{
    const auto &records = Context::GetObject<Frontend::Context>(cx)->getFrameRecords();
    for (auto it = records.rbegin(); it != records.rend(); ++it) {
        if (static_cast<double>(it->frame) != frame || !it->traced) continue;
        v8::Local<v8::Object> result = JSUtils::NewArray(cx, it->changes.size());
        if (result.IsEmpty()) return {};
        uint32_t i = 0;
        for (const auto &c : it->changes) {
            v8::Local<v8::Object> entry = JSUtils::NewObject(cx);
            if (entry.IsEmpty() || !JSUtils::DefineProperty(cx, entry, "idx", static_cast<double>(c.idx), JSPROP_ENUMERATE)
                || !JSUtils::DefineProperty(cx, entry, "kind", c.kind, JSPROP_ENUMERATE)
                || !JSUtils::DefineProperty(cx, entry, "mask", c.mask, JSPROP_ENUMERATE)
                || !JSUtils::DefineProperty(cx, entry, "x", static_cast<double>(c.left), JSPROP_ENUMERATE)
                || !JSUtils::DefineProperty(cx, entry, "y", static_cast<double>(c.top), JSPROP_ENUMERATE)
                || !JSUtils::DefineProperty(cx, entry, "w", static_cast<double>(c.width), JSPROP_ENUMERATE)
                || !JSUtils::DefineProperty(cx, entry, "h", static_cast<double>(c.height), JSPROP_ENUMERATE)) return {};
            v8::Local<v8::Value> value = entry;
            if (!JSUtils::SetElement(cx, result, i++, value)) return {};
        }
        return result;
    }
    return {};
}

bool JSDocument::JS_showFPS(v8::Isolate *cx, JSCallArgs &args)
{
    bool show         = false;

    if (!ConvertArgs(cx, args, 1, &show)) {
        return false;
    }

    JSDocument::m_ShowFPS = show;

    if (show) {
        Context::GetObject<Frontend::Context>(cx)->createDebugCanvas();
    }

    return true;
}


// todo destroy with Hash cleaner
bool JSDocument::loadFont(const char *path,
                          const char *name,
                          int weight,
                          NidiumFont::Style style)
{
    Stream *stream = Stream::Create(path);
    if (!stream) {
        return false;
    }

    PtrAutoDelete<Stream *> npad(stream);

    char *data;
    size_t len;

    if (!stream->getContentSync(&data, &len)) {
        return false;
    }

    sk_sp<SkTypeface> tf = SkiaContext::CreateTypeface(data, len);
    free(data);

    if (!tf) {
        return false;
    }

    NidiumFont *oldfont = m_Fonts.get(name);

    NidiumFont *newfont = new NidiumFont();
    newfont->m_Weight   = weight;
    newfont->m_Style    = style;
    newfont->m_Typeface = tf;

    newfont->m_Next = oldfont;

    m_Fonts.set(name, newfont);
    /* Also one of the fonts of the paragraphs */
    Graphics::Paragraph::RegisterTypeface(tf, name);

    return true;
}

bool JSDocument::JS_loadFont(v8::Isolate *cx, JSCallArgs &args)
{
    NIDIUM_JS_INIT_OPT();


    v8::Local<v8::Object> fontdef;
    if (!ConvertArgs(cx, args, 1, &fontdef)) {
        return false;
    }

    JSAutoByteString cfile, cname;

    NIDIUM_JS_GET_OPT_TYPE(fontdef, "file", String)
    {
        v8::Local<v8::String> file = __curopt.As<v8::String>();
        cfile.encodeUtf8(cx, file);
    }
    else
    {
        JSUtils::ReportError(cx, "Missing 'file' (string) value");
        return false;
    }

    NIDIUM_JS_GET_OPT_TYPE(fontdef, "name", String)
    {
        v8::Local<v8::String> name = __curopt.As<v8::String>();
        cname.encodeLatin1(cx, name);
    }
    else
    {
        JSUtils::ReportError(cx, "Missing 'name' (string) value");
        return false;
    }

    char *pTmp = cname.ptr();

    while (*pTmp != '\0') {
        *pTmp = tolower(*pTmp);
        pTmp++;
    }

    Path fpath(cfile.ptr());

    args.rval().setBoolean(this->loadFont(fpath.path(), cname.ptr()));

    return true;
}

sk_sp<SkTypeface> JSDocument::getFont(const char *name)
{
    char *pTmp = strdup(name);

    for (int i = 0; name[i] != '\0'; i++) {
        pTmp[i] = tolower(name[i]);
    }

    NidiumFont *font = m_Fonts.get(pTmp);

    free(pTmp);

    if (font) {
        return font->m_Typeface;
    }

    return sk_sp<SkTypeface>(nullptr);
}
// }}}

bool JSDocument::JSGetter_inFrame(v8::Isolate *cx, JSRval vp)
{
    vp.setBoolean(Context::GetObject<Frontend::Context>(cx)->isInFrame());

    return true;
}

JSPropertySpec *JSDocument::ListProperties()
{
    static JSPropertySpec props[] = {
        CLASSMAPPER_PROP_G(JSDocument, inFrame),
        JS_PS_END
    };

    return props;
}

JSFunctionSpec *JSDocument::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSDocument, run, 1),
        CLASSMAPPER_FN_TYPED(JSDocument, back),
        CLASSMAPPER_FN_TYPED(JSDocument, canGoBack),
        CLASSMAPPER_FN(JSDocument, showFPS, 1),
        CLASSMAPPER_FN(JSDocument, setPasteBuffer, 1),
        CLASSMAPPER_FN(JSDocument, getPasteBuffer, 0),
        CLASSMAPPER_FN(JSDocument, loadFont, 1),
        CLASSMAPPER_FN(JSDocument, getCanvasById, 1),
        CLASSMAPPER_FN(JSDocument, getCanvasByIdx, 1),
        CLASSMAPPER_FN(JSDocument, getScreenData, 0),
        CLASSMAPPER_FN_TYPED(JSDocument, getCanvasAt),
        CLASSMAPPER_FN_TYPED(JSDocument, getFrameStats),
        CLASSMAPPER_FN_TYPED(JSDocument, getFrameRecords),
        CLASSMAPPER_FN_TYPED(JSDocument, getFrameChanges),
        CLASSMAPPER_FN_TYPED(JSDocument, getMemoryStats),
        CLASSMAPPER_FN(JSDocument, toDataArray, 0),
        CLASSMAPPER_FN(JSDocument, parseNML, 1),
        CLASSMAPPER_FN(JSDocument, addToRootCanvas, 1),
        JS_FS_END
    };

    return funcs;
}


// {{{ Registration
v8::Local<v8::Object> JSDocument::RegisterObject(v8::Isolate *cx)
{
    JSDocument::ExposeClass(cx, "NidiumDocument");

    JSDocument *jdoc = new JSDocument();
    v8::Local<v8::Object> documentObj = JSDocument::CreateUniqueInstance(cx, jdoc, "document");

    /* What populateStyle() fills : a property of the document keeps it alive */
    if (!documentObj.IsEmpty()) {
        JSUtils::SetProperty(cx, documentObj, "stylesheet", v8::Local<v8::Value>(JSUtils::NewObject(cx)));
    }

    return documentObj;
}

bool JSDocument::populateStyle(v8::Isolate *cx,
                               const char *data,
                               size_t len,
                               const char *filename)
{
    v8::Local<v8::Object> doc = this->getJSObject();
    v8::Local<v8::Value> sheet, ret;

    if (doc.IsEmpty() || !JSUtils::GetProperty(cx, doc, "stylesheet", &sheet)
        || !sheet->IsObject()) {
        return false;
    }

    if (!NidiumJS::LoadScriptReturn(cx, data, len, filename, &ret)) {
        return false;
    }

    if (!ret.IsEmpty() && ret->IsObject()) {
        NidiumJS::CopyProperties(cx, ret.As<v8::Object>(), sheet.As<v8::Object>());
    }

    return true;
}
// }}}

} // namespace Binding
} // namespace Nidium
