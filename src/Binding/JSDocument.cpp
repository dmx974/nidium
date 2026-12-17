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

    ndra->ui->restartApplication(ndra->location);

    free(ndra->location);
    free(ndra);

    return 0;
}


bool JSDocument::JS_run(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedString location(cx);
    if (!ConvertArgs(cx, args, 1, &location)) {
        return false;
    }

    UIInterface *NUI = Context::GetObject<Frontend::Context>(cx)->getUI();
    JSAutoByteString locationstr(cx, location);

    struct _nidium_document_restart_async *ndra
        = (struct _nidium_document_restart_async *)malloc(sizeof(*ndra));

    ndra->location = strdup(locationstr.ptr());
    ndra->ui       = NUI;

    ape_global *ape = NidiumJS::GetObject(cx)->m_Net;
    timer_dispatch_async(nidium_document_restart, ndra);

    return true;
}

bool JSDocument::JS_parseNML(JSContext *cx, JS::CallArgs &args)
{

    JS::RootedString str(cx);
    if (!ConvertArgs(cx, args, 1, &str)) {
        return false;
    }

    JSAutoByteString cstr;
    cstr.encodeUtf8(cx, str);

    JS::RootedObject retObj(cx, NML::BuildLST(cx, cstr.ptr()));

    args.rval().setObjectOrNull(retObj);

    return true;
}

bool JSDocument::JS_addToRootCanvas(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedObject jsCanvas(cx);

    CanvasHandler *handler = nullptr;
    JSCanvas *canvas       = nullptr;
    CanvasHandler *rootHandler
        = Context::GetObject<Frontend::Context>(cx)->getRootHandler();

    if (!ConvertArgs(cx, args, 1, &jsCanvas)) {
        return false;
    }

    if ((canvas = JSCanvas::GetInstance(jsCanvas)) == NULL) {
        JS_ReportErrorUTF8(cx, "addToRootCanvas() First parameter is not a Canvas Object");
        return false;
    }

    if ((handler = canvas->getHandler()) == nullptr) {
        JS_ReportErrorUTF8(cx, "Invalid operation");
        return false;
    }

    rootHandler->addChild(handler);
    rootHandler->computeLayoutPositions();

    return true;
}

bool JSDocument::JS_getCanvasById(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedString str(cx);
    if (!ConvertArgs(cx, args, 1, &str)) {
        return false;
    }

    JSAutoByteString cid(cx, str);
    CanvasHandler *elem
        = Context::GetObject<Frontend::Context>(cx)->getCanvasById(cid.ptr());
    if (elem) {
        args.rval().setObjectOrNull(elem->m_JsObj);
    } else {
        args.rval().setNull();
    }

    return true;
}

bool JSDocument::JS_getCanvasByIdx(JSContext *cx, JS::CallArgs &args)
{
    uint64_t idx;
    if (!JS::ToUint64(cx, args.get(0), &idx)) {
        args.rval().setNull();

        return true;
    }

    CanvasHandler *elem =
        Context::GetObject<Frontend::Context>(cx)->getCanvasByIdx(idx);

    if (elem) {
        args.rval().setObjectOrNull(elem->m_JsObj);
    } else {
        args.rval().setNull();
    }


    return true;
}

