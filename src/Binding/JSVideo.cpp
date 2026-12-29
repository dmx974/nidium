/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSVideo.h"

#include <cmath>

#include "Binding/JSAudioContext.h"
#include "Binding/JSAudioNode.h"
#include "Binding/JSCanvas2DContext.h"
#include "Binding/JSCanvas.h"
#include "Binding/JSUtils.h"
#include "Binding/NativeProfile.h"
#include "Frontend/Context.h"
#include "Graphics/SkiaContext.h"
#include "Graphics/CanvasHandler.h"
#include "Graphics/VideoFrameImage.h"
#include "Interface/SystemInterface.h"

#include "include/core/SkCanvas.h"
#include "include/core/SkImage.h"
#include "include/core/SkRect.h"

using namespace Nidium::AV;
using Nidium::Graphics::CanvasHandler;
using Nidium::Graphics::SkiaContext;
using Nidium::Graphics::CanvasContext;
using Nidium::Graphics::CanvasHandler;
using Nidium::Interface::SystemInterface;

namespace Nidium {
namespace Binding {

JSVideo::JSVideo(Canvas2DContext *canvasCtx, v8::Isolate *cx)
    : m_CanvasCtx(canvasCtx)
{
    m_Video = new Video((nl_global *)NidiumJS::GetContextPrivate(cx));
    m_Video->frameCallback(JSVideo::FrameCallback, this);
    m_CanvasCtx->getHandler()->addListener(this);

    this->listenSourceEvents(m_Video);
}

void JSVideo::onSourceMessage(const SharedMessages::Message &msg)
{
    if (msg.event() == NIDIUM_EVENT(CanvasHandler, RESIZE_EVENT)) {
        /* Also for a video with a fixed size : it's centered in the canvas */
        this->setSize(m_Width, m_Height);
        return;
    }

    switch (msg.event()) {
        case SOURCE_EVENT_PLAY:
            this->setSize(m_Width, m_Height);
            break;
        case SOURCE_EVENT_READY:
        case SOURCE_EVENT_ERROR:
            m_Opening = false;
            break;
        case SOURCE_EVENT_SEEK:
            /* The seeks the video took since are counted first */
            this->updateRoot();

            if (m_SeeksPending > 0) {
                m_SeeksPending--;
            }
            break;
        default:
            break;
    }

    /*
        What this event ends still keeps the object : the root is looked at
        again once the listeners of the event ran (fireJSEvent()).
    */
}

/*
    A video that plays, that is being opened or that seeks lives without
    anybody referring to it : its events are waited for. One that is paused
    or stopped is collected, with its canvas, when nothing refers to it.

    A seek is done by the thread of the video, and its "seek" event comes
    later : until 2026-12-21 a paused video that only its own listeners
    referred to could be collected meanwhile, and the event never came.
*/
void JSVideo::updateRoot()
{
    /* Each seek the video takes has a serial, and ends with one event */
    int serial = m_Video->m_SeeksAsked;

    if (serial != m_SeekSerial) {
        m_SeeksPending += serial - m_SeekSerial;
        m_SeekSerial = serial;
    }

    if (m_Opening || m_Video->m_Playing || m_SeeksPending > 0
        || m_Video->hasSeeks()) {
        this->root();
    } else {
        this->unroot();
    }
}

/* The size of what the video draws on, in the units of its context */
void JSVideo::getCanvasSize(float *width, float *height)
{
    CanvasHandler *handler = m_CanvasCtx->getHandler();

    if (!handler) {
        *width = *height = 0;
        return;
    }

    if (handler->hasSurfaceSize()) {
        /* A surface of its own : the layout says nothing about it */
        *width  = handler->m_SurfaceWidth;
        *height = handler->m_SurfaceHeight;
        return;
    }

    /* NaN until the canvas is laid out */
    float computedWidth  = handler->getComputedWidth();
    float computedHeight = handler->getComputedHeight();

    *width  = std::isfinite(computedWidth) ? computedWidth : 0;
    *height = std::isfinite(computedHeight) ? computedHeight : 0;
}

void JSVideo::FrameCallback(AVFrame *frame, void *custom)
{
    JSVideo *v = static_cast<JSVideo *>(custom);
    v->frameCallback(frame);
}

void JSVideo::frameCallback(AVFrame *avFrame)
{
    if (!avFrame) {
        /* The device was lost, and the picture with it : the same one comes again */
        m_FrameImage.reset();
        m_FrameColorFilter.reset();
        return;
    }

    SkiaContext *surface = m_CanvasCtx->getSkiaContext();
    v8::Isolate *cx        = m_Cx;
    float canvasWidth, canvasHeight;

    if (!surface) {
        return;
    }

    NIDIUM_PROFILE_SCOPE("a picture of a video");

    this->getCanvasSize(&canvasWidth, &canvasHeight);

    /* Drawn without any script involved */
    Core::Context::GetObject<Frontend::Context>(cx)->requestFrame();

    surface->setFillColor(0xFF000000);
    surface->drawRect(0, 0, canvasWidth, canvasHeight, 0);

    /* The GPU converts it to RGB, nothing refers to |avFrame| afterwards */
    sk_sp<SkImage> frame = Graphics::VideoFrameImage(
        Graphics::SkiaContext::GetGrContext(), avFrame);

    m_FrameImage       = frame;
    m_FrameColorFilter = Graphics::VideoFrameColorFilter(avFrame);

    if (frame) {
        SkPaint paint;

        /* HDR, for a display that isn't */
        paint.setColorFilter(m_FrameColorFilter);

        surface->willDrawTexture();
        surface->getCanvas()->drawImageRect(
            frame, SkRect::MakeXYWH(m_Left, m_Top, m_Video->m_Width, m_Video->m_Height),
            SkSamplingOptions(SkFilterMode::kLinear), &paint);
    }

    v8::Local<v8::Value> onframe;
    v8::Local<v8::Object> vobj = this->getJSObject();
    v8::Local<v8::Object> evObj;

    evObj = JSEvents::CreateEventObject(cx);
    JSObjectBuilder ev(cx, evObj);
    ev.set("video", vobj);
    /* The time of this picture in the file */
    ev.set("time", m_Video->m_LastPts);
    v8::Local<v8::Value> evjsval = ev.jsval();

    this->fireJSEvent("frame", evjsval);
}

void JSVideo::setSize(int width, int height)
{
    if (width <= 0) width = -1;
    if (height <= 0) height = -1;

    m_Width  = width;
    m_Height = height;

    if (!m_Video->m_CodecCtx) {
        // setSize will be called again when video is ready
        return;
    }

    /*
        Nothing until the canvas is laid out : the video then has no size, and
        this is called again when the canvas gets its own (RESIZE_EVENT).
    */
    float computedWidth, computedHeight;

    this->getCanvasSize(&computedWidth, &computedHeight);

    int canvasWidth  = static_cast<int>(computedWidth);
    int canvasHeight = static_cast<int>(computedHeight);

    if (canvasWidth <= 0 || canvasHeight <= 0) {
        return;
    }

    // Size the video preserving exact aspect ratio inside the canvas
    if (m_Width == -1 || m_Height == -1) {
        int videoWidth  = m_Video->m_CodecCtx->width;
        int videoHeight = m_Video->m_CodecCtx->height;

        if (videoWidth <= 0 || videoHeight <= 0) {
            return;
        }

        int maxWidth  = nidium_min(m_Width == -1 ? canvasWidth : m_Width, canvasWidth);
        int maxHeight = nidium_min(m_Height == -1 ? canvasHeight : m_Height, canvasHeight);
        double ratio  = nidium_max(videoHeight / (double)maxHeight,
                                   videoWidth / (double)maxWidth);

        width  = static_cast<int>(std::lround(videoWidth / ratio));
        height = static_cast<int>(std::lround(videoHeight / ratio));
    }

    if (height < canvasHeight) {
        m_Top = (canvasHeight - height) / 2;
    } else {
        m_Top = 0;
    }

    if (width < canvasWidth) {
        m_Left = (canvasWidth - width) / 2;
    } else {
        m_Left = 0;
    }

    m_Video->setSize(width, height);

    /* Immediately redraw the last decoded frame at the new aspect-fitted rect
       so resizing the window or container updates the video live (even while paused). */
    SkiaContext *surface = m_CanvasCtx ? m_CanvasCtx->getSkiaContext() : nullptr;
    if (surface && m_FrameImage && width > 0 && height > 0) {
        surface->setFillColor(0xFF000000);
        surface->drawRect(0, 0, computedWidth, computedHeight, 0);

        SkPaint paint;
        paint.setColorFilter(m_FrameColorFilter);
        surface->willDrawTexture();
        surface->getCanvas()->drawImageRect(
            m_FrameImage, SkRect::MakeXYWH(m_Left, m_Top, width, height),
            SkSamplingOptions(SkFilterMode::kLinear), &paint);

        if (m_Cx) {
            Core::Context::GetObject<Frontend::Context>(m_Cx)->requestFrame();
        }
    }
}

bool JSVideo::JS_getAudioNode(v8::Isolate *cx, JSCallArgs &args)
{
    JSAudioContext *jaudio = JSAudioContext::GetContext();
    if (!jaudio) {
        jaudio = JSAudioContext::GetContext(cx, 0, 0, 0);
    }

    if (this->m_AudioNode != nullptr) {
        v8::Local<v8::Object> retObj = this->m_AudioNode->getJSObject();
        args.rval().setObjectOrNull(retObj);
        return true;
    }

    VideoAudioSource *source = m_Video->getAudioNode(jaudio->m_Audio);

    if (source != nullptr) {
        this->m_AudioNode = new JSAudioNodeSourceVideo(cx, this, source);
        args.rval().setObjectOrNull(this->m_AudioNode->getJSObject());
    } else {
        args.rval().setNull();
    }

    return true;
}

void JSVideo::JS_nextFrame()
{
    this->m_Video->nextFrame();
}

void JSVideo::JS_prevFrame()
{
    this->m_Video->prevFrame();

    /* A seek : until its event */
    this->updateRoot();
}

bool JSVideo::JS_frameAt(v8::Isolate *cx, JSCallArgs &args)
{
    double time;
    bool keyframe = false;

    if (!ConvertArgs(cx, args, 1, &time, &keyframe)) {
        return false;
    }

    this->m_Video->frameAt(time, keyframe);

    /* A seek : until its event */
    this->updateRoot();

    return true;
}

bool JSVideo::JS_setSize(v8::Isolate *cx, JSCallArgs &args)
{
    uint32_t width, height;

    v8::Local<v8::Value> jwidth = args[0];
    v8::Local<v8::Value> jheight = args[1];

    if (jwidth->IsString()) {
        width = -1;
    } else if (jwidth->IsNumber()) {
        JSUtils::ToUint32(cx, jwidth, &width);
    } else {
        JSUtils::ReportError(cx, "Wrong argument type for width");
        return false;
    }

    if (jheight->IsString()) {
        height = -1;
    } else if (jheight->IsNumber()) {
        JSUtils::ToUint32(cx, jheight, &height);
    } else {
        JSUtils::ReportError(cx, "Wrong argument type for height");
        return false;
    }

    this->setSize(width, height);

    return true;
}

bool JSVideo::JSGetter_canvas(v8::Isolate *cx, JSRval vp)
{
    v8::Local<v8::Object> canvasObj = this->m_CanvasCtx->getJSObject();
    vp.setObjectOrNull(canvasObj);

    return true;
}

/*
    How the last frame was decoded : "gpu" (VideoToolbox, D3D11VA, drawn
    without leaving the GPU), "gpu-copy" (by the GPU, then copied to memory),
    "cpu", or null before the first frame.
*/
bool JSVideo::JSGetter_decoder(v8::Isolate *cx, JSRval vp)
{
    const char *name = nullptr;

    switch (m_Video->m_DecodePath) {
        case AV::Video::kDecodeCPU:
            name = "cpu";
            break;
        case AV::Video::kDecodeGPUCopied:
            name = "gpu-copy";
            break;
        case AV::Video::kDecodeGPU:
            name = "gpu";
            break;
        default:
            vp.setNull();
            return true;
    }

    v8::Local<v8::String> str = JSUtils::NewString(cx, name);
    if (str.IsEmpty()) {
        return false;
    }
    vp.setString(str);

    return true;
}

bool JSVideo::JSGetter_width(v8::Isolate *cx, JSRval vp)
{
    if (m_Video->m_CodecCtx) {
        vp.setInt32(m_Video->m_CodecCtx->width);
    } else {
        vp.setInt32(-1);
    }

    return true;
}

bool JSVideo::JSGetter_height(v8::Isolate *cx, JSRval vp)
{
    if (m_Video->m_CodecCtx) {
        vp.setInt32(this->m_Video->m_CodecCtx->height);
    } else {
        vp.setInt32(-1);
    }

    return true;
}

bool JSVideo::JSGetter_shownFrames(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_Video->m_ShownFrames.load());

    return true;
}

bool JSVideo::JSGetter_droppedFrames(v8::Isolate *cx, JSRval vp)
{
    vp.setNumber(m_Video->m_DroppedFrames.load());

    return true;
}

JSVideo *JSVideo::Constructor(v8::Isolate *cx, JSCallArgs &args,
                              v8::Local<v8::Object> obj)
{
    v8::Local<v8::Object> canvas;
    if (!ConvertArgs(cx, args, 1, &canvas)) {
        return nullptr;
    }

    JSCanvas *jscanvas = JSCanvas::GetInstance(canvas);
    if (!jscanvas) {
        JSUtils::ReportError(cx, "Video constructor argument must be Canvas");
        return nullptr;
    }

    CanvasHandler *handler = jscanvas->getHandler();

    if (!handler) {
        JSUtils::ReportError(cx, "Video constructor argument must be Canvas");
        return nullptr;
    }

    CanvasContext *ncc = handler->getContext();
    if (ncc == NULL || ncc->m_Mode != CanvasContext::CONTEXT_2D) {
        JSUtils::ReportError(
            cx,
            "Invalid canvas context. Did you called canvas.getContext('2d') ?");
        return nullptr;
    }

    JSVideo *vid     = new JSVideo(static_cast<Canvas2DContext *>(ncc), cx);
    vid->m_CanvasObj = canvas;

    return vid;
}

bool JSVideo::JS_open(v8::Isolate *cx, JSCallArgs &args)
{
    // Opening closes the current video, which deletes its audio source :
    // the node of the previous one can't be used anymore
    delete m_AudioNode;
    m_AudioNode = nullptr;
    m_FrameImage.reset();

    if (!JSAVSourceBase::JS__open(cx, args)) {
        return false;
    }

    /* Until "ready" or "error". What the video before was asked has no event anymore */
    m_Opening      = true;
    m_SeekSerial   = m_Video->m_SeeksAsked;
    m_SeeksPending = 0;
    this->updateRoot();

    return true;
}

bool JSVideo::JS_play(v8::Isolate *cx, JSCallArgs &args)
{
    bool ok = JSAVSourceBase::JS__play(cx, args);

    /* Also when it plays once it's opened (the event comes later) */
    this->updateRoot();

    return ok;
}

bool JSVideo::JS_close(v8::Isolate *cx, JSCallArgs &args)
{
    // The audio node needs to be released too
    delete m_AudioNode;
    m_AudioNode = nullptr;
    m_FrameImage.reset();

    bool ok = JSAVSourceBase::JS__close(cx, args);

    /* Nothing is waited for anymore : the seek that was going on has no event */
    m_Opening      = false;
    m_SeekSerial   = m_Video->m_SeeksAsked;
    m_SeeksPending = 0;
    this->updateRoot();

    return ok;
}

bool JSVideo::JSSetter_position(v8::Isolate *cx, v8::Local<v8::Value> vp)
{
    bool ok = JSAVSourceBase::JSSetter__position(cx, vp);

    /* A seek : until its event */
    this->updateRoot();

    return ok;
}

JSPropertySpec *JSVideo::ListProperties()
{
    static JSPropertySpec props[] = { CLASSMAPPER_PROP_G(JSVideo, canvas),
                                      CLASSMAPPER_PROP_G(JSVideo, width),
                                      CLASSMAPPER_PROP_G(JSVideo, height),
                                      CLASSMAPPER_PROP_G(JSVideo, shownFrames),
                                      CLASSMAPPER_PROP_G(JSVideo, droppedFrames),

                                      CLASSMAPPER_PROP_GS(JSVideo, position),
                                      CLASSMAPPER_PROP_G(JSVideo, duration),
                                      CLASSMAPPER_PROP_G(JSVideo, metadata),
                                      CLASSMAPPER_PROP_G(JSVideo, bitrate),
                                      CLASSMAPPER_PROP_G(JSVideo, decoder),
                                      JS_PS_END };

    return props;
}

JSFunctionSpec *JSVideo::ListMethods()
{
    static JSFunctionSpec funcs[] = { CLASSMAPPER_FN(JSVideo, open, 1),
                                      CLASSMAPPER_FN(JSVideo, play, 0),
                                      CLASSMAPPER_FN(JSVideo, pause, 0),
                                      CLASSMAPPER_FN(JSVideo, stop, 0),

                                      CLASSMAPPER_FN(JSVideo, close, 0),
                                      CLASSMAPPER_FN(JSVideo, getAudioNode, 0),
                                      CLASSMAPPER_FN_TYPED(JSVideo, nextFrame),
                                      CLASSMAPPER_FN_TYPED(JSVideo, prevFrame),
                                      CLASSMAPPER_FN(JSVideo, frameAt, 1),
                                      CLASSMAPPER_FN(JSVideo, setSize, 2),
                                      JS_FS_END };

    return funcs;
}

JSVideo::~JSVideo()
{
    m_IsReleased = true;

    delete m_AudioNode;

    delete m_Video;
}

void JSVideo::RegisterObject(v8::Isolate *cx)
{
    JSVideo::ExposeClass<1>(cx, "Video");
}

void JSVideo::RegisterAllObjects(v8::Isolate *cx)
{
    JSVideo::RegisterObject(cx);
    JSAudioNodeSourceVideo::RegisterObject(cx);
}

} // namespace Binding
} // namespace Nidium