bool JSDocument::JS_getScreenData(JSContext *cx, JS::CallArgs &args)
{
    CanvasHandler *rootHandler
        = Context::GetObject<Frontend::Context>(cx)->getRootHandler();
    Canvas2DContext *context
        = static_cast<Canvas2DContext *>(rootHandler->getContext());

    int width, height;
    context->getSize(&width, &height);


    Context *nctx = Context::GetObject<Frontend::Context>(cx);

    uint8_t *fb = nctx->getUI()->readScreenPixel();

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


    JS::RootedObject arrBuffer(cx,
                               JS_NewUint8ClampedArray(cx, width * height * 4));

    // Skia *skia = context->getSurface();
    // skia->readPixels(0, 0, width, height, pixels);
    // glReadPixels(0, 0, NUII->getWidth(), NUII->getHeight(), GL_RGBA,
    // GL_UNSIGNED_BYTE,
    // NUII->getFrameBufferData());
    // glReadPixels(0, 0, width, height, GL_RGBA, GL_UNSIGNED_BYTE, pixels);

    JS::RootedValue widthVal(cx, JS::Int32Value(width));
    JS::RootedValue heightVal(cx, JS::Int32Value(height));

    bool shared;

    {
        JS::AutoCheckCannotGC nogc;
        uint8_t * pixels = JS_GetUint8ClampedArrayData(arrBuffer, &shared, nogc);
        memcpy(pixels, fb, width * height * 4);
    }

    JS::RootedValue arVal(cx, JS::ObjectOrNullValue(arrBuffer));

    JS::RootedObject dataObject(cx,
      JSImageData::CreateObject(cx, new JSImageData()));

    JS_DefineProperty(cx, dataObject, "width", widthVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);
    JS_DefineProperty(cx, dataObject, "height", heightVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);
    JS_DefineProperty(cx, dataObject, "data", arVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    args.rval().setObjectOrNull(dataObject);

    return true;
}

bool JSDocument::JS_toDataArray(JSContext *cx, JS::CallArgs &args)
{
    int width, height;

    CanvasHandler *rootHandler = Context::GetObject<Frontend::Context>(cx)->getRootHandler();
    Canvas2DContext *context = static_cast<Canvas2DContext *>(rootHandler->getContext());

    Image *simg = Image::CreateFromSkImage(context->getSkiaContext()->getSurface()->makeImageSnapshot());
    if (!simg) {
        JS::WarnUTF8(cx, "Couldnt readback snapshot surface");
        args.rval().setNull();
        return true;            
    }

    sk_sp<SkData> data = simg->getPNG();
    delete simg;

    if (!data) {
        JS::WarnUTF8(cx, "Couldnt read PNG data from surface");
        args.rval().setNull();
        return true;
    }

    context->getSize(&width, &height);

    JS::RootedObject arrBuffer(cx, JS_NewUint8ClampedArray(cx, data->size()));
    JS::RootedValue  widthVal (cx, JS::Int32Value(width));
    JS::RootedValue  heightVal(cx, JS::Int32Value(height));

    bool shared;
    {
        JS::AutoCheckCannotGC nogc;

        uint8_t * pixels = JS_GetUint8ClampedArrayData(arrBuffer, &shared, nogc);
        memcpy(pixels, data->data(), data->size());
    }

    JS::RootedValue arVal(cx, JS::ObjectOrNullValue(arrBuffer));

    JS::RootedObject dataObject(cx,
      JSImageData::CreateObject(cx, new JSImageData()));

    JS_DefineProperty(cx, dataObject, "width", widthVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);
    JS_DefineProperty(cx, dataObject, "height", heightVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);
    JS_DefineProperty(cx, dataObject, "data", arVal,
                      JSPROP_PERMANENT | JSPROP_ENUMERATE | JSPROP_READONLY);

    args.rval().setObjectOrNull(dataObject);

    return true;
}

bool JSDocument::JS_setPasteBuffer(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedString str(cx);
    if (!ConvertArgs(cx, args, 1, &str)) {
        return false;
    }

    JS::UniqueChars text = JS_EncodeStringToUTF8(cx, str);
    if (!text) {
        return false;
    }

    Context::GetObject<Frontend::Context>(cx)->getUI()->setClipboardText(
        text.get());

    return true;
}

bool JSDocument::JS_getPasteBuffer(JSContext *cx, JS::CallArgs &args)
{
    char *text = Context::GetObject<Frontend::Context>(cx)
                     ->getUI()
                     ->getClipboardText();

    if (text == NULL) {
        args.rval().setNull();
        return true;
    }

    JS::RootedString jret(
        cx, JSUtils::NewStringWithEncoding(cx, text, strlen(text), "utf8"));

    free(text);

    if (!jret) {
        return false;
    }

    args.rval().setString(jret);

    return true;
}

JSObject *JSDocument::JS_getFrameStats(JSContext *cx)
{
    Context *nctx = Context::GetObject<Frontend::Context>(cx);
    JS::RootedObject stats(cx, JS_NewPlainObject(cx));

    if (!stats) {
        return nullptr;
    }

    JS::RootedValue frames(cx, JS::NumberValue(static_cast<double>(nctx->getFrameCount())));
    JS::RootedValue drawn(cx, JS::NumberValue(static_cast<double>(nctx->getDrawnFrameCount())));
    JS::RootedValue partial(cx, JS::NumberValue(static_cast<double>(nctx->getPartialFrameCount())));
    JS::RootedValue pixels(cx, JS::NumberValue(static_cast<double>(nctx->getPixelsDrawn())));
    JS::RootedValue mismatches(cx,
                               JS::NumberValue(static_cast<double>(nctx->getRedrawMismatches())));

    Graphics::SurfaceCache::Stats surf = nctx->m_ContextCache.stats();
    JS::RootedValue surfaces(cx, JS::NumberValue(static_cast<double>(surf.count)));
    JS::RootedValue surfacesUsed(cx, JS::NumberValue(static_cast<double>(surf.used)));
    JS::RootedValue surfaceBytes(cx, JS::NumberValue(static_cast<double>(surf.bytes)));

    if (!JS_SetProperty(cx, stats, "frames", frames)
        || !JS_SetProperty(cx, stats, "drawn", drawn)
        || !JS_SetProperty(cx, stats, "partial", partial)
        || !JS_SetProperty(cx, stats, "pixels", pixels)
        || !JS_SetProperty(cx, stats, "mismatches", mismatches)
        || !JS_SetProperty(cx, stats, "surfaces", surfaces)
        || !JS_SetProperty(cx, stats, "surfacesUsed", surfacesUsed)
        || !JS_SetProperty(cx, stats, "surfaceBytes", surfaceBytes)) {
        return nullptr;
    }

    /* OpenGL : the image the window is drawn in (SkiaContext::CreateGLSurface()) */
    double windowBytes = 0;
#ifndef NIDIUM_METAL
    uint32_t windowFBO;
    int windowWidth, windowHeight;

    if (nctx->getWindowImage(&windowFBO, &windowWidth, &windowHeight)) {
        windowBytes = static_cast<double>(windowWidth) * windowHeight * 4;
    }
#endif
    JS::RootedValue windowValue(cx, JS::NumberValue(windowBytes));

    if (!JS_SetProperty(cx, stats, "windowBytes", windowValue)) {
        return nullptr;
    }

    /* Exact active render-loop breakdown of the last completed frame (excluding VSync sleep) */
    const auto &records = nctx->getFrameRecords();
    if (!records.empty()) {
        const Context::FrameRecord &last = records.back();
        double renderMs = static_cast<double>(last.steps[0]) + last.steps[1]
                        + last.steps[2] + last.steps[3] + last.steps[4]
                        + last.steps[5] + last.steps[6];
        auto setNum = [&](const char *k, double v) -> bool {
            JS::RootedValue val(cx, JS::NumberValue(v));
            return JS_SetProperty(cx, stats, k, val);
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
            return nullptr;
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
JSObject *JSDocument::JS_getMemoryStats(JSContext *cx)
{
    Context *nctx = Context::GetObject<Frontend::Context>(cx);
    Graphics::SurfaceCache::Stats surf = nctx->m_ContextCache.stats();

    JS::RootedObject stats(cx, JS_NewPlainObject(cx));
    JS::RootedObject list(cx, JS::NewArrayObject(cx, 0));
    if (!stats || !list) {
        return nullptr;
    }

    auto num = [&](JS::HandleObject obj, const char *name, double value) {
        JS::RootedValue v(cx, JS::NumberValue(value));
        return JS_SetProperty(cx, obj, name, v);
    };
    auto str = [&](JS::HandleObject obj, const char *name, const char *value) {
        JS::RootedString s(cx, JS_NewStringCopyZ(cx, value));
        if (!s) {
            return false;
        }
        JS::RootedValue v(cx, JS::StringValue(s));
        return JS_SetProperty(cx, obj, name, v);
    };

    uint32_t n = 0;
    const auto &slots = nctx->getCanvases();
    for (size_t idx = 0; idx < slots.size(); idx++) {
        CanvasHandler *handler = slots[idx];
        Graphics::CanvasContext *context = handler ? handler->getContext() : nullptr;
        if (!context) {
            continue;
        }

        JS::RootedObject obj(cx, JS_NewPlainObject(cx));
        if (!obj) {
            return nullptr;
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
            JS::RootedValue rec(cx, JS::BooleanValue(skia->isRecording()));
            ok = ok && JS_SetProperty(cx, obj, "recording", rec);
        } else {
            Graphics::Canvas3DContext *gl = static_cast<Graphics::Canvas3DContext *>(context);
            double pixels  = static_cast<double>(gl->getDeviceWidth()) * gl->getDeviceHeight();
            int samples    = gl->getSamples();
            /*
                Color and depth & stencil renderbuffers (8 bytes per sample),
                and the texture that is composed (always there, 4 bytes)
            */
            double bytes = pixels * (8 * (samples > 1 ? samples : 1) + 4);
            JS::RootedValue rec(cx, JS::FalseValue());
            ok = ok && str(obj, "type", "webgl") && num(obj, "surface", bytes)
                 && num(obj, "samples", samples > 1 ? samples : 1) && num(obj, "record", 0)
                 && num(obj, "cached", 0) && str(obj, "reason", "framebuffer")
                 && JS_SetProperty(cx, obj, "recording", rec);
        }

        JS::RootedValue objVal(cx, JS::ObjectValue(*obj));
        if (!ok || !JS_SetElement(cx, list, n++, objVal)) {
            return nullptr;
        }
    }

    JS::RootedValue listVal(cx, JS::ObjectValue(*list));
    if (!num(stats, "heap", static_cast<double>(JS_GetGCParameter(cx, JSGC_BYTES)))
        || !num(stats, "gcNumber", static_cast<double>(JS_GetGCParameter(cx, JSGC_NUMBER)))
        || !num(stats, "surfaces", static_cast<double>(surf.count))
        || !num(stats, "surfacesUsed", static_cast<double>(surf.used))
        || !num(stats, "surfaceBytes", static_cast<double>(surf.bytes))
        || !JS_SetProperty(cx, stats, "canvases", listVal)) {
        return nullptr;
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
JSObject *JSDocument::JS_getFrameRecords(JSContext *cx, std::optional<double> since, std::optional<bool> trace)
{
    Context *nctx = Context::GetObject<Frontend::Context>(cx);
    if (trace.value_or(false)) nctx->traceComposition();
    const auto &records = nctx->getFrameRecords();
    double after = since.value_or(-1);
    static const char *steps[] = { "js", "layout", "layerize", "comp", "draw", "flush", "events", "wait" };

    JS::RootedObject list(cx, JS::NewArrayObject(cx, 0));
    if (!list) {
        return nullptr;
    }

    uint32_t n = 0;
    for (const Context::FrameRecord &r : records) {
        if (static_cast<double>(r.frame) <= after) {
            continue;
        }

        JS::RootedObject obj(cx, JS_NewPlainObject(cx));
        JS::RootedObject damage(cx, JS::NewArrayObject(cx, r.damage.size()));
        if (!obj || !damage) {
            return nullptr;
        }

        for (size_t i = 0; i < r.damage.size(); i++) {
            JS::RootedValue v(cx, JS::NumberValue(r.damage[i]));
            if (!JS_SetElement(cx, damage, static_cast<uint32_t>(i), v)) {
                return nullptr;
            }
        }

        auto num = [&](const char *name, double value) {
            JS::RootedValue v(cx, JS::NumberValue(value));
            return JS_SetProperty(cx, obj, name, v);
        };
        auto flag = [&](const char *name, bool value) {
            JS::RootedValue v(cx, JS::BooleanValue(value));
            return JS_SetProperty(cx, obj, name, v);
        };
        JS::RootedValue damageVal(cx, JS::ObjectValue(*damage));
        JS::RootedValue objVal(cx, JS::ObjectValue(*obj));

        bool ok = num("frame", static_cast<double>(r.frame)) && num("t", r.time)
                  && num("now", r.time - JSGlobal::TimeOriginMs())
                  && flag("drawn", r.drawn) && flag("partial", r.partial)
                  && num("pixels", static_cast<double>(r.pixels)) && num("composed", r.composed)
                  && num("changed", r.changed) && num("gcMs", r.gcMs) && num("heap", r.heap)
                  && JS_SetProperty(cx, obj, "damage", damageVal);
        for (int i = 0; ok && i < 8; i++) {
            ok = num(steps[i], r.steps[i]);
        }
        if (ok && r.gpuMs >= 0) {
            ok = num("gpu", r.gpuMs);
        }
        if (!ok || !JS_SetElement(cx, list, n++, objVal)) {
            return nullptr;
        }
    }

    return list;
}

// Fetch the breakdown only for a selected frame. Empty array = no changes,
// null = outside the ring or tracing was off when this frame ran.
JSObject *JSDocument::JS_getFrameChanges(JSContext *cx, double frame)
{
    const auto &records = Context::GetObject<Frontend::Context>(cx)->getFrameRecords();
    for (auto it = records.rbegin(); it != records.rend(); ++it) {
        if (static_cast<double>(it->frame) != frame || !it->traced) continue;
        JS::RootedObject result(cx, JS::NewArrayObject(cx, it->changes.size()));
        if (!result) return nullptr;
        uint32_t i = 0;
        for (const auto &c : it->changes) {
            JS::RootedObject entry(cx, JS_NewPlainObject(cx));
            if (!entry || !JS_DefineProperty(cx, entry, "idx", static_cast<double>(c.idx), JSPROP_ENUMERATE)
                || !JS_DefineProperty(cx, entry, "kind", c.kind, JSPROP_ENUMERATE)
                || !JS_DefineProperty(cx, entry, "mask", c.mask, JSPROP_ENUMERATE)
                || !JS_DefineProperty(cx, entry, "x", static_cast<double>(c.left), JSPROP_ENUMERATE)
                || !JS_DefineProperty(cx, entry, "y", static_cast<double>(c.top), JSPROP_ENUMERATE)
                || !JS_DefineProperty(cx, entry, "w", static_cast<double>(c.width), JSPROP_ENUMERATE)
                || !JS_DefineProperty(cx, entry, "h", static_cast<double>(c.height), JSPROP_ENUMERATE)) return nullptr;
            JS::RootedValue value(cx, JS::ObjectValue(*entry));
            if (!JS_SetElement(cx, result, i++, value)) return nullptr;
        }
        return result;
    }
    return nullptr;
}

bool JSDocument::JS_showFPS(JSContext *cx, JS::CallArgs &args)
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


bool JSDocument::populateStyle(JSContext *cx,
                               const char *data,
                               size_t len,
                               const char *filename)
{
    if (!m_Stylesheet) {
        return false;
    }

    JS::RootedValue ret(cx);
    if (!NidiumJS::LoadScriptReturn(cx, data, len, filename, &ret)) {
        return false;
    }

    JS::RootedObject style(cx, m_Stylesheet);
    JS::RootedObject jret(cx, ret.toObjectOrNull());
    NidiumJS::CopyProperties(cx, jret, &style);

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

bool JSDocument::JS_loadFont(JSContext *cx, JS::CallArgs &args)
{
    NIDIUM_JS_INIT_OPT();


    JS::RootedObject fontdef(cx);
    if (!ConvertArgs(cx, args, 1, &fontdef)) {
        return false;
    }

    JSAutoByteString cfile, cname;

    NIDIUM_JS_GET_OPT_TYPE(fontdef, "file", String)
    {
        JS::RootedString file(cx, __curopt.toString());
        cfile.encodeUtf8(cx, file);
    }
    else
    {
        JS_ReportErrorUTF8(cx, "Missing 'file' (string) value");
        return false;
    }

    NIDIUM_JS_GET_OPT_TYPE(fontdef, "name", String)
    {
        JS::RootedString name(cx, __curopt.toString());
        cname.encodeLatin1(cx, name);
    }
    else
    {
        JS_ReportErrorUTF8(cx, "Missing 'name' (string) value");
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

bool JSDocument::JSGetter_inFrame(JSContext *cx, JS::MutableHandleValue vp)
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
        CLASSMAPPER_FN(JSDocument, showFPS, 1),
        CLASSMAPPER_FN(JSDocument, setPasteBuffer, 1),
        CLASSMAPPER_FN(JSDocument, getPasteBuffer, 0),
        CLASSMAPPER_FN(JSDocument, loadFont, 1),
        CLASSMAPPER_FN(JSDocument, getCanvasById, 1),
        CLASSMAPPER_FN(JSDocument, getCanvasByIdx, 1),
        CLASSMAPPER_FN(JSDocument, getScreenData, 0),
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
JSObject *JSDocument::RegisterObject(JSContext *cx)
{
    JSDocument::ExposeClass(cx, "NidiumDocument",
        NIDIUM_JSCLASS_HAS_SLOTS(1));

    JSDocument *jdoc = new JSDocument();
    JS::RootedObject documentObj(cx,
        JSDocument::CreateUniqueInstance(cx, jdoc, "document"));

    JS::RootedObject styleObj(
        cx, JS_NewPlainObject(cx));

    jdoc->m_Stylesheet = styleObj;

    JS::RootedValue objV(cx, JS::ObjectOrNullValue(jdoc->m_Stylesheet));

    /* implicitly root m_Stylesheet */
    JSUtils::SetSlot(documentObj, 0, objV);

    JS_SetProperty(cx, documentObj, "stylesheet", objV);

    return documentObj;
}
// }}}

} // namespace Binding
} // namespace Nidium
