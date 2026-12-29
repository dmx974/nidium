/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Frontend/Context.h"
#include "Net/HTTPCache.h"
#include "Binding/NativeProfile.h"

#include <stdio.h>
#include <stdlib.h>
#include <stdbool.h>
#include <string.h>
#include <unistd.h>
#include <math.h>

#include <algorithm>

#include "Interface/SystemInterface.h"
#include "Binding/JSCanvas2DContext.h"
#include "Binding/JSCodeCache.h"
#include "Binding/JSDocument.h"
#include "Binding/JSProfiler.h"
#include "Binding/JSCanvas.h"
#include "Binding/JSAnimation.h"
#include "Binding/JSBackgroundEffect.h"
#include "Binding/JSBoxStyle.h"
#include "Binding/JSDisplay.h"
#include "Graphics/DisplayTree.h"
#include "Binding/JSParagraph.h"
#include "Binding/JSWindow.h"
#ifdef NIDIUM_WEBGPU
#include "Binding/JSWebGPU.h"
#endif
#include "Binding/JSProcess.h"
#include "Binding/JSImageData.h"
#include "Binding/JSNML.h"
#include "Binding/JSPath2D.h"
#include "Binding/JSTextLayout.h"

#include "Graphics/BoxContext.h"
#include "Graphics/CanvasHandler.h"
#include "Graphics/SkiaContext.h"
#include "Graphics/GLHeader.h"


#ifdef DEBUG
#include "Binding/JSDebug.h"
#endif

#ifdef NIDIUM_AUDIO_ENABLED
#include "Binding/JSAudio.h"
#include "Binding/JSAudioContext.h"
#include "Binding/JSAudioNode.h"
#include "Binding/JSVideo.h"
#endif

#ifdef NIDIUM_WEBGL_ENABLED
#include "Graphics/GLHeader.h"
#include "Graphics/GLState.h"
#include "Binding/JSWebGL.h"
#endif

#include "IO/EmbedStream.h"
#include "IO/SystemStream.h"
#include "Interface/UIInterface.h"
#include "include/core/SkRegion.h"
#include "include/core/SkRRect.h"
#include "include/core/SkSurface.h"
#include "include/core/SkPicture.h"
#include "include/utils/SkPaintFilterCanvas.h"
#ifdef NIDIUM_WINDOW_RENDERER
#include "Graphics/WindowRenderer.h"
#else
#include "include/gpu/ganesh/GrBackendSurface.h"
#include "include/gpu/ganesh/SkSurfaceGanesh.h"
#include "include/gpu/ganesh/gl/GrGLBackendSurface.h"
#endif

using Nidium::Core::SharedMessages;
using Nidium::Core::Path;
using Nidium::Core::Utils;

using Nidium::Interface::UIInterface;
using Nidium::Graphics::GLState;

using namespace Nidium::Graphics;
using namespace Nidium::Binding;
using namespace Nidium::IO;

namespace {

/*
    Draws on another canvas with paints that are more transparent : how a
    record that draws one shape gets the opacity of its canvas without
    being drawn in a layer first.
*/
class OpacityCanvas : public SkPaintFilterCanvas
{
public:
    explicit OpacityCanvas(SkCanvas *canvas) : SkPaintFilterCanvas(canvas)
    {
    }

    float m_Opacity = 1;

protected:
    bool onFilter(SkPaint &paint) const override
    {
        paint.setAlphaf(paint.getAlphaf() * m_Opacity);

        return true;
    }

    void onDrawPicture(const SkPicture *picture, const SkMatrix *matrix, const SkPaint *paint) override
    {
        if (!matrix && !paint) {
            /* A record inside the record (what was drawn before it was read) : not as a layer either */
            picture->playback(this);
        } else {
            SkPaintFilterCanvas::onDrawPicture(picture, matrix, paint);
        }
    }
};

} // namespace

namespace Nidium {
namespace Frontend {

/*
    What moves with a matrix (Context::Moving) : the canvases it takes for a texture to cost less than drawing
    them again, the frames what it shows has to stay the same before one is made (what changes at every other
    frame never gets one, and a record that was drawn again is first kept as an image, which is another content :
    CanvasRecord::cache()), the frames it's kept once nothing moves, the changes in a row after which it isn't
    tried anymore, and the longest side of a texture
*/
static constexpr size_t kMovingContent = 16;
/* NIDIUM_RECORD_CACHE_FRAMES of SkiaContext.cpp : change both */
static constexpr int kMovingSettled    = 3;
static constexpr int kMovingStill      = 4;
static constexpr int kMovingChanges    = 8;
static constexpr float kMovingSide     = 8192;

/* The tags are above INT32_MAX : MSVC gives an int to an enum without type */
enum : uint32_t
{
    NIDIUM_SCTAG_IMAGEDATA = NidiumJS::kSctag_Max,
};

// {{{ Logging
void Context::log(const char *str)
{
    /* The console is a window, only the main thread can use it */
    if (!this->isGenesisThread()) {
        char *copy = strdup(str);

        if (!this->postMessage(copy, kContextMessage_threadLog, true)) {
            free(copy);
        }
        return;
    }

    UIInterface::UIConsole *console = Interface::__NidiumUI->getConsole(true);
    if (console && !console->hidden()) {
        console->log(str);
    } else {
        Core::Context::log(str);
    }
}

void Context::onMessage(const Core::SharedMessages::Message &msg)
{
    switch (msg.event()) {
        case kContextMessage_threadLog:
            this->log(static_cast<char *>(msg.dataPtr()));
            free(msg.dataPtr());
            break;
        case kContextMessage_threadLogClear:
            this->logClear();
            break;
        case kContextMessage_threadLogShow:
            this->logShow();
            break;
        case kContextMessage_threadLogHide:
            this->logHide();
            break;
        default:
            Core::Context::onMessage(msg);
            break;
    }
}

void Context::logClear()
{
    if (!this->isGenesisThread()) {
        this->postMessage(static_cast<void *>(nullptr), kContextMessage_threadLogClear, true);
        return;
    }

    UIInterface::UIConsole *console = Interface::__NidiumUI->getConsole(true);
    if (console && !console->hidden()) {
        console->clear();
    }
}

void Context::logShow()
{
    if (!this->isGenesisThread()) {
        this->postMessage(static_cast<void *>(nullptr), kContextMessage_threadLogShow, true);
        return;
    }

    UIInterface::UIConsole *console = Interface::__NidiumUI->getConsole(true);
    if (console && console->hidden()) {
        console->show();
    }
}

void Context::logHide()
{
    if (!this->isGenesisThread()) {
        this->postMessage(static_cast<void *>(nullptr), kContextMessage_threadLogHide, true);
        return;
    }

    UIInterface::UIConsole *console = Interface::__NidiumUI->getConsole(true);
    if (console && !console->hidden()) {
        console->hide();
    }
}
// }}}

void Context::initStats()
{
    m_Stats.nframe           = 0;
    m_Stats.starttime        = Utils::GetTick();
    m_Stats.lastmeasuredtime = m_Stats.starttime;
    m_Stats.lastdifftime     = 0;
    m_Stats.cumulframe       = 0;
    m_Stats.cumultimems      = 0.f;
    m_Stats.fps              = 0.f;
    m_Stats.minfps           = UINT32_MAX;
    m_Stats.sampleminfps     = 0.f;

    memset(m_Stats.samples, 0, sizeof(m_Stats.samples));
}


Context::Context(nl_global *net)
    : Core::Context(net), m_RootHandler(NULL), m_DebugHandler(NULL),
#if DEBUG
      m_Debug2Handler(NULL),
#endif
      m_UI(NULL), m_NML(NULL), m_GLState(NULL),
      m_JSWindow(NULL), m_SizeDirty(false)
{
    this->requestFrame();

    m_YogaConfig = YGConfigNew();
    /*
        A child out of the flow that has no left (or top) starts at the edge
        of its parent, not after its padding : what Yoga did until its
        version 2, and what the applications and the framework expect (the
        layer of a pressed button covers the button).
        And an item can be made smaller than what it has : the automatic
        minimum size of CSS is for the boxes of setLayout().
    */
    CanvasHandler::ConfigureLayout(m_YogaConfig,
                                   static_cast<YGErrata>(YGErrataAbsolutePositionWithoutInsetsExcludesPadding
                                                         | YGErrataMinSizeUndefinedInsteadOfAuto));

    Binding::NidiumLocalContext *nlc = Binding::NidiumLocalContext::Get();
    nlc->ptr = (void *)new LocalContext();

    /* What is loaded by its URL, kept for the next time */
    if (const char *cache = Interface::SystemInterface::GetInstance()->getCacheDirectory()) {
        Net::HTTPCache::Enable(std::string(cache) + "http/");
    }

#ifdef NIDIUM_PACKAGE_EMBED
    // When nidium is packaged with the embedded resources, the embed://
    // prefix should be kept for correctly resolving the path of the files.
    Path::RegisterScheme(SCHEME_DEFINE("embed://", EmbedStream, true));
#else
    Path::RegisterScheme(SCHEME_DEFINE("embed://", EmbedStream, false));
#endif

    Path::RegisterScheme(SCHEME_DEFINE("system://", SystemStream, false));
    Path::RegisterScheme(SCHEME_DEFINE("user://", UserStream, false));
    Path::RegisterScheme(SCHEME_DEFINE("private://", PrivateStream, false));

    nl_init_pool_list(&m_CanvasEventsCanvas, 0, 8);

    m_JS->setStructuredCloneAddition(Context::WriteStructuredCloneOp,
                                     Context::ReadStructuredCloneOp);

    /* The scripts of the framework and of the application are compiled once */
    const char *cacheDir
        = Interface::SystemInterface::GetInstance()->getCacheDirectory();

    if (cacheDir) {
        m_JS->setCodeCache(Binding::JSCodeCache::Create(
            (std::string(cacheDir) + "v8-code/").c_str()));
    }

    v8::Local<v8::Object> globalObj = m_JS->m_Cx->GetCurrentContext()->Global();
}


void Context::setUIObject(Interface::UIInterface *ui, bool graphics)
{
    m_UI  = ui;
    m_NML = m_UI->m_Nml;

    if (graphics) {
        this->initGraphics();
    } else {
        m_GraphicsPending = true;
    }

    this->initStats();
    this->initHandlers(ui->getWidth(), ui->getHeight());
    this->loadNativeObjects(ui->getWidth(), ui->getHeight());
}

void Context::initGraphics()
{
    /* First : what follows asks for the UI and the GL state */
    m_GraphicsPending = false;

#ifndef NIDIUM_WINDOW_RENDERER
    /* Used to compile the shaders of the GLState */
    this->initShaderLang();

    GLState::CreateForContext(this);
#endif

    m_HasGraphics = true;

    /* A root canvas that was made before its window */
    if (m_RootHandler && m_RootHandler->getContext() == nullptr) {
        this->initRootContext();
    }
}

void Context::createPendingWindow() const
{
    /* Ends with initGraphics() */
    m_UI->ensureWindow();
}


void Context::removeDisplayTree(Graphics::DisplayTree *tree)
{
    m_DisplayTrees.erase(std::remove(m_DisplayTrees.begin(), m_DisplayTrees.end(), tree), m_DisplayTrees.end());
}

void Context::loadNativeObjects(int width, int height)
{
    assert(m_UI != NULL);

    v8::Isolate *cx = m_JS->m_Cx;

    Canvas2DContext::RegisterObject(cx);
    JSCanvas::RegisterObject(cx);
    JSImage::RegisterObject(cx);
    JSPath2D::RegisterObject(cx);
    JSTextLayout::RegisterObject(cx);
    JSTextStyle::RegisterObject(cx);
    JSParagraph::RegisterObject(cx);
    JSBackgroundEffect::RegisterObject(cx);
    JSAnimation::RegisterObject(cx);
    JSBoxStyle::RegisterObject(cx);
    JSDisplayTree::RegisterAllObjects(cx);
    JSImageData::RegisterObject(cx);
    JSNML::RegisterObject(cx);
#ifdef NIDIUM_AUDIO_ENABLED
    JSAudio::RegisterAllObjects(cx);
    JSVideo::RegisterAllObjects(cx);
#endif
#ifdef NIDIUM_WEBGL_ENABLED
    JSWebGLRenderingContext::RegisterAllObjects(cx);
#endif
    v8::Local<v8::Object> docObj = JSDocument::RegisterObject(cx);
    m_JSWindow = JSWindow::RegisterObject(cx, width, height, docObj);
#ifdef NIDIUM_WEBGPU
    JSWebGPU::RegisterObject(cx);
#endif

    JSProcess::RegisterObject(cx, m_UI->m_Argv, m_UI->m_Argc, 0);


#if DEBUG
    //createDebug2Canvas();
#endif
}

void Context::setWindowSize(int w, int h)
{
    assert(m_UI != NULL);

    if (m_UI->hasFixedSize()) {
        /* The one of the display : nothing changes (a size left dirty would ask for a frame at each refresh) */
        return;
    }

    m_SizeDirty = true;
    /* OS window */
    m_UI->setWindowSize((int)w, (int)h);
    /* Root canvases */
    this->sizeChanged(w, h);
}

void Context::setWindowFrame(int x, int y, int w, int h)
{
    assert(m_UI != NULL);

    if (m_UI->hasFixedSize()) {
        return;
    }

    m_SizeDirty = true;
    /* OS window */
    m_UI->setWindowFrame(static_cast<int>(x), static_cast<int>(y),
                         static_cast<int>(w), static_cast<int>(h));
    /* Root canvases */
    this->sizeChanged(w, h);
}

void Context::sizeChanged(int w, int h)
{
    assert(m_UI != NULL);

    if (!m_SizeDirty) {
        return;
    }

    m_SizeDirty = false;

    /* Skia GL */
    this->getRootHandler()->setSize(static_cast<int>(w), static_cast<int>(h));

    /* Notify JS window.on("resize") / window.addEventListener("resize") listeners */
    if (m_JS && m_JS->m_Cx) {
        JSWindow *win = JSWindow::GetObject(m_JS);
        if (win) {
            win->fireResize(w, h);
        }
    }

    /* Redraw */
    m_UI->refresh();
}

void Context::setContentTop(int top)
{
    m_BarTop = top < 0 ? 0 : top;

    this->applyContentTop();
}

void Context::keepSafeArea(bool keep)
{
    m_KeepsSafeArea = keep;

    this->applyContentTop();
}

bool Context::safeAreaChanged()
{
    int before = m_ContentTop;

    this->applyContentTop();

    return m_ContentTop != before;
}

void Context::applyContentTop()
{
    int top = m_BarTop;

    if (m_KeepsSafeArea && m_UI != NULL) {
        /* Whole points : what is under a part of a point is covered too */
        top += static_cast<int>(ceilf(nl_max(m_UI->getSafeArea()[0], 0.f)));
    }

    if (top == m_ContentTop || m_RootHandler == NULL) {
        return;
    }

    m_ContentTop = top;

    /*
        What is in the flow of the root starts under the bar and gets the
        height that is left. What is out of its flow stays where it is :
        the bar itself.
    */
    YGNodeStyleSetPadding(m_RootHandler->m_YogaRef, YGEdgeTop,
                          static_cast<float>(top));

    this->requestFrame();
}

void Context::createDebugCanvas()
{
    Canvas2DContext *context
        = static_cast<Canvas2DContext *>(m_RootHandler->getContext());
    static const int DEBUG_HEIGHT = 60;
    m_DebugHandler = new CanvasHandler(NAN, NAN, this);
    Canvas2DContext *ctx2d
        = new Canvas2DContext(m_DebugHandler, 1,
                              1, NULL, false);
    m_DebugHandler->setContext(ctx2d);
    ctx2d->setGLState(this->getGLState());

    m_RootHandler->addChild(m_DebugHandler);

    m_DebugHandler->setPropHeight(DEBUG_HEIGHT);
    m_DebugHandler->setPropRight(0);
    m_DebugHandler->setPropLeft(0);
    m_DebugHandler->setPropBottom(0);
    m_DebugHandler->setPositioning(CanvasHandler::COORD_ABSOLUTE);
    m_DebugHandler->setPropOpacity(0.8);
    m_DebugHandler->p_EventReceiver = false;
    ctx2d->getSkiaContext()->setFontType("monospace");
}

#if DEBUG
void Context::createDebug2Canvas()
{
    Canvas2DContext *context
        = static_cast<Canvas2DContext *>(m_RootHandler->getContext());
    static const int DEBUG_HEIGHT = 60;
    m_Debug2Handler = new CanvasHandler(context->getSkiaContext()->getWidth(),
                                        DEBUG_HEIGHT, this);
    Canvas2DContext *ctx2d = new Canvas2DContext(
        m_Debug2Handler, context->getSkiaContext()->getWidth(), DEBUG_HEIGHT, NULL,
        false);
    m_Debug2Handler->setContext(ctx2d);
    ctx2d->setGLState(this->getGLState());

    m_RootHandler->addChild(m_Debug2Handler);
    m_Debug2Handler->setPropRight(0);
    m_Debug2Handler->setPropBottom(0);
}
#endif

void Context::postDraw()
{
    if (JSDocument::m_ShowFPS && m_DebugHandler) {

        SkiaContext *s = (static_cast<Canvas2DContext *>(m_DebugHandler->getContext())
                   ->getSkiaContext());

        s->setFillColor(0xFF000000u);

        s->drawRect(0, 0, m_DebugHandler->getComputedWidth(),
                    m_DebugHandler->getComputedHeight(), 0);
        s->setFillColor(0xFFEEEEEEu);

        s->drawTextf(5, 12, "nidium build %s %s", __DATE__, __TIME__);
        s->drawTextf(5, 25, "Frame: %lld (%lldms)", m_Stats.nframe,
                     m_Stats.lastdifftime / 1000000LL);
        s->drawTextf(5, 38, "Time : %lldns",
                     m_Stats.lastmeasuredtime - m_Stats.starttime);
        s->drawTextf(5, 51, "FPS  : %.2f (%d/%d/%d)", m_Stats.fps,
                     m_Stats.composed, m_Stats.repaint, m_Stats.resize);

        s->setLineWidth(0.0);

        for (int i = 0; i < sizeof(m_Stats.samples) / sizeof(float); i++) {
            // s->drawLine(300 + i * 3, 55, 300 + i * 3, (40 / 60) *
            // m_Stats.samples[i]);
            s->setStrokeColor(0xFF004400u);
            s->drawLine(m_DebugHandler->getComputedWidth() - 20 - i * 3, 55,
                        m_DebugHandler->getComputedWidth() - 20 - i * 3, 20.f);
            s->setStrokeColor(0xFF00BB00u);
            s->drawLine(
                m_DebugHandler->getComputedWidth() - 20 - i * 3, 55,
                m_DebugHandler->getComputedWidth() - 20 - i * 3,
                nidium_min(60 - ((40.f / 62.f)
                                 * static_cast<float>(m_Stats.samples[i])),
                           55));
        }
        // s->setLineWidth(1.0);

        // s->translate(10, 10);
        // sprintf(fps, "%d fps", currentFPS);
        // s->system(fps, 5, 10);
        s->flush();
        m_DebugHandler->bringToFront();
    }
#if DEBUG
    if (m_Debug2Handler) {
        m_Debug2Handler->bringToFront();
        m_Debug2Handler->getContext()->clear();
        SkiaContext *rootctx
            = (static_cast<Canvas2DContext *>(m_Debug2Handler->getContext())
                   ->getSkiaContext());
        rootctx->save();

        rootctx->setFillColor("black");
        rootctx->drawText("DEBUG build", 10, 30);
        rootctx->setFillColor("white");
        rootctx->drawText("DEBUG build", 10, 45);
        rootctx->restore();
        rootctx->flush();
    }
#endif
}

/* TODO, move out */
void Context::callFrame()
{
    assert(m_JSWindow != NULL);

    uint64_t tmptime = m_FrameTime ? m_FrameTime : Utils::GetTick();
    m_FrameTime      = 0;

    /*
        The time of a frame never goes back, as on the web. It would : the display tells
        when its frame will be shown, which is after now, and a frame that isn't one of the
        display (the window resized by the user) is told now; and a tick that waited (the
        system keeps the loop for as long as an edge of the window is dragged, frames run
        from there meanwhile) goes on with the time it had before. What counts the time
        between two frames would find it negative, by seconds.
    */
    if (tmptime < m_LastFrameTime) {
        tmptime = m_LastFrameTime;
    }

    m_LastFrameTime = tmptime;
    m_Stats.nframe++;

    m_Stats.lastdifftime     = tmptime - m_Stats.lastmeasuredtime;
    m_Stats.lastmeasuredtime = tmptime;

    /* convert to ms */
    m_Stats.cumultimems += (float)m_Stats.lastdifftime / 1000000.f;
    m_Stats.cumulframe++;

    m_Stats.minfps = nidium_min(m_Stats.minfps, 1000.f/(m_Stats.lastdifftime/1000000.f));
    //printf("FPS : %f\n", 1000.f/(m_Stats.lastdifftime/1000000.f));

    //printf("Last diff : %f\n", (float)(m_Stats.lastdifftime/1000000.f));

    /* Sample every 1000ms */
    if (m_Stats.cumultimems >= 1000.f) {
        m_Stats.fps = 1000.f/(float)(m_Stats.cumultimems/(float)m_Stats.cumulframe);
        m_Stats.cumulframe = 0;
        m_Stats.cumultimems = 0.f;
        m_Stats.sampleminfps = m_Stats.minfps;
        m_Stats.minfps = UINT32_MAX;

        memmove(&m_Stats.samples[1], m_Stats.samples, sizeof(m_Stats.samples)-sizeof(float));

        m_Stats.samples[0] = m_Stats.fps;
    }

    /* What is animated has its value of this frame when the callbacks run */
    Animation::Frame(tmptime);
    m_JSWindow->callFrameCallbacks(tmptime);
}


void Context::rendered(uint8_t *pdata, int width, int height)
{
}

/*
    Frames drawn once the activity stopped : what a frame changes can need
    the next one (a layout read back by a script, a resize handled by the
    canvases at the next frame).
*/
#define NIDIUM_FRAMES_AFTER_ACTIVITY 3

void Context::requestFrame()
{
    m_FramesNeeded = NIDIUM_FRAMES_AFTER_ACTIVITY;
}

bool Context::isWindowDragAt(double x, double y) const
{
    /* The last canvas drawn at this point is the one that shows there */
    for (auto region = m_DragRegions.rbegin(); region != m_DragRegions.rend(); ++region) {
        if (region->rect.contains(x, y)) {
            return region->drag;
        }
    }

    return false;
}

bool Context::needsFrame()
{
    /* NIDIUM_CONTINUOUS_FRAMES=1 draws every frame, as it used to */
    static const bool continuous = getenv("NIDIUM_CONTINUOUS_FRAMES") != nullptr;

    /* Without what the hooks of the layout ran when they had nothing to do */
    uint64_t entryCount   = Binding::JSAutoEntry::Count() - (m_JSWindow ? m_JSWindow->idleEntries() : 0);
    uint64_t messageCount = Core::Messages::HandledCount();

    if (continuous || entryCount != m_FrameEntryCount
        || messageCount != m_FrameMessageCount || m_SizeDirty
        || (m_JSWindow && m_JSWindow->hasFrameCallbacks())
        || Animation::NeedsFrame(Utils::GetTick())) {
        this->requestFrame();
    }

    m_FrameEntryCount   = entryCount;
    m_FrameMessageCount = messageCount;

    if (m_FramesNeeded == 0) {
        return false;
    }

    m_FramesNeeded--;

    return true;
}

/*
    How many times the same picture is drawn before the frames are skipped.
    With OpenGL the window has two buffers that are swapped : both must have
    the picture (the back one is also what readScreenPixel() reads).
*/
#ifdef NIDIUM_WINDOW_RENDERER
#define NIDIUM_FRAMES_TO_FILL_WINDOW 1
#else
/* Drawn in the image of the window (SkiaContext::CreateGLSurface()) : once */
#define NIDIUM_FRAMES_TO_FILL_WINDOW (windowImage ? 1 : 2)
#endif

/*
    A frame that changes little only draws the parts of the window that
    changed, each one apart. Over this number they are drawn as one part
    (the rectangle that has them all).
*/
#define NIDIUM_MAX_REDRAW_AREAS 8

/* The frames kept by getFrameRecords() */
#define NIDIUM_FRAME_RECORDS 600

/*
    The time spent in the slices of the garbage collector, given to the next
    record of a frame (the slices run from the loop, between the frames)
*/
static uint64_t s_GCSliceStart = 0;
static uint64_t s_GCNanos      = 0;
static bool s_GCSliceInstalled = false;

/* V8 tells when each pause of its collector starts and ends (a slice of an incremental marking is one) */
static void RecordGCStart(v8::Isolate *, v8::GCType, v8::GCCallbackFlags, void *)
{
    s_GCSliceStart = Utils::GetTick();
}

static void RecordGCEnd(v8::Isolate *, v8::GCType, v8::GCCallbackFlags, void *)
{
    if (s_GCSliceStart) {
        s_GCNanos += Utils::GetTick() - s_GCSliceStart;
        s_GCSliceStart = 0;
    }
}

/*
    The scrolls of a gesture that goes on are for the canvas it started on,
    wherever the mouse is now (out of the window too): they don't wait for the
    canvases to be drawn to know which one is under the mouse, and what they
    scroll is drawn by this frame, not by the next one. The start of a
    gesture, and the notches of a wheel, need the canvas under the mouse
    (CanvasHandler::handleScroll()).
*/
void Context::scrollLatched()
{
    for (InputEvent &ev : *m_InputHandler.getEvents()) {
        if (ev.getType() != InputEvent::kScroll_type || !(ev.m_data[6] & InputEvent::kScrollFlag_Gesture)) {
            continue;
        }

        CanvasHandler *target = m_InputHandler.getCurrentScrollHandler();

        /* What follows the start of another gesture is for what that one finds */
        if (ev.m_data[4] == InputEvent::kScrollState_start || !target) {
            break;
        }

        ev.m_data[5] = 1; // consumed
        target->scrollFromEvent(&ev);
    }
}

bool Context::frame(bool draw)
{
    NIDIUM_PROFILE_SCOPE("a frame (its self time: the layout, the composition, drawing the window)");

    if (Graphics::SkiaContext::IsDeviceLost()) {
        /* Nothing to draw with (UIInterface::recoverDevice()) */
        return false;
    }

    /*
        NIDIUM_CONTINUOUS_FRAMES=1 draws every frame, as it used to, and
        NIDIUM_NO_FRAME_SKIP=1 every frame that is run, even when the window
        already shows it (to compare)
    */
    static const bool continuous = getenv("NIDIUM_CONTINUOUS_FRAMES") != nullptr
                                   || getenv("NIDIUM_NO_FRAME_SKIP") != nullptr;

    LayerizeContext ctx;
    Canvas2DContext *rootctx;
    /* The lists of the frame before, empty if a frame is running (see the header) */
    std::vector<ComposeContext> compList = std::move(m_CompListScratch);
    /* Kept, emptied, for the next frame : a frame that JS runs meanwhile makes its own */
    std::vector<Graphics::ComposeMatrices> matrices = std::move(m_MatricesScratch);

    matrices.clear();
    ctx.m_Matrices = &matrices;

    /* What has a matrix, with all it has (Graphics::ComposeGroup) : few frames have any */
    std::vector<Graphics::ComposeGroup> given;

    ctx.m_Groups = &given;

    compList.clear();

    /* isInFrame() until any return */
    struct InFrame
    {
        bool &m_Flag;
        bool m_Prev;
        explicit InFrame(bool &flag) : m_Flag(flag), m_Prev(flag)
        {
            m_Flag = true;
            /* Read by the thread of the profiler */
            Binding::JSProfiler::SetInFrame(true);
        }
        ~InFrame()
        {
            m_Flag = m_Prev;
            Binding::JSProfiler::SetInFrame(m_Prev);
        }
    } inFrame(m_InFrame);

    ctx.reset();

    rootctx = (Canvas2DContext *)m_RootHandler->m_Context;

    assert(m_UI != NULL);

    m_FrameCount++;

#ifndef NIDIUM_WINDOW_RENDERER
    this->beginGPUTiming();
#endif

    /*
        NIDIUM_FRAME_TIMING=1 prints the time of each step of the frames
        (averages over 120 frames) : JS (requestAnimationFrame), layout,
        layerize (paint), composition list, drawing, flush of Skia (the
        commands given to the GPU), events
    */
    static const bool timing = getenv("NIDIUM_FRAME_TIMING") != nullptr;
    /* The steps, then the slices of the collector (8) */
    static double timeSums[9];
    static int timeFrames = 0;
    /* The steps are also kept in the record of the frame (getFrameRecords()) */
    uint64_t frameStart = Utils::GetTick();
    uint64_t timeMark   = frameStart;
    uint64_t pixelsBefore = m_PixelsDrawn;
    float stepMs[8]     = { 0, 0, 0, 0, 0, 0, 0, 0 };
    auto timeStep = [&](int step) {
        uint64_t now = Utils::GetTick();
        double ms    = (now - timeMark) / 1000000.;

        stepMs[step] += static_cast<float>(ms);
        if (timing) {
            timeSums[step] += ms;
        }
        timeMark = now;
    };

    /* The wait for the GPU, before the tick (UIInterface::waitForGPU()) */
    stepMs[7]   = static_cast<float>(m_GPUWaitMs);
    if (timing) {
        timeSums[7] += m_GPUWaitMs;
    }
    m_GPUWaitMs = 0;

    /* Before the callbacks: they see what was scrolled, and so does the layout */
    this->scrollLatched();

    /* Call requestAnimationFrame */
    this->callFrame();
    /* Then what has something to prepare for the layout (the boxes of a document) */
    m_JSWindow->callBeforeLayout();

    /* The boxes of the nodes that changed, natively (see Graphics::DisplayTree) */
    if (!m_DisplayTrees.empty()) {
        NIDIUM_PROFILE_SCOPE("display trees: boxes and text (flush)");

        for (size_t i = 0; i < m_DisplayTrees.size(); i++) {
            m_DisplayTrees[i]->flush();
        }
    }
    if (draw) {
        this->postDraw();
    }

    /*
        Exec the pending events a second time in case
        there are resize in the requestAnimationFrame
    */
    m_CanvasOrderedEvents.clear();

    timeStep(0);
    m_RootHandler->computeLayoutPositions();
    /*
        What is placed from the result of the layout (the boxes inside the
        lines of a text) : laid out again, until nothing moves
    */
    for (int pass = 0; pass < 4; pass++) {
        bool again = m_JSWindow->callAfterLayout();

        for (size_t i = 0; i < m_DisplayTrees.size(); i++) {
            again = m_DisplayTrees[i]->place() || again;
        }

        if (!again) {
            break;
        }

        /* What was done after the layout can have changed the nodes of a tree (a box that is given a canvas) */
        for (size_t i = 0; i < m_DisplayTrees.size(); i++) {
            m_DisplayTrees[i]->flush();
        }

        m_RootHandler->computeLayoutPositions();
    }
    timeStep(1);

    /* Build the composition list, and the list of what shows for isWindowDragAt() */
    m_DragRegions.clear();
    m_RootHandler->layerize(ctx, compList, draw, getCurrentFrame());
    timeStep(2);


    float ratio = Interface::SystemInterface::GetInstance()->backingStorePixelRatio();

    std::vector<Composed> composed = std::move(m_ComposedScratch);
    std::vector<Composition> composition = std::move(m_CompositionSpare);
    std::vector<ComposedMore> composedMore = std::move(m_ComposedMoreScratch);

    /*
        What a frame holds (pictures, images) isn't kept past it : on every
        return the lists are emptied and given back for the next frame
    */
    struct GiveBack
    {
        Context *m_Ctx;
        std::vector<ComposeContext> &m_CompList;
        std::vector<Composed> &m_Composed;
        std::vector<Composition> &m_Composition;
        std::vector<ComposedMore> &m_More;
        std::vector<Graphics::ComposeMatrices> &m_Matrices;
        ~GiveBack()
        {
            m_More.clear();
            m_Matrices.clear();
            m_Ctx->m_ComposedMoreScratch = std::move(m_More);
            m_Ctx->m_MatricesScratch     = std::move(m_Matrices);
            m_CompList.clear();
            m_Composed.clear();
            m_Ctx->m_CompListScratch   = std::move(m_CompList);
            m_Ctx->m_ComposedScratch   = std::move(m_Composed);
            m_Ctx->m_CompositionSpare  = std::move(m_Composition);
        }
    } giveBack{ this, compList, composed, composition, composedMore, matrices };

    auto mix = [](uint64_t hash, uint64_t value) {
        /* The finalizer of splitmix64 */
        hash += value + 0x9e3779b97f4a7c15;
        hash = (hash ^ (hash >> 30)) * 0xbf58476d1ce4e5b9;
        hash = (hash ^ (hash >> 27)) * 0x94d049bb133111eb;

        return hash ^ (hash >> 31);
    };
    auto mixFloat = [&mix](uint64_t hash, float value) {
        uint32_t bits;

        memcpy(&bits, &value, sizeof(bits));

        return mix(hash, bits);
    };

    composed.clear();
    composed.resize(compList.size());
    composedMore.clear();
    /* One per canvas at most : they don't move */
    composedMore.reserve(compList.size());

    auto moreOf = [&composedMore](Composed &item) -> ComposedMore & {
        if (!item.more) {
            item.more = &composedMore.emplace_back();
        }

        return *item.more;
    };

    /*
        What the window shows in |rect| before a canvas is drawn : a number
        made of everything that was drawn there before it (the canvases of
        |composition|, the |count| first ones). The same canvases with the same pixels at the
        same place give the same number. |sure| is left false when one of them
        can't tell what it displays.
    */
    auto underOf = [&composition, &mix, &mixFloat](size_t count, const SkIRect &rect, uint64_t under, bool *sure) {
        under = mix(under, static_cast<uint64_t>(rect.left()) << 32 | static_cast<uint32_t>(rect.top()));
        under = mix(under, static_cast<uint64_t>(rect.right()) << 32 | static_cast<uint32_t>(rect.bottom()));

        for (size_t i = 0; i < count; i++) {
            const Composition &before = composition[i];

            if (before.content == 0) {
                *sure = false;
                break;
            }

            auto reads = [&rect](const int32_t *bounds) {
                return SkIRect::Intersects(rect, SkIRect::MakeLTRB(bounds[0], bounds[1], bounds[2], bounds[3]));
            };

            if (before.effect != 0 && reads(before.effectBounds)) {
                under = mix(under, before.effect);
                under = mixFloat(under, before.opacity);

                /* What of it shows */
                for (float value : before.clip) {
                    under = mixFloat(under, value);
                }
            }

            if (!reads(before.bounds)) {
                continue;
            }

            under = mix(under, reinterpret_cast<uintptr_t>(before.context));
            under = mix(under, before.content);
            /* Its size, its transformation, and whether it's drawn from the texture of what moves */
            under = mix(under, before.size);
            under = mix(under, before.shape);
            under = mix(under, before.moving);

            for (float value : { before.left, before.top, before.opacity, before.clip[0], before.clip[1], before.clip[2],
                                 before.clip[3] }) {
                under = mixFloat(under, value);
            }
        }

        return under;
    };

    /* Every canvas tells whether its pixels changed */
    bool known = true;

    composition.resize(compList.size());

    const SkISize windowSize = rootctx->getSkiaContext()->getCanvas()->getBaseLayerSize();

    /*
        What the canvas |i| displays. |simple| : by a thread of its own (Core::Parallel), only for what is a box and
        nothing else, false for the others, which are done after in their order : an effect reads what is before it
    */
    auto describe = [&](size_t i, bool simple) {
        const ComposeContext &com = compList[i];
        CanvasContext *canvasctx  = com.handler->m_Context;
        Composed &item            = composed[i];
        SkRect area               = SkRect::MakeEmpty();

        if (simple && (com.transformed || com.handler->getBackgroundEffect() || (canvasctx && !com.handler->getBoxContext()))) {
            return false;
        }

        /* A box (see CanvasHandler::setBox()) has no context : its canvas identifies it */
        Composition key = { canvasctx ? static_cast<const void *>(canvasctx)
                                      : static_cast<const void *>(com.handler),
                            0, 0, com.left, com.top,
                            static_cast<float>(com.opacity), { 0, 0, 0, 0 }, { 0, 0, 0, 0 } };
        auto addSize = [&mix, &key](float a, float b) {
            uint32_t bits[2];

            memcpy(&bits[0], &a, sizeof(float));
            memcpy(&bits[1], &b, sizeof(float));
            key.size = mix(key.size, static_cast<uint64_t>(bits[0]) << 32 | bits[1]);
        };
        /* The clip is folded in what is drawn, but for a transformed canvas */
        bool clipHere = com.needClip && !com.transformed;

        if (com.transformed) {
            /* The matrices are in pixels of the window : in pixels of the device */
            auto device = [ratio](const SkMatrix &m) {
                SkMatrix d = SkMatrix::Scale(ratio, ratio);

                d.preConcat(m);
                d.preScale(1 / ratio, 1 / ratio);

                return d;
            };

            const Graphics::ComposeMatrices &at = matrices[com.matrices];
            ComposedMore &more                  = moreOf(item);
            float values[9];

            item.transformed = true;
            more.matrix      = device(at.matrix);
            more.clipMatrix  = device(at.clipMatrix);
            more.matrix.get9(values);
            for (float value : values) {
                key.shape = mixFloat(key.shape, value);
            }
        }

        if (com.needClip) {
            key.clip[0] = com.clip.m_fLeft;
            key.clip[1] = com.clip.m_fTop;
            key.clip[2] = com.clip.m_fRight;
            key.clip[3] = com.clip.m_fBottom;
            key.kind    = 1;

            /* Whole pixels, as a scissor */
            item.clip = SkRect::MakeLTRB(
                roundf(com.clip.m_fLeft * ratio), roundf(com.clip.m_fTop * ratio),
                roundf(com.clip.m_fRight * ratio), roundf(com.clip.m_fBottom * ratio));
        }

        if (!canvasctx) {
            if (com.handler->hasBox()) {
                /* A box, drawn by nidium (CanvasHandler::drawBox()) */
                float width, height;

                com.handler->boxArea(ratio, &width, &height, &key.content);
                key.kind |= 8;

                item.box     = true;
                item.boxArea = SkRect::MakeWH(width, height);

                /*
                    Its border and its shadow are drawn around it, in its coating or not : a part of
                    what it can change, or what is drawn again in its shadow would erase it there
                */
                SkRect around;

                if (com.handler->boxAround(ratio, &around)) {
                    item.boxArea.join(around);
                }

                area = item.boxArea.makeOffset(com.left * ratio, com.top * ratio);

                if (clipHere && !area.intersect(item.clip)) {
                    area.setEmpty();
                }
            } else {
                /* Only an effect, or the "paint" listener of another canvas took it away (setBox(null)) */
                item.empty  = true;
                key.kind   |= 8;
                key.content = 1;
            }
        } else if (com.handler->getBoxContext() && !com.transformed
                   && com.handler->getBoxContext()->composeQuads(&item.quads, &item.picture, &area, &key.content)
                   && (com.opacity >= 1.0 || (item.quads->size() == 1 && !item.picture))) {
            /* A box of CSS : its style is drawn with the other boxes, then its text */
            key.kind |= 32;

            area.offset(com.left * ratio, com.top * ratio);

            if (clipHere && !area.intersect(item.clip)) {
                area.setEmpty();
            }
        } else if (simple) {
            item = Composed();

            return false;
        } else if ((item.quads = nullptr, item.picture = canvasctx->composePicture(com.opacity, &item.flat))) {
            /* Another record each time something is drawn */
            key.kind |= 2;
            key.content = item.picture->uniqueID();

            /* Nothing out of the surface it would have */
            area = item.picture->cullRect().makeOffset(com.left * ratio, com.top * ratio);

            if (clipHere && !area.intersect(item.clip)) {
                area.setEmpty();
            }
        } else {
            CanvasContext::Composed info;

            item.image = canvasctx->composeImage(&info);

            if (item.image || info.late) {
                /* A late image is made when the canvas is drawn : its size is known */
                const SkISize imageSize = item.image ? item.image->dimensions() : info.size;

                key.kind |= 4;
                key.content = info.content;
                addSize(info.origin.x(), info.origin.y());
                addSize(imageSize.width(), imageSize.height());

                ComposedMore &more = moreOf(item);

                /* The image starts before the canvas when it has more (deformed vertices) */
                more.src = SkRect::Make(imageSize);
                more.dst = more.src.makeOffset(com.left * ratio + info.origin.x(),
                                               com.top * ratio + info.origin.y());

                /* How many pixels of the image a pixel of the window is */
                float stretchX = 1, stretchY = 1;

                if (com.handler->isStretched()) {
                    /* A surface with its own size, or its own pixels per point, is stretched to its canvas */
                    more.dst = SkRect::MakeXYWH(com.left * ratio, com.top * ratio,
                                                com.handler->getComputedWidth() * ratio,
                                                com.handler->getComputedHeight() * ratio);

                    addSize(more.dst.width(), more.dst.height());

                    if (more.dst.isEmpty()) {
                        item.hidden = true;
                    } else {
                        stretchX = more.src.width() / more.dst.width();
                        stretchY = more.src.height() / more.dst.height();
                    }
                }

                if (info.late) {
                    /*
                        What it reads of the window : its canvas and |reach| around it, as everything
                        that is drawn before it leaves them. The image is the same one while that is
                        the same and the canvas has nothing else to show.
                    */
                    CanvasContext::Backdrop reads;

                    reads.windowSize = windowSize;
                    reads.at = com.handler->isStretched()
                                   ? more.dst
                                   : SkRect::MakeXYWH(com.left * ratio, com.top * ratio,
                                                      info.surface.width(), info.surface.height());

                    if (item.transformed) {
                        /* What holds it : right for a canvas that is moved or scaled */
                        reads.at = more.matrix.mapRect(reads.at);
                    }

                    reads.rect = reads.at.makeOutset(info.reach, info.reach).roundOut();

                    if (!reads.rect.intersect(SkIRect::MakeSize(windowSize))) {
                        reads.rect.setEmpty();
                    }

                    bool sure   = true;
                    reads.under = underOf(i, reads.rect, 3, &sure);

                    if (!sure) {
                        reads.under = 0;
                    }

                    item.late       = true;
                    more.reads      = reads.rect;
                    more.readsAt    = reads.at;
                    more.readsUnder = reads.under;
                    item.readsAgain = canvasctx->lateReads(reads);
                    key.content     = canvasctx->lateContent(reads);
                }

                if (item.hidden) {
                    more.dst.setEmpty();
                } else if (clipHere) {
                    SkRect visible = more.dst;

                    if (visible.intersect(item.clip)) {
                        more.src = SkRect::MakeXYWH((visible.left() - more.dst.left()) * stretchX,
                                                    (visible.top() - more.dst.top()) * stretchY,
                                                    visible.width() * stretchX,
                                                    visible.height() * stretchY);
                        more.dst = visible;
                    } else {
                        item.hidden = true;
                        more.dst.setEmpty();
                    }
                }

                area = more.dst;
            } else if (info.content) {
                /*
                    Drawn with preComposeOn() (WebGL on OpenGL), but it tells
                    whether it changed : at its size
                */
                key.kind |= 16;
                key.content = info.content;
                const int width  = static_cast<int>(com.handler->getComputedWidth() * ratio);
                const int height = static_cast<int>(com.handler->getComputedHeight() * ratio);

                addSize(width, height);

                /* Where it draws : its canvas (the damage of the window) */
                area = SkRect::MakeXYWH(com.left * ratio, com.top * ratio, width, height);

                if (clipHere && !area.intersect(item.clip)) {
                    area.setEmpty();
                }
            } else if (info.empty) {
                /* Known, and the same until it has an image */
                item.empty  = true;
                key.kind   |= 32;
                key.content = 1;
            }
        }

        if (key.content == 0) {
            known = false;
        }

        if (item.transformed && !area.isEmpty()) {
            /* Where it is on the window */
            area = item.more->matrix.mapRect(area);

            if (com.needClip && !area.intersect(item.more->clipMatrix.mapRect(item.clip))) {
                area.setEmpty();
            }
        }

        if (!area.isEmpty()) {
            /* With the pixels its edges are smoothed on */
            item.bounds = area.roundOut().makeOutset(1, 1);

            key.bounds[0] = item.bounds.left();
            key.bounds[1] = item.bounds.top();
            key.bounds[2] = item.bounds.right();
            key.bounds[3] = item.bounds.bottom();
        }

        if (const BackgroundEffect *effect = com.handler->getBackgroundEffect()) {
            const SkRect box = SkRect::MakeXYWH((com.left + com.handler->p_Coating) * ratio,
                                                (com.top + com.handler->p_Coating) * ratio,
                                                com.handler->getComputedWidth() * ratio,
                                                com.handler->getComputedHeight() * ratio);
            const float spread = static_cast<float>(effect->spread() * ratio);
            /* Where it's drawn : around its box, as the canvas is transformed */
            ComposedMore &more = moreOf(item);
            const SkRect whole = item.transformed ? more.matrix.mapRect(box.makeOutset(spread, spread))
                                                  : box.makeOutset(spread, spread);
            SkRect visible     = whole;

            /* The clip of a transformed canvas is in a space of its own : applied when it's drawn */
            if (visible.intersect(SkRect::Make(windowSize)) && (!clipHere || visible.intersect(item.clip))) {
                item.effect    = effect;
                more.effectBox = box;
                key.effect     = mix(effect->version(), 1);

                for (float value : { box.left(), box.top(), box.width(), box.height(),
                                     static_cast<float>(com.handler->getBackgroundRadius()) }) {
                    key.effect = mixFloat(key.effect, value);
                }

                if (item.transformed) {
                    key.effect = mix(key.effect, key.shape);
                }

                const SkIRect around = visible.roundOut().makeOutset(1, 1);

                item.bounds.join(around);
                key.effectBounds[0] = around.left();
                key.effectBounds[1] = around.top();
                key.effectBounds[2] = around.right();
                key.effectBounds[3] = around.bottom();

                if (effect->readsBackdrop()) {
                    /*
                        What it reads : everything that was drawn there before it. The same canvases with the same pixels
                        at the same place give the same backdrop, that its canvas kept (and what is drawn over it, or next
                        to it, doesn't matter).
                    */
                    more.backdrop = whole.roundOut();
                    (void)more.backdrop.intersect(SkIRect::MakeSize(windowSize));
                    bool sure  = true;
                    more.under = underOf(i, more.backdrop, mix(effect->filterId(), 2), &sure);

                    key.effect = mix(key.effect, more.under);

                    if (!sure) {
                        more.under = 0;
                    }
                }
            }
        }

        composition[i] = key;

        return true;
    };

    /*
        What moves with a matrix and is drawn from its texture by this frame (see Moving) : the canvases from
        |first|, before |end|
    */
    struct MovingGroup
    {
        size_t first, end;
        Moving *moving;
        uint64_t content;
        /* Its matrix (pixels of the device), where its root is, and the pixels of the window it can change */
        SkMatrix matrix;
        SkPoint origin;
        SkIRect bounds;
        /* A clip of what is around it, which the texture is drawn in */
        bool clipped;
        SkRect clip;
        SkMatrix clipMatrix;
        /* What each of its canvases is drawn with in the texture : from there in |movingClips| */
        size_t clips;
    };

    /* How a canvas of a group is drawn in its texture */
    struct MovingClip
    {
        enum Kind : uint8_t {
            kWhole,
            /* In |rect|, of the space of the group */
            kClipped,
            /* By the clip the texture is drawn in */
            kOuter,
            /* Nothing of it shows */
            kSkipped
        } kind = kWhole;
        SkRect rect = SkRect::MakeEmpty();
        /* What it draws, in the space of the group */
        SkRect area = SkRect::MakeEmpty();
    };

    std::vector<MovingGroup> groups;
    std::vector<MovingClip> movingClips;
    bool moves = false;
    /* NIDIUM_NO_MOVING_TEXTURE=1 draws all of it at each frame (to compare) */
    static const bool noMoving = getenv("NIDIUM_NO_MOVING_TEXTURE") != nullptr;

    /* Whether a group is drawn from a texture, once all it has was described */
    auto decide = [&](const Graphics::ComposeGroup &group) {
        if (noMoving || group.end - group.first < kMovingContent) {
            return;
        }

        SkMatrix matrix = SkMatrix::Scale(ratio, ratio);
        float values[9];
        uint64_t shape = 1;

        matrix.preConcat(group.matrix);
        matrix.preScale(1 / ratio, 1 / ratio);
        matrix.get9(values);
        for (float value : values) {
            shape = mixFloat(shape, value);
        }

        auto [found, added] = m_Moving.try_emplace(group.root);
        Moving &moving      = found->second;
        const bool moved    = !added && moving.shape != shape;

        moving.shape = shape;
        moving.frame = m_FrameCount;
        moving.still = moved ? 0 : std::min(moving.still, kMovingStill) + 1;

        if (moving.still > kMovingStill) {
            /* At rest : drawn by itself, as sharp as it can be, and what it showed isn't looked at */
            moving.image.reset();
            moving.refused = false;
            moving.content = 0;
            moving.settled = 0;
            moving.changes = 0;

            return;
        }

        /* Something has to see that it doesn't move anymore */
        moves = true;

        if (moving.refused) {
            return;
        }

        const SkPoint origin = SkPoint::Make(group.left * ratio, group.top * ratio);
        const size_t clips   = movingClips.size();
        /* What the texture holds, from the root of the group */
        SkRect holds     = SkRect::MakeEmpty();
        uint64_t content = 1;
        bool outer       = false;
        SkRect outerClip = SkRect::MakeEmpty();
        SkMatrix outerMatrix, toGroup;
        bool can = matrix.invert(&toGroup);
        /* A place in the group, the same whatever the group was added to it and taken from it */
        auto placed = [](double value) { return static_cast<float>(round(value * 64)); };

        movingClips.resize(clips + (group.end - group.first));

        for (size_t i = group.first; can && i < group.end; i++) {
            const ComposeContext &com = compList[i];
            const Composed &item      = composed[i];
            const Composition &key    = composition[i];
            MovingClip &clip          = movingClips[clips + i - group.first];

            /*
                A matrix in it, what is drawn behind a canvas or reads the window, a canvas that can't tell
                what it shows or has a program of OpenGL : drawn as they are
            */
            if (!com.transformed || !item.more || matrices[com.matrices].matrix != group.matrix || key.content == 0
                || com.handler->getBackgroundEffect() || item.late || item.quads
                || !(item.box || item.picture || item.image || item.empty)) {
                can = false;
                break;
            }

            SkRect area = item.empty || item.hidden ? SkRect::MakeEmpty()
                          : item.box ? item.boxArea.makeOffset(com.left * ratio, com.top * ratio)
                          : item.picture ? item.picture->cullRect().makeOffset(com.left * ratio, com.top * ratio)
                                         : item.more->dst;

            if (area.isEmpty()) {
                clip.kind = MovingClip::kSkipped;
                continue;
            }

            if (com.needClip) {
                const SkMatrix &clipMatrix = item.more->clipMatrix;

                if (matrices[com.matrices].clipMatrix == group.matrix) {
                    /* A clip of the group : drawn in the texture */
                    clip.kind = MovingClip::kClipped;
                    clip.rect = item.clip;
                } else if (clipMatrix.rectStaysRect() && clipMatrix.mapRect(item.clip).contains(matrix.mapRect(area))) {
                    /* One of what is around it, which cuts nothing of this canvas */
                } else if (!outer || (item.clip == outerClip && clipMatrix == outerMatrix)) {
                    /* One that cuts : the texture is drawn in it */
                    outer       = true;
                    outerClip   = item.clip;
                    outerMatrix = clipMatrix;
                    clip.kind   = MovingClip::kOuter;
                } else {
                    /* Another one : in the texture if it's a rectangle there */
                    SkMatrix local = toGroup;

                    local.preConcat(clipMatrix);
                    if (!local.rectStaysRect()) {
                        can = false;
                        break;
                    }

                    clip.kind = MovingClip::kClipped;
                    clip.rect = local.mapRect(item.clip);
                }
            }

            if (clip.kind == MovingClip::kClipped && clip.rect.contains(area)) {
                /* It cuts nothing : the same picture as without it */
                clip.kind = MovingClip::kWhole;
            }

            content = mix(content, reinterpret_cast<uintptr_t>(key.context));
            content = mix(content, key.content);
            content = mix(content, key.size);
            content = mix(content, static_cast<uint64_t>(key.kind));

            /* Where it is in the group : a group that is moved as a whole shows the same thing */
            for (float value : { placed(com.left - group.left), placed(com.top - group.top), static_cast<float>(com.opacity),
                                 placed(area.width()), placed(area.height()) }) {
                content = mixFloat(content, value);
            }

            if (clip.kind == MovingClip::kClipped) {
                for (float value : { placed(clip.rect.left() - origin.x()), placed(clip.rect.top() - origin.y()),
                                     placed(clip.rect.right() - origin.x()), placed(clip.rect.bottom() - origin.y()) }) {
                    content = mixFloat(content, value);
                }

                if (!area.intersect(clip.rect)) {
                    clip.kind = MovingClip::kSkipped;
                    continue;
                }
            }

            clip.area = area;
            holds.join(area.makeOffset(-origin.x(), -origin.y()));
        }

        if (can && outer) {
            /* The clip the texture is drawn in has to change nothing of the canvases that don't have it */
            const SkRect onWindow = outerMatrix.mapRect(outerClip);

            for (size_t i = clips; can && i < movingClips.size(); i++) {
                const MovingClip &clip = movingClips[i];

                if (clip.kind == MovingClip::kWhole || clip.kind == MovingClip::kClipped) {
                    can = outerMatrix.rectStaysRect() && onWindow.contains(matrix.mapRect(clip.area));
                }
            }
        }

        holds = SkRect::Make(holds.roundOut());

        const float wanted = matrix.getMaxScale();
        const float width = holds.width(), height = holds.height();
        const bool fits = width * height <= 2.f * windowSize.width() * windowSize.height()
                          && std::max(width, height) <= kMovingSide;
        const bool same = can && moving.content == content;

        moving.content = content;
        moving.settled = same ? moving.settled + 1 : 0;

        if (!can || (!holds.isEmpty() && !fits) || (!same && ++moving.changes > kMovingChanges)) {
            moving.refused = true;
            moving.image.reset();

            return;
        }

        if (moving.settled < kMovingSettled || holds.isEmpty() || !(wanted > 0)) {
            moving.image.reset();

            return;
        }

        /*
            The one that is there is kept while it has from one to two times the pixels the matrix asks for : a
            larger one is made when it has less, so what is shown is never less sharp than drawn by itself
        */
        if (moving.image && moving.drawn == content && moving.bounds == holds
            && (wanted <= moving.scale * 1.001f || moving.capped) && wanted >= moving.scale / 2) {
            moving.changes = 0;
        } else {
            const float scale = wanted > 0.5f && wanted <= 1.001f ? 1 : wanted * 1.25f;
            /* A larger one is only less sharp */
            const float most = std::max(1.f, std::min(sqrtf(3.f * windowSize.width() * windowSize.height() / (width * height)),
                                                      kMovingSide / std::max(width, height)));

            moving.image.reset();
            moving.bounds = holds;
            moving.capped = scale > most;
            moving.scale  = std::min(scale, most);
        }

        /* Another picture than the canvases drawn one by one, and than another texture */
        const uint64_t tag = mixFloat(content, moving.scale) | 1;
        SkIRect all        = SkIRect::MakeEmpty();

        for (size_t i = group.first; i < group.end; i++) {
            Composed &item   = composed[i];
            Composition &key = composition[i];

            key.moving = tag;

            if (item.bounds.isEmpty()) {
                continue;
            }

            /* A pixel of the texture can be a little more than one of the window : what is smoothed reaches further */
            item.bounds.outset(2, 2);
            key.bounds[0] = item.bounds.left();
            key.bounds[1] = item.bounds.top();
            key.bounds[2] = item.bounds.right();
            key.bounds[3] = item.bounds.bottom();

            all.join(item.bounds);
        }

        groups.push_back({ group.first, group.end, &moving, content, matrix, origin, all, outer, outerClip, outerMatrix, clips });
    };

    /* A group is decided once its last canvas was described : what is over it reads the window with it (underOf()) */
    size_t decided = 0;
    auto describedUntil = [&](size_t count) {
        while (decided < given.size() && given[decided].end <= count) {
            decide(given[decided++]);
        }
    };

    /* The ones that aren't simple, in their order */
    std::vector<size_t> others;
    const int listParts = static_cast<int>(std::clamp<size_t>(compList.size() / 1024, 1, Core::Parallel::Threads()));

    if (listParts > 1) {
        std::vector<std::vector<size_t>> left(listParts);

        Core::Parallel::Run(listParts, [&](int part) {
            for (size_t i = compList.size() * part / listParts, end = compList.size() * (part + 1) / listParts; i < end; i++) {
                if (!describe(i, true)) {
                    left[part].push_back(i);
                }
            }
        });
        for (const std::vector<size_t> &some : left) {
            others.insert(others.end(), some.begin(), some.end());
        }
        /* What is in a group has a matrix : none of it is simple */
        for (size_t i : others) {
            describe(i, false);
            describedUntil(i + 1);
        }
    } else {
        for (size_t i = 0; i < compList.size(); i++) {
            describe(i, false);
            describedUntil(i + 1);
        }
    }

    describedUntil(compList.size());

    /* The ones that aren't groups anymore : a canvas that went, that has no matrix, that isn't shown */
    std::erase_if(m_Moving, [this](const auto &one) { return one.second.frame != m_FrameCount; });

    if (moves) {
        this->requestFrame();
    }

    /*
        The pixels that differ between two frames : where the canvases that
        changed (content, place, clip, opacity), came or went were and are.
        False when it can't be told : the order of the canvases changed.
    */
    auto damageBetween = [](const std::vector<Composition> &before,
                            const std::vector<Composition> &after, SkRegion *out) {
        std::vector<SkIRect> rects;

        auto addBounds = [&rects](const int32_t *bounds) {
            SkIRect rect = SkIRect::MakeLTRB(bounds[0], bounds[1], bounds[2], bounds[3]);

            if (!rect.isEmpty()) {
                rects.push_back(rect);
            }
        };

        auto add = [&addBounds](const Composition &item) {
            addBounds(item.bounds);
            addBounds(item.effectBounds);
        };

        /* What is over an effect changes far more often than the effect */
        auto addChange = [&addBounds](const Composition &item, const Composition &now) {
            /* Where it is, its clip and its opacity are the ones of both */
            if (!item.sameContent(now)) {
                addBounds(item.bounds);
                addBounds(now.bounds);
            }

            if (!item.sameEffect(now) || item.opacity != now.opacity
                || !std::equal(item.clip, item.clip + 4, now.clip)) {
                addBounds(item.effectBounds);
                addBounds(now.effectBounds);
            }
        };

        /* Most of the time : the same canvases, some were drawn or moved */
        bool aligned = before.size() == after.size();

        for (size_t i = 0; aligned && i < before.size(); i++) {
            aligned = before[i].context == after[i].context;
        }

        if (aligned) {
            for (size_t i = 0; i < before.size(); i++) {
                if (!(before[i] == after[i])) {
                    addChange(before[i], after[i]);
                }
            }
        } else {
            std::unordered_map<const void *, size_t> index;
            std::vector<bool> matched(before.size(), false);
            size_t last = 0;
            bool any    = false;

            index.reserve(before.size());

            for (size_t i = 0; i < before.size(); i++) {
                if (!index.emplace(before[i].context, i).second) {
                    return false;
                }
            }

            for (const Composition &item : after) {
                auto found = index.find(item.context);

                if (found == index.end()) {
                    /* New */
                    add(item);
                    continue;
                }

                size_t i = found->second;

                if (matched[i] || (any && i < last)) {
                    /* Above what it was under */
                    return false;
                }

                matched[i] = true;
                last       = i;
                any        = true;

                if (!(before[i] == item)) {
                    addChange(before[i], item);
                }
            }

            for (size_t i = 0; i < before.size(); i++) {
                if (!matched[i]) {
                    /* Gone */
                    add(before[i]);
                }
            }
        }

        if (rects.empty()) {
            out->setEmpty();
        } else if (rects.size() > 256) {
            SkIRect all = rects[0];

            for (const SkIRect &rect : rects) {
                all.join(rect);
            }

            out->setRect(all);
        } else {
            out->setRects(rects.data(), static_cast<int>(rects.size()));
        }

        return true;
    };

    /*
        The same canvases with the same pixels at the same place : the window
        already shows this frame. Nothing is drawn, and nothing is presented :
        JS code that changes nothing of what is displayed (a timer, drawing on
        a hidden canvas) costs the layout and this list, not a frame.
    */
    timeStep(3);

    /* The canvases that changed since the last frame drawn (for the record of the frame) */
    uint32_t changedCount = static_cast<uint32_t>(composition.size());

    const bool trace = m_TraceUntil && m_FrameCount <= m_TraceUntil;
    std::vector<FrameRecord::Change> changes;
    const bool sameCount = composition.size() == m_Drawn.size();
    if (sameCount || trace) {
        changedCount = 0;
        for (size_t i = 0; i < composition.size(); i++) {
            const auto &c = composition[i];
            if (sameCount && c == m_Drawn[i]) continue;
            changedCount++;
            if (!trace || changes.size() >= 64) continue;

            // Compare slots only when their identity is stable. A new ordered
            // list invalidates the slot comparison, not every canvas' content.
            int mask = 64;
            if (sameCount && c.context == m_Drawn[i].context) {
                const auto &prev = m_Drawn[i];
                mask = 0;
                if (c.content != prev.content || c.kind != prev.kind) mask |= 1;
                if (c.left != prev.left || c.top != prev.top) mask |= 2;
                if (c.opacity != prev.opacity) mask |= 4;
                if (memcmp(c.clip, prev.clip, sizeof(c.clip))) mask |= 8;
                if (c.shape != prev.shape) mask |= 16;
                if (c.size != prev.size || !mask) mask |= 32;
            }
            changes.push_back({ compList[i].handler->getIdentifier(), c.kind, mask,
                c.bounds[0] / ratio, c.bounds[1] / ratio,
                (static_cast<float>(c.bounds[2]) - c.bounds[0]) / ratio,
                (static_cast<float>(c.bounds[3]) - c.bounds[1]) / ratio });
        }
    }

    std::vector<float> damageRects;
    bool partialFrame = false;
#ifndef NIDIUM_WINDOW_RENDERER
    /*
        The framebuffer of the image of the window (OpenGL), which keeps what
        was drawn in it : 0 when it's the one of the window, whose content
        isn't known after a swap
    */
    uint32_t windowFBO = rootctx->getSkiaContext()->getWindowFBO();
    bool windowImage   = windowFBO != 0;
#endif
    bool sameSize = windowSize.width() == m_DrawnWidth && windowSize.height() == m_DrawnHeight;
    bool same     = known && !m_ForceDraw && draw && sameSize && composition == m_Drawn;
    bool drawn    = !same || m_DrawnTimes < NIDIUM_FRAMES_TO_FILL_WINDOW || continuous
                    || m_UI->getFBO() != 0;

    /*
        Something changed : only where it did is drawn (see below), when it
        can be told. |whole| : the window is drawn again entirely.
    */
    SkRegion damage;
    bool whole = true;

    /* NIDIUM_NO_PARTIAL_REDRAW=1 draws the whole window (to compare) */
    static const bool noPartial = getenv("NIDIUM_NO_PARTIAL_REDRAW") != nullptr;
#ifdef NIDIUM_WINDOW_RENDERER
    bool keepsContent = true;
#else
    bool keepsContent = windowImage;
#endif

    if (drawn && !same && known && m_DrawnKnown && !m_ForceDraw && draw && sameSize && !continuous
        && !noPartial && keepsContent && m_DrawnTimes > 0 && m_UI->getFBO() == 0) {
        whole = !damageBetween(m_Drawn, composition, &damage);

        if (!whole && damage.isEmpty()) {
            /* What changed has no pixel in the window (out of its clip, no size) */
            std::swap(m_Drawn, composition);
            drawn            = false;
        }
    }

#ifdef NIDIUM_WINDOW_RENDERER
    if (drawn && m_UI->getWindowRenderer() && m_UI->getWindowRenderer()->isLost()) {
        /*
            Lost while the callbacks ran : what is drawn then keeps something of the device, which can't be made
            again. The window is drawn whole once it was (remakeGraphics())
        */
        return false;
    }
#endif

    if (drawn) {
        m_DrawnTimes = same ? m_DrawnTimes + 1 : 1;
        m_DrawnKnown = known;
        std::swap(m_Drawn, composition);
        m_ForceDraw  = false;
        m_DrawnFrameCount++;

        m_UI->makeMainGLCurrent();

        /*
            The parts of the window to draw : none means all of it.

            With a WindowRenderer the window has a few images, used in turn,
            and each one keeps what was drawn in it : the one this frame draws
            in shows the window as it was 2 or 3 frames ago. What has to be
            drawn in it is what changed since, which each image accumulates
            (WindowRenderer::addDamage()). The rest is left as it is : the
            canvases that aren't in these parts aren't drawn at all.
            With OpenGL the image of the window is only one, it already shows
            the last frame : what changed since is drawn.
        */
        std::vector<SkIRect> areas;
        SkRegion redraw;
#ifdef NIDIUM_WINDOW_RENDERER
        Graphics::WindowRenderer *renderer = m_UI->getWindowRenderer();

        if (renderer) {
            if (whole) {
                renderer->damageAll();
            } else {
                renderer->addDamage(damage);
            }
        }

        /* The image of the window this frame is drawn in */
        rootctx->getSkiaContext()->useNextWindowSurface(&redraw);
        bool partialImage = renderer != nullptr;
        uint32_t frameFBO = 0;
#else
        if (!whole) {
            redraw = damage;
        }
        bool partialImage = windowImage;
        uint32_t frameFBO = windowImage ? windowFBO : static_cast<uint32_t>(m_UI->getFBO());
#endif
        SkCanvas *rootCanvas = rootctx->getSkiaContext()->getCanvas();
        SkISize size         = rootCanvas->getBaseLayerSize();
        SkIRect window       = SkIRect::MakeSize(size);

        m_DrawnWidth  = size.width();
        m_DrawnHeight = size.height();

        if (partialImage && !whole && size == windowSize) {
            redraw.op(window, SkRegion::kIntersect_Op);

            for (SkRegion::Iterator it(redraw); !it.done(); it.next()) {
                areas.push_back(it.rect());

                if (areas.size() > NIDIUM_MAX_REDRAW_AREAS) {
                    /* As one */
                    areas.assign(1, redraw.getBounds());
                    break;
                }
            }

            /*
                An effect whose backdrop has to be made again reads pixels that are drawn by this frame : what is in the
                window around a part is an older frame, with what was over the effect. The part where it's drawn has all
                of what it reads. (An effect that kept its backdrop reads nothing.)
            */
            for (bool again = true; again;) {
                again = false;

                for (size_t i = 0; i < composed.size(); i++) {
                    const Composed &item = composed[i];

                    SkIRect read = SkIRect::MakeEmpty();

                    if (!item.more) {
                        /* It reads nothing */
                        continue;
                    }

                    if (!item.more->backdrop.isEmpty()
                        && !(item.more->under != 0 && compList[i].handler->backdrop().signature == item.more->under)) {
                        read = item.more->backdrop;
                    }

                    if (item.late && item.readsAgain) {
                        /* A shader that reads the window, the same way */
                        read.join(item.more->reads);
                    }

                    if (read.isEmpty()) {
                        continue;
                    }

                    /* With the pixels its edges are smoothed on : a part that has only these draws it too */
                    SkIRect all = read;
                    bool drawn  = false;

                    all.join(item.bounds);
                    (void)all.intersect(window);

                    for (const SkIRect &area : areas) {
                        drawn = drawn || (SkIRect::Intersects(area, item.bounds) && !area.contains(all));
                    }

                    if (!drawn) {
                        continue;
                    }

                    for (size_t j = 0; j < areas.size();) {
                        if (SkIRect::Intersects(areas[j], all)) {
                            all.join(areas[j]);
                            areas.erase(areas.begin() + j);
                            /* It's larger : the ones before may be in it now */
                            j = 0;
                        } else {
                            j++;
                        }
                    }

                    areas.push_back(all);
                    again = true;
                }
            }

            if (areas.empty() || (areas.size() == 1 && areas[0] == window)) {
                areas.clear();
            }
        }

        /* The textures of what moves, the first time and when what it shows or its scale changed */
        for (MovingGroup &group : groups) {
            Moving &moving = *group.moving;

            if (moving.image) {
                continue;
            }

            const SkISize pixels = SkSize::Make(moving.bounds.width() * moving.scale, moving.bounds.height() * moving.scale).toCeil();
            sk_sp<SkSurface> surface
                = rootCanvas->makeSurface(SkImageInfo::Make(pixels, rootCanvas->imageInfo().colorType(), kPremul_SkAlphaType,
                                                            rootCanvas->imageInfo().refColorSpace()));

            if (!surface) {
                /* Drawn one by one, as before */
                continue;
            }

            SkCanvas *into = surface->getCanvas();

            into->clear(SK_ColorTRANSPARENT);
            into->scale(moving.scale, moving.scale);
            into->translate(-(group.origin.x() + moving.bounds.left()), -(group.origin.y() + moving.bounds.top()));

            /* As compose() draws what has a matrix, without the matrix */
            for (size_t i = group.first; i < group.end; i++) {
                const ComposeContext &com = compList[i];
                const Composed &item      = composed[i];

                const MovingClip &clip    = movingClips[group.clips + i - group.first];

                if (clip.kind == MovingClip::kSkipped) {
                    continue;
                }

                const bool inside = clip.kind == MovingClip::kClipped;

                if (item.box && !inside
                    && com.handler->drawPlainBox(into, ratio, com.opacity, com.left * ratio, com.top * ratio)) {
                    continue;
                }

                into->save();

                if (inside) {
                    into->clipRect(clip.rect, true);
                }

                if (item.box) {
                    into->translate(com.left * ratio, com.top * ratio);
                    into->clipRect(item.boxArea, true);
                    com.handler->drawBox(into, ratio, com.opacity);
                } else if (item.picture) {
                    into->translate(com.left * ratio, com.top * ratio);
                    into->clipRect(item.picture->cullRect(), true);

                    if (com.opacity < 1.0) {
                        SkPaint paint;

                        paint.setAlphaf(com.opacity);
                        into->drawPicture(item.picture, nullptr, &paint);
                    } else {
                        into->drawPicture(item.picture);
                    }
                } else if (item.image) {
                    SkPaint paint;

                    paint.setAlphaf(com.opacity);
                    paint.setAntiAlias(true);
                    into->drawImageRect(item.image, item.more->src, item.more->dst, SkSamplingOptions(SkFilterMode::kLinear),
                                        &paint, SkCanvas::kFast_SrcRectConstraint);
                }

                into->restore();
            }

            /* Nothing is drawn on it anymore */
            moving.image = Graphics::ImageOfSurface(surface.get());
            moving.drawn = group.content;
            m_MovingCount++;
        }

        /*
            Compose the canvases on |canvas|, the framebuffer of the window :
            all of it, or only its |area|. Skia draws them, each run of
            canvases as one set of images (one flush for the frame), but for
            the ones with their own OpenGL program (a shader, WebGL) that are
            drawn directly : Skia is flushed before and gets its state back
            after. |fbo| : the framebuffer of |canvas|, where these ones draw.
        */
        auto compose = [&](SkCanvas *canvas, const SkIRect *area, uint32_t fbo, bool fresh = false) {
            std::vector<SkCanvas::ImageSetEntry> images;
            images.reserve(compList.size());
            /* Made when a translucent record is drawn, see below */
            std::unique_ptr<OpacityCanvas> translucent;

            auto drawImages = [&]() {
                if (images.empty()) {
                    return;
                }

                canvas->experimental_DrawEdgeAAImageSet(
                    images.data(), images.size(), nullptr, nullptr,
                    SkSamplingOptions(SkFilterMode::kLinear), nullptr,
                    SkCanvas::kFast_SrcRectConstraint);

                images.clear();
            };

            canvas->save();
            /* The positions are in device pixels */
            canvas->resetMatrix();

            if (area) {
                /* Whole pixels : a scissor */
                canvas->clipIRect(*area);
            }

            /* A window with a backdrop shows it where nothing is drawn */
            canvas->clear(m_UI->isWindowTransparent() ? SK_ColorTRANSPARENT
                                                      : SK_ColorWHITE);

            const bool softRound = m_UI->needsSoftRoundedClip()
                                   && m_UI->getWindowCornerRadius() > 0;
            SkRRect windowRR;
            bool drewRawGL = false;
            if (softRound) {
                float cr = m_UI->getWindowCornerRadius() * ratio;
                windowRR = SkRRect::MakeRectXY(
                    SkRect::MakeWH(static_cast<float>(size.width()),
                                   static_cast<float>(size.height())),
                    cr, cr);
                canvas->save();
                canvas->clipRRect(windowRR, SkClipOp::kIntersect, true);

                /* Transparent for its corners only */
                if (strcmp(m_UI->getWindowBackdrop(), "none") == 0) {
                    canvas->drawColor(SK_ColorWHITE);
                }
            }

            /* Draws a canvas over what was drawn before it */
            auto drawCanvas = [&](size_t i) {
                const ComposeContext &com = compList[i];
                CanvasContext *canvasctx  = com.handler->m_Context;
                Composed &item            = composed[i];

                /* |needClip| : the clip of the canvas is to be applied by what draws it */
                auto drawItem = [&](bool needClip) {

                    if (item.box) {
                        drawImages();

                        if (!needClip
                            && com.handler->drawPlainBox(canvas, ratio, com.opacity,
                                                         com.left * ratio, com.top * ratio)) {
                            return;
                        }

                        canvas->save();

                        if (needClip) {
                            canvas->clipRect(item.clip);
                        }

                        canvas->translate(com.left * ratio, com.top * ratio);
                        /* What it draws : a translucent one is drawn in a layer of this size */
                        canvas->clipRect(item.boxArea, item.transformed);

                        com.handler->drawBox(canvas, ratio, com.opacity);

                        canvas->restore();

                        return;
                    }

                    if (item.picture && com.opacity < 1.0 && item.flat && !item.transformed) {
                        /*
                            One shape of a translucent canvas : its opacity is given
                            to its paint. A layer for each such canvas is what costs
                            the most when hundreds of them move (20 us each).
                        */
                        drawImages();

                        if (!translucent) {
                            /* It takes the clip and the matrix |canvas| has now, and follows what it's told */
                            translucent = std::make_unique<OpacityCanvas>(canvas);
                        }

                        translucent->m_Opacity = static_cast<float>(com.opacity);
                        translucent->save();

                        if (needClip) {
                            translucent->clipRect(item.clip);
                        }

                        translucent->translate(com.left * ratio, com.top * ratio);
                        translucent->clipRect(item.picture->cullRect());
                        item.picture->playback(translucent.get());
                        translucent->restore();

                        return;
                    }

                    if (item.empty) {
                        return;
                    }

                    if (item.picture) {
                        /* A canvas without surface : what was drawn on it is drawn here */
                        SkRect bounds = item.picture->cullRect();

                        drawImages();

                        canvas->save();

                        if (needClip) {
                            canvas->clipRect(item.clip);
                        }

                        canvas->translate(com.left * ratio, com.top * ratio);
                        /* Nothing out of the surface it would have */
                        canvas->clipRect(bounds, item.transformed);

                        if (com.opacity < 1.0) {
                            /* As a whole : what it draws can overlap */
                            SkPaint paint;

                            paint.setAlphaf(com.opacity);
                            canvas->drawPicture(item.picture, nullptr, &paint);
                        } else {
                            canvas->drawPicture(item.picture);
                        }

                        canvas->restore();

                        return;
                    }

                    if (item.image) {
                        if (item.hidden) {
                            return;
                        }

                        /* Between two pixels the edges are smoothed */
                        bool aligned = item.more->dst.left() == roundf(item.more->dst.left())
                                       && item.more->dst.top() == roundf(item.more->dst.top());

                        if (item.transformed) {
                            SkPaint paint;

                            paint.setAlphaf(com.opacity);
                            paint.setAntiAlias(true);
                            canvas->drawImageRect(item.image, item.more->src, item.more->dst,
                                                  SkSamplingOptions(SkFilterMode::kLinear),
                                                  &paint, SkCanvas::kFast_SrcRectConstraint);
                            return;
                        }

                        images.emplace_back(item.image, item.more->src, item.more->dst,
                                            static_cast<float>(com.opacity),
                                            aligned ? SkCanvas::kNone_QuadAAFlags
                                                    : SkCanvas::kAll_QuadAAFlags);

                        return;
                    }

                    drawImages();

                    /* What Skia still has to draw : on the canvas, then on the window */
                    canvasctx->flush();
                    rootctx->flush();
#ifndef NIDIUM_WINDOW_RENDERER
                    if (canvas != rootCanvas && canvas->getSurface()) {
                        /* NIDIUM_VERIFY_REDRAW : the window drawn apart */
                        Graphics::SubmitToGPU(SkiaContext::GetGrContext(), canvas->getSurface());
                    }
#endif
                    rootctx->resetGLContext();
    #ifdef NIDIUM_WINDOW_RENDERER
                    /* Nothing has an OpenGL program */
                    return;
    #endif
                    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
                    drewRawGL = true;

                    /*
                        Its clip is given to OpenGL (a scissor) : Skia's state
                        isn't used. Only a part of the window is drawn : that
                        part too, nothing it draws may land out of it.
                    */
                    SkRect part = area ? SkRect::Make(*area) : SkRect::MakeEmpty();

                    if (item.transformed) {
                        SkRect clip = item.more->clipMatrix.mapRect(item.clip);

                        if (area && (!com.needClip || !clip.intersect(part))) {
                            clip = com.needClip ? SkRect::MakeEmpty() : part;
                        }

                        if (clip.isEmpty() && (com.needClip || area)) {
                            return;
                        }

                        canvasctx->preComposeOn(rootctx, com.left, com.top, com.opacity,
                                                com.zoom, nullptr, &item.more->matrix,
                                                (com.needClip || area) ? &clip : nullptr);
                    } else {
                        Rect clip = needClip ? com.clip
                                             : Rect{ part.left() / ratio, part.top() / ratio,
                                                     part.bottom() / ratio, part.right() / ratio };

                        if (area && needClip
                            && !clip.intersect(part.left() / ratio, part.top() / ratio,
                                               part.right() / ratio, part.bottom() / ratio)) {
                            return;
                        }

                        canvasctx->preComposeOn(rootctx, com.left, com.top, com.opacity,
                                                com.zoom, (needClip || area) ? &clip : nullptr);
                    }

                    /* The state of OpenGL isn't the one Skia left */
                    rootctx->getSkiaContext()->resetGrBackendContext();
                };

                bool effectiveNeedClip = com.needClip;
                if (effectiveNeedClip && (!item.transformed || item.more->clipMatrix.isIdentity())
                    && item.clip.contains(SkRect::Make(item.bounds))) {
                    /* Element is completely inside the axis-aligned clip rect */
                    effectiveNeedClip = false;
                }

                if (!item.transformed) {
                    drawItem(effectiveNeedClip);
                    return;
                }

                /* Transformed : fast path when unclipped, else clip in clip space */
                drawImages();
                if (!effectiveNeedClip) {
                    canvas->setMatrix(item.more->matrix);
                    drawItem(false);
                    drawImages();
                    canvas->resetMatrix();
                    return;
                }

                canvas->save();
                canvas->setMatrix(item.more->clipMatrix);
                canvas->clipRect(item.clip, !item.more->clipMatrix.isIdentity());
                canvas->setMatrix(item.more->matrix);
                drawItem(false);
                drawImages();
                canvas->restore();
            };

            /* The boxes that wait, and what waits because it's over them (see BoxBatch) */
            auto drawWaiting = [&]() {
                if (!m_Boxes.empty()) {
                    drawImages();
                    m_Boxes.flush(canvas, drawCanvas, drawImages);
                }
            };

            m_Boxes.begin(canvas->getBaseLayerSize(), compList.size(),
                          [&](size_t i, std::vector<BoxQuad> *made, BoxBatch::Source *source) {
                const ComposeContext &com = compList[i];
                const Composed &item      = composed[i];

                if (area && !SkIRect::Intersects(item.bounds, *area)) {
                    /* Not in this part of the window */
                    return false;
                }

                if (item.quads) {
                    source->quads = item.quads;
                } else if (item.box && !item.transformed && BoxBatch::IsEnabled()
                           && com.handler->boxQuads(ratio, static_cast<float>(com.opacity), made)) {
                    source->quads = made;
                } else {
                    return false;
                }

                source->offset  = { com.left * ratio, com.top * ratio };
                source->clip    = SkRect::Make(item.bounds);
                source->opacity = static_cast<float>(com.opacity);

                return true;
            });

            size_t group = 0;

            for (size_t i = 0; i < compList.size(); i++) {
                while (group < groups.size() && groups[group].end <= i) {
                    group++;
                }

                if (group < groups.size() && groups[group].first == i && groups[group].moving->image) {
                    /* What moves with a matrix : all it has at once, from its texture */
                    const MovingGroup &all = groups[group];
                    const Moving &moving   = *all.moving;

                    i = all.end - 1;

                    if (area && !SkIRect::Intersects(all.bounds, *area)) {
                        continue;
                    }

                    /* What waits is under it */
                    drawWaiting();
                    drawImages();

                    SkPaint paint;

                    paint.setAntiAlias(true);
                    canvas->save();

                    if (all.clipped) {
                        canvas->setMatrix(all.clipMatrix);
                        canvas->clipRect(all.clip, !all.clipMatrix.isIdentity());
                    }

                    canvas->setMatrix(all.matrix);
                    canvas->drawImageRect(moving.image,
                                          SkRect::MakeWH(moving.bounds.width() * moving.scale,
                                                         moving.bounds.height() * moving.scale),
                                          moving.bounds.makeOffset(all.origin.x(), all.origin.y()),
                                          SkSamplingOptions(SkFilterMode::kLinear), &paint,
                                          SkCanvas::kFast_SrcRectConstraint);
                    canvas->restore();

                    m_Stats.composed++;

                    continue;
                }

                const ComposeContext &com = compList[i];
                CanvasContext *canvasctx  = com.handler->m_Context;
                Composed &item            = composed[i];

                if (area && !SkIRect::Intersects(item.bounds, *area)) {
                    /* Not in this part of the window */
                    continue;
                }

                m_Stats.composed++;

                /* What reads the window, has a matrix or its own OpenGL program : everything before it is drawn */
                const bool alone = item.effect || item.late || item.transformed
                                   || !(item.box || item.quads || item.picture || item.image || item.empty);

                if (alone) {
                    drawWaiting();
                }

                if (item.effect) {
                    drawImages();

                    BackgroundEffect::Backdrop apart;
                    /* |fresh| : with nothing of what was kept, nor anything kept */
                    BackgroundEffect::Backdrop &kept = fresh ? apart : com.handler->backdrop();

                    if (!item.more->backdrop.isEmpty()
                        && (fresh || item.more->under == 0 || kept.signature != item.more->under || !kept.image)) {
                        kept.image     = item.effect->filter(canvas->getSurface(), item.more->backdrop, ratio, &kept);
                        kept.signature = item.more->under;

                        if (!fresh) {
                            m_BackdropCount++;
                        }
                    }

                    canvas->save();

                    if (com.needClip && item.transformed) {
                        /* In the space of its clip */
                        canvas->setMatrix(item.more->clipMatrix);
                        canvas->clipRect(item.clip, !item.more->clipMatrix.isIdentity());
                        canvas->resetMatrix();
                    } else if (com.needClip) {
                        canvas->clipRect(item.clip);
                    }

                    /* From the points of the box to the pixels of the window */
                    SkMatrix toWindow = item.transformed ? item.more->matrix : SkMatrix::I();
                    SkMatrix fromWindow;

                    toWindow.preTranslate(item.more->effectBox.left(), item.more->effectBox.top());
                    toWindow.preScale(ratio, ratio);

                    if (toWindow.invert(&fromWindow)) {
                        /*
                            What was read stays where it was in the window, whatever the transformation of
                            the canvas is : only its shape follows it
                        */
                        fromWindow.preTranslate(item.more->backdrop.left(), item.more->backdrop.top());

                        canvas->concat(toWindow);
                        item.effect->draw(canvas, item.more->effectBox.width() / ratio, item.more->effectBox.height() / ratio,
                                          com.handler->getBackgroundRadius(),
                                          item.more->backdrop.isEmpty() ? nullptr : kept.image, fromWindow,
                                          static_cast<float>(com.opacity));
                    }

                    canvas->restore();
                }

                if (item.late && !item.image && !item.hidden && canvasctx) {
                    /*
                        Its image is made of what the window shows by now, its own effect included : once
                        for the frame, the part that draws it has all of what it reads (see the areas)
                    */
                    CanvasContext::Backdrop reads;

                    drawImages();

                    reads.window     = canvas->getSurface();
                    reads.windowSize = windowSize;
                    reads.rect       = item.more->reads;
                    reads.at         = item.more->readsAt;
                    reads.under      = item.more->readsUnder;

                    item.image = canvasctx->composeLate(reads);
                }

                if (m_Boxes.has(i)) {
                    m_Boxes.add(i);

                    if (!item.quads || !item.picture) {
                        continue;
                    }
                }

                if (alone || m_Boxes.empty()) {
                    drawCanvas(i);
                } else {
                    m_Boxes.wait(i, item.bounds);
                }
            }

            drawWaiting();

            drawImages();
            if (softRound) {
                canvas->restore();
                if (drewRawGL) {
                    /* Raw OpenGL passes (WebGL/custom shaders) bypass Skia's clipRRect:
                       clear any pixels drawn outside the rounded window corners. */
                    canvas->save();
                    canvas->clipRRect(windowRR, SkClipOp::kDifference, true);
                    canvas->clear(SK_ColorTRANSPARENT);
                    canvas->restore();
                }
                /* Crisp antialiased rounded window border (subtle dark outer + light inner rim) */
                SkPaint outerRim;
                outerRim.setAntiAlias(true);
                outerRim.setStyle(SkPaint::kStroke_Style);
                outerRim.setStrokeWidth(1.0f);
                outerRim.setColor(SkColorSetARGB(96, 0, 0, 0));
                SkRRect outerRR = windowRR;
                outerRR.inset(0.5f, 0.5f);
                canvas->drawRRect(outerRR, outerRim);

                SkPaint innerRim;
                innerRim.setAntiAlias(true);
                innerRim.setStyle(SkPaint::kStroke_Style);
                innerRim.setStrokeWidth(1.0f);
                innerRim.setColor(SkColorSetARGB(36, 255, 255, 255));
                SkRRect innerRR = windowRR;
                innerRR.inset(1.5f, 1.5f);
                canvas->drawRRect(innerRR, innerRim);
            }
            canvas->restore();
        };

        m_Stats.composed = 0;

        if (areas.empty()) {
            compose(rootCanvas, nullptr, frameFBO);
            m_PixelsDrawn += static_cast<uint64_t>(size.width()) * size.height();
            damageRects = { 0, 0, size.width() / ratio, size.height() / ratio };
        } else {
            for (const SkIRect &area : areas) {
                compose(rootCanvas, &area, frameFBO);
                m_PixelsDrawn += static_cast<uint64_t>(area.width()) * area.height();
                damageRects.insert(damageRects.end(),
                                   { area.left() / ratio, area.top() / ratio,
                                     area.width() / ratio, area.height() / ratio });
            }

            m_PartialFrameCount++;
            partialFrame = true;
        }

        timeStep(4);
        rootctx->flush();
        timeStep(5);

        /*
            NIDIUM_VERIFY_REDRAW=1 : each frame that drew a part of the window
            is compared with the whole window drawn apart. They must be the
            same picture, a difference is a part that should have been drawn.
        */
        static const bool verify = getenv("NIDIUM_VERIFY_REDRAW") != nullptr;

        if (verify && !areas.empty()) {
            sk_sp<SkSurface> shown = rootctx->getSkiaContext()->getSurface();

            if (!m_VerifySurface || m_VerifySurface->width() != size.width()
                || m_VerifySurface->height() != size.height()) {
                m_VerifySurface = shown->makeSurface(shown->imageInfo());
            }

            if (m_VerifySurface) {
                SkImageInfo info = SkImageInfo::Make(size, kRGBA_8888_SkColorType,
                                                     kPremul_SkAlphaType);
                size_t count = static_cast<size_t>(size.width()) * size.height();
                std::vector<uint32_t> partial(count), full(count);
                int composedItems = m_Stats.composed;

                uint32_t verifyFBO = 0;
#ifndef NIDIUM_WINDOW_RENDERER
                GrBackendRenderTarget target = SkSurfaces::GetBackendRenderTarget(
                    m_VerifySurface.get(), SkSurfaces::BackendHandleAccess::kFlushRead);
                GrGLFramebufferInfo targetInfo;

                if (target.isValid()
                    && GrBackendRenderTargets::GetGLFramebufferInfo(target, &targetInfo)) {
                    verifyFBO = targetInfo.fFBOID;
                }
#endif
                compose(m_VerifySurface->getCanvas(), nullptr, verifyFBO, true);
                m_Stats.composed = composedItems;

                SkiaGPU *gpu = SkiaContext::GetGrContext();

                if (Graphics::ReadGPUPixels(gpu, shown.get(), info, partial.data(), size.width() * 4, 0, 0)
                    && Graphics::ReadGPUPixels(gpu, m_VerifySurface.get(), info, full.data(), size.width() * 4, 0, 0)) {
                    SkIRect box  = SkIRect::MakeEmpty();
                    size_t wrong = 0;
                    int most     = 0;

                    for (int y = 0; y < size.height(); y++) {
                        const uint32_t *a = &partial[static_cast<size_t>(y) * size.width()];
                        const uint32_t *b = &full[static_cast<size_t>(y) * size.width()];

                        if (memcmp(a, b, size.width() * 4) == 0) {
                            continue;
                        }

                        for (int x = 0; x < size.width(); x++) {
                            if (a[x] == b[x]) {
                                continue;
                            }

                            for (int c = 0; c < 32; c += 8) {
                                most = nidium_max(most, abs(static_cast<int>((a[x] >> c) & 0xff)
                                                            - static_cast<int>((b[x] >> c) & 0xff)));
                            }

                            wrong++;
                            box.join(SkIRect::MakeXYWH(x, y, 1, 1));
                        }
                    }

                    static uint64_t verified = 0;

                    if (++verified % 200 == 0 || wrong) {
                        fprintf(stderr, "[redraw] %llu frames compared, %llu differ\n",
                                static_cast<unsigned long long>(verified),
                                static_cast<unsigned long long>(m_RedrawMismatches + (wrong ? 1 : 0)));
                    }

                    if (wrong) {
                        m_RedrawMismatches++;

                        fprintf(stderr,
                                "[redraw] MISMATCH frame %llu isn't what a full redraw gives : %zu pixels in "
                                "%d,%d %dx%d differ (by %d at most). Drawn :",
                                static_cast<unsigned long long>(m_FrameCount), wrong, box.left(),
                                box.top(), box.width(), box.height(), most);

                        for (const SkIRect &area : areas) {
                            fprintf(stderr, " %d,%d %dx%d", area.left(), area.top(), area.width(),
                                    area.height());
                        }

                        fprintf(stderr, "\n");

                        /* The canvases that draw where it differs */
                        for (size_t i = 0; i < compList.size(); i++) {
                            const ComposeContext &com = compList[i];
                            const Composed &item      = composed[i];

                            if (!SkIRect::Intersects(item.bounds, box)) {
                                continue;
                            }

                            const char *what
                                = item.box || item.quads ? "box"
                                  : item.picture
                                      ? (com.opacity < 1.0 && item.flat
                                                 && !item.transformed
                                             ? "record (flat)"
                                             : "record")
                                  : item.image ? "image"
                                  : item.empty ? "nothing"
                                               : "program";

                            fprintf(
                                stderr,
                                "[redraw]   #%zu canvas %llu : %s%s, opacity "
                                "%g, %d,%d %dx%d%s%s, at %g,%g\n",
                                i,
                                static_cast<unsigned long long>(
                                    com.handler->getIdentifier()),
                                what, item.effect ? " + effect" : "",
                                com.opacity, item.bounds.left(),
                                item.bounds.top(), item.bounds.width(),
                                item.bounds.height(),
                                com.needClip ? ", clipped" : "",
                                item.transformed ? ", transformed" : "",
                                item.image ? item.more->dst.left() : com.left * ratio,
                                item.image ? item.more->dst.top() : com.top * ratio);
                        }
                    }
                }
            }
        }
    }

    this->triggerEvents();
    m_InputHandler.clear();

    timeStep(6);

#ifndef NIDIUM_WINDOW_RENDERER
    this->endGPUTiming();
#endif

    {
        FrameRecord record;
        v8::Isolate *cx = m_JS ? m_JS->getJSContext() : nullptr;

        if (cx && !s_GCSliceInstalled) {
            /* Once : the time of the pauses of the collector, from now on */
            cx->AddGCPrologueCallback(RecordGCStart, nullptr);
            cx->AddGCEpilogueCallback(RecordGCEnd, nullptr);
            s_GCSliceInstalled = true;
        }

        record.frame = m_FrameCount;
        record.time  = frameStart / 1000000.;
        memcpy(record.steps, stepMs, sizeof(stepMs));
        record.drawn    = drawn;
        record.partial  = partialFrame;
        record.pixels   = m_PixelsDrawn - pixelsBefore;
        record.composed = static_cast<uint32_t>(compList.size());
        record.changed  = changedCount;
        record.traced   = trace;
        record.changes  = std::move(changes);
        record.gcMs     = static_cast<float>(s_GCNanos / 1000000.);
        s_GCNanos       = 0;
        if (timing) {
            timeSums[8] += record.gcMs;
        }
        if (cx) {
            v8::HeapStatistics heap;

            cx->GetHeapStatistics(&heap);
            record.heap = static_cast<double>(heap.used_heap_size());
        }
        record.damage   = std::move(damageRects);

        m_FrameRecords.push_back(std::move(record));
        if (m_FrameRecords.size() > NIDIUM_FRAME_RECORDS) {
            m_FrameRecords.pop_front();
        }
    }

    if (timing && ++timeFrames == 120) {
        /*
            One write : stdout is unbuffered (see Frontend/app/windows/main.cpp),
            and fprintf() on an unbuffered stream of the CRT of Windows writes
            each character apart, a system call each (4 ms for this line, more
            when the disk is busy), which delayed the next frame
        */
        char line[256];
        int len = snprintf(line, sizeof(line),
                           "[frame] %d frames, ms : wait %.2f js %.2f layout %.2f layerize %.2f composition %.2f "
                           "draw %.2f flush %.2f events %.2f gc %.2f\n",
                           timeFrames, timeSums[7] / timeFrames, timeSums[0] / timeFrames, timeSums[1] / timeFrames,
                           timeSums[2] / timeFrames, timeSums[3] / timeFrames, timeSums[4] / timeFrames,
                           timeSums[5] / timeFrames, timeSums[6] / timeFrames, timeSums[8] / timeFrames);
        if (len > 0) {
            fwrite(line, 1, std::min(static_cast<size_t>(len), sizeof(line) - 1), stdout);
        }
        fflush(stdout);
        memset(timeSums, 0, sizeof(timeSums));
        timeFrames = 0;
    }

    m_UI->makeMainGLCurrent();
    /* Skia context is dirty after a call to layerize */
    rootctx->getSkiaContext()->resetGrBackendContext();

    m_Stats.repaint = 0;
    m_Stats.resize  = 0;

    return drawn;
}

void NidiumContext_destroy_and_handle_events(nl_pool_t *pool, void *ctx)
{
    if (!pool->ptr.data) {
        return;
    }
    InputEvent *ev = static_cast<InputEvent *>(pool->ptr.data);

    /* top-most element */
    if (ev->getDepth() == ev->m_Origin->getDepth()) {
        ev->m_Handler->_handleEvent(ev);
    }

    delete ev;
}

void Context::triggerEvents()
{
    void *val;
    NL_P_FOREACH((&m_CanvasEventsCanvas), val)
    {
        /* process through the cleaner callback avoiding a complete iteration */
        nl_destroy_pool_list_ordered((nl_pool_list_t *)val,
                                      NidiumContext_destroy_and_handle_events,
                                      NULL);
        __pool_item->ptr.data = NULL;
    }

    /*
        Reset the 'push' pointer.
    */
    nl_pool_rewind(&m_CanvasEventsCanvas);
}

#ifndef NIDIUM_WINDOW_RENDERER
/* The shaders of the canvases are translated for the OpenGL of the window */

// From Mozilla gfx/gl/GLContext.cpp
static int GetGLSLVersion()
{
    /**
     * OpenGL 2.x, 3.x, 4.x specifications:
     *  The VERSION and SHADING_LANGUAGE_VERSION strings are laid out as
     * follows:
     *
     *    <version number><space><vendor-specific information>
     *
     *  The version number is either of the form major_number.minor_number or
     *  major_number.minor_number.release_number, where the numbers all have
     *  one or more digits.
     *
     * SHADING_LANGUAGE_VERSION is *almost* identical to VERSION. The
     * difference is that the minor version always has two digits and the
     * prefix has an additional 'GLSL ES'
     *
     *
     * OpenGL ES 2.0, 3.0 specifications:
     *  The VERSION string is laid out as follows:
     *
     *     "OpenGL ES N.M vendor-specific information"
     *
     *  The version number is either of the form major_number.minor_number or
     *  major_number.minor_number.release_number, where the numbers all have
     *  one or more digits.
     *
     *
     * Note:
     *  We don't care about release_number.
     */
    const unsigned char *tmp;
    const char *versionString;
    int err;

    /* The GLState doesn't exist yet, but the main GL context is the current one */
    glGetError();
    tmp = glGetString(GL_SHADING_LANGUAGE_VERSION);
    err = glGetError();

    if (err != GL_NO_ERROR) {
        ndm_logf(NDM_LOG_ERROR, "Context", "Failed to parse GL's major-minor version number separator.");
        return -1;
    }

    versionString = (const char *)tmp;

    if (!versionString) {
        // This happens on the Android emulators. We'll just return 100
        return 100;
    }

    const auto fnSkipPrefix = [&versionString](const char *prefix) {
        const auto len = strlen(prefix);
        if (strncmp(versionString, prefix, len) == 0) {
            versionString += len;
        }
    };

    const char kGLESVersionPrefix[] = "OpenGL ES GLSL ES";
    fnSkipPrefix(kGLESVersionPrefix);

    const char *itr   = versionString;
    char *end         = nullptr;
    auto majorVersion = strtol(itr, &end, 10);

    if (!end) {
        ndm_logf(NDM_LOG_ERROR, "Context", "Failed to parse the GL major version number.");
        return -1;
    }

    if (*end != '.') {
        ndm_logf(NDM_LOG_ERROR, "Context", "Failed to parse GL's major-minor version number separator.");
        return -1;
    }

    // we skip the '.' between the major and the minor version
    itr = end + 1;
    end = nullptr;

    auto minorVersion = strtol(itr, &end, 10);
    if (!end) {
        ndm_logf(NDM_LOG_ERROR, "Context", "Failed to parse GL's minor version number.");
        return -1;
    }

    if (majorVersion <= 0 || majorVersion >= 100) {
        ndm_logf(NDM_LOG_ERROR, "Context", "Invalid major version.");
        return false;
    }

    if (minorVersion < 0 || minorVersion >= 100) {
        ndm_logf(NDM_LOG_ERROR, "Context", "Invalid minor version.");
        return false;
    }

    return (uint32_t)majorVersion * 100 + (uint32_t)minorVersion;
}

// From Mozilla dom/canvas/WebGLShaderValidator.cpp
static ShShaderOutput GetShaderOutputVersion()
{
    int version = GetGLSLVersion();

    // nidium asks for a core profile : there is no GLSL before 1.50
    switch (version) {
        case 150:
            return SH_GLSL_150_CORE_OUTPUT;
        case 330:
            return SH_GLSL_330_CORE_OUTPUT;
        case 400:
            return SH_GLSL_400_CORE_OUTPUT;
        case 410:
            return SH_GLSL_410_CORE_OUTPUT;
        case 420:
            return SH_GLSL_420_CORE_OUTPUT;
        case 430:
            return SH_GLSL_430_CORE_OUTPUT;
        case 440:
            return SH_GLSL_440_CORE_OUTPUT;
        case 450:
            return SH_GLSL_450_CORE_OUTPUT;
        default:
            // Later than what the translator writes (4.60 : Mesa, any recent driver),
            // which reads the GLSL of the versions before
            if (version > 450) {
                return SH_GLSL_450_CORE_OUTPUT;
            }
            ndm_logf(NDM_LOG_ERROR, "Context", "Unexpected GLSL version %d.", version);
            return SH_GLSL_150_CORE_OUTPUT;
    }

}

// From Mozilla canvas/src/WebGLContextValidate.cpp
// TODO : Handle OpenGL ESJSVAL_
bool Context::initShaderLang()
{
    GLint maxVertexAttribs;
    GLint maxTextureUnits;
    GLint maxTextureSize;
    GLint maxCubeMapTextureSize;
    GLint maxRenderbufferSize;
    GLint maxTextureImageUnits;
    GLint maxVertexTextureImageUnits;
    GLint maxFragmentUniformVectors;
    GLint maxVertexUniformVectors;

    glGetIntegerv(GL_MAX_VERTEX_ATTRIBS, &maxVertexAttribs);
    glGetIntegerv(GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS, &maxTextureUnits);

    glGetIntegerv(GL_MAX_TEXTURE_SIZE, &maxTextureSize);
    glGetIntegerv(GL_MAX_CUBE_MAP_TEXTURE_SIZE, &maxCubeMapTextureSize);
    glGetIntegerv(GL_MAX_RENDERBUFFER_SIZE, &maxRenderbufferSize);
    glGetIntegerv(GL_MAX_TEXTURE_IMAGE_UNITS, &maxTextureImageUnits);
    glGetIntegerv(GL_MAX_VERTEX_TEXTURE_IMAGE_UNITS,
                  &maxVertexTextureImageUnits);

    glGetIntegerv(GL_MAX_FRAGMENT_UNIFORM_COMPONENTS,
                  &maxFragmentUniformVectors);
    maxFragmentUniformVectors /= 4;
    glGetIntegerv(GL_MAX_VERTEX_UNIFORM_COMPONENTS, &maxVertexUniformVectors);
    maxVertexUniformVectors /= 4;

    m_ShShaderOutput = GetShaderOutputVersion();



    sh::Initialize();

    sh::InitBuiltInResources(&m_ShResources);

    m_ShResources.MaxVertexAttribs             = maxVertexAttribs;
    m_ShResources.MaxVertexUniformVectors      = maxVertexUniformVectors;
    m_ShResources.MaxVaryingVectors            = 16;
    m_ShResources.MaxVertexTextureImageUnits   = maxVertexTextureImageUnits;
    m_ShResources.MaxCombinedTextureImageUnits = maxTextureImageUnits;
    m_ShResources.MaxTextureImageUnits         = maxTextureImageUnits;
    m_ShResources.MaxFragmentUniformVectors    = maxFragmentUniformVectors;
    m_ShResources.MaxDrawBuffers               = 1;

    m_ShResources.FragmentPrecisionHigh = 1;

    // FIXME : Check if extension is supported and enable or not
    m_ShResources.OES_standard_derivatives = 1;
    m_ShResources.OES_EGL_image_external   = 0;
    m_ShResources.EXT_shader_texture_lod   = 1;

    return true;
}
#endif

void Context::initHandlers(int width, int height)
{
    assert(m_UI != NULL);

    m_RootHandler = new CanvasHandler(width, height, this);

    m_RootHandler->setPositioning(CanvasHandler::COORD_RELATIVE);

    /* Else by initGraphics(), when the window exists */
    if (m_HasGraphics) {
        this->initRootContext();
    }
}

void Context::initRootContext()
{
    m_RootHandler->setContext(
        new Canvas2DContext(m_RootHandler, m_UI->getWidth(), m_UI->getHeight(), m_UI));
    m_RootHandler->getContext()->setGLState(this->getGLState());
}

bool Context::WriteStructuredCloneOp(v8::Isolate *cx,
                                     v8::ValueSerializer *w,
                                     v8::Local<v8::Object> obj,
                                     void *closure)
{
    if (!JSImageData::InstanceOf(obj)) {
        return false;
    }

    v8::Local<v8::Value> iwidth, iheight, idata;
    uint8_t *bytes = nullptr;
    size_t length  = 0;

    if (!JSUtils::GetProperty(cx, obj, "width", &iwidth)
        || !JSUtils::GetProperty(cx, obj, "height", &iheight)
        || !JSUtils::GetProperty(cx, obj, "data", &idata)) {
        return false;
    }

    if (!iwidth->IsUint32() || !iheight->IsUint32()
        || !JSUtils::GetBufferData(idata, &bytes, &length)) {
        return false;
    }

    w->WriteUint32(NIDIUM_SCTAG_IMAGEDATA);
    w->WriteUint32(iwidth.As<v8::Uint32>()->Value());
    w->WriteUint32(iheight.As<v8::Uint32>()->Value());
    w->WriteUint32(static_cast<uint32_t>(length));
    w->WriteRawBytes(bytes, length);

    return true;
}

v8::Local<v8::Object> Context::ReadStructuredCloneOp(v8::Isolate *cx,
                                                     v8::ValueDeserializer *r,
                                                     uint32_t tag,
                                                     void *closure)
{
    if (tag != NIDIUM_SCTAG_IMAGEDATA) {
        return JSUtils::NewObject(cx);
    }

    uint32_t width, height, length;
    const void *bytes;

    /* What is read can be anything : the sizes are the ones of the bytes that are there */
    if (!r->ReadUint32(&width) || !r->ReadUint32(&height)
        || !r->ReadUint32(&length) || !r->ReadRawBytes(length, &bytes)
        || static_cast<uint64_t>(width) * height * 4 != length) {
        return {};
    }

    v8::Local<v8::ArrayBuffer> buffer = v8::ArrayBuffer::New(cx, length);

    if (length) {
        memcpy(buffer->Data(), bytes, length);
    }

    v8::Local<v8::Value> arr = v8::Uint8ClampedArray::New(buffer, 0, length);
    v8::Local<v8::Object> dataObject
        = JSImageData::CreateObject(cx, new JSImageData());

    if (dataObject.IsEmpty()) {
        return {};
    }

    JSUtils::DefineProperty(cx, dataObject, "width", width,
                            JSPROP_PERMANENT | JSPROP_ENUMERATE
                                | JSPROP_READONLY);
    JSUtils::DefineProperty(cx, dataObject, "height", height,
                            JSPROP_PERMANENT | JSPROP_ENUMERATE
                                | JSPROP_READONLY);
    JSUtils::DefineProperty(cx, dataObject, "data", arr,
                            JSPROP_PERMANENT | JSPROP_ENUMERATE
                                | JSPROP_READONLY);

    return dataObject;
}

void Context::loseGraphics()
{
#ifdef NIDIUM_AUDIO_ENABLED
    /* Before the canvases they draw on */
    AV::Video::DropDevice();
#endif

    for (CanvasHandler *handler : m_CanvasSlots) {
        if (!handler) {
            continue;
        }

        handler->backdrop() = Graphics::BackgroundEffect::Backdrop();

        if (Graphics::CanvasContext *context = handler->getContext()) {
            context->loseGraphics();
        }
    }

    m_ContextCache.lose();
    m_VerifySurface.reset();
    m_Moving.clear();
    m_ComposedScratch.clear();
    m_ComposedMoreScratch.clear();
}

void Context::remakeGraphics()
{
    for (CanvasHandler *handler : m_CanvasSlots) {
        if (Graphics::CanvasContext *context = handler ? handler->getContext() : nullptr) {
            context->remakeGraphics();
        }
    }

#ifdef NIDIUM_AUDIO_ENABLED
    AV::Video::DeviceRestored();
#endif

    this->forceDraw();
    this->requestFrame();
}

bool Context::movesWhole(const Graphics::CanvasHandler *root) const
{
    auto found = m_Moving.find(root);

    /* Not at rest, nor a group that isn't drawn from a texture : these are listed as any canvas is */
    return found != m_Moving.end() && !found->second.refused && found->second.still <= kMovingStill;
}

Context::~Context()
{
    m_VerifySurface.reset();
    m_Moving.clear();

    m_ContextCache.emptyCache();

    if (m_DebugHandler != NULL) {
        delete m_DebugHandler->getContext();
        delete m_DebugHandler;
    }

    if (m_RootHandler != NULL) {
        delete m_RootHandler->getContext();
        delete m_RootHandler;
    }

    if (m_JSWindow) {
        m_JSWindow->callFrameCallbacks(0, true);

        delete m_JSWindow;
    }

    /*
        Don't let the base class destroy the JS.
        CanvasHandler are released by the JS engine (unroot) and require
        this context to be available in their destructor.
    */
#ifdef NIDIUM_WEBGPU
    JSWebGPU::Shutdown();
#endif
    destroyJS();

#ifndef NIDIUM_NO_OPENGL
    /* Without OpenGL (Metal) there is none */
    delete m_GLState;
#endif
    nl_destroy_pool_ordered(m_CanvasEventsCanvas.head, NULL, NULL);
    m_InputHandler.clear();

#ifndef NIDIUM_WINDOW_RENDERER
    sh::Finalize();
#endif
}

#ifndef NIDIUM_WINDOW_RENDERER
void Context::beginGPUTiming()
{
    if (!m_UI->makeMainGLCurrent()) {
        return;
    }

    if (!m_GPUQueries[0]) {
        glGenQueries(4, m_GPUQueries);
    }

    /* The results that arrived go to the records of their frames */
    for (int i = 0; i < 4; i++) {
        if (!m_GPUQueryFrame[i]) {
            continue;
        }

        GLuint available = 0;
        glGetQueryObjectuiv(m_GPUQueries[i], GL_QUERY_RESULT_AVAILABLE, &available);

        if (!available) {
            continue;
        }

        GLuint64 ns = 0;
        glGetQueryObjectui64v(m_GPUQueries[i], GL_QUERY_RESULT, &ns);

        for (auto it = m_FrameRecords.rbegin(); it != m_FrameRecords.rend(); ++it) {
            if (it->frame == m_GPUQueryFrame[i]) {
                it->gpuMs = static_cast<float>(ns / 1000000.);
                break;
            }
            if (it->frame < m_GPUQueryFrame[i]) {
                break;
            }
        }

        m_GPUQueryFrame[i] = 0;
    }

    for (int i = 0; i < 4; i++) {
        if (!m_GPUQueryFrame[i]) {
            glBeginQuery(GL_TIME_ELAPSED, m_GPUQueries[i]);

            m_GPUQueryFrame[i] = m_FrameCount;
            m_GPUQueryRunning  = i;

            return;
        }
    }
}

void Context::endGPUTiming()
{
    if (m_GPUQueryRunning < 0) {
        return;
    }

    /* WebGL contexts may be the current one */
    m_UI->makeMainGLCurrent();
    glEndQuery(GL_TIME_ELAPSED);

    m_GPUQueryRunning = -1;
}

bool Context::getWindowImage(uint32_t *fbo, int *width, int *height)
{
    Canvas2DContext *rootctx = m_RootHandler
                                   ? static_cast<Canvas2DContext *>(m_RootHandler->m_Context)
                                   : nullptr;
    SkiaContext *skia = rootctx ? rootctx->getSkiaContext() : nullptr;
    uint32_t id       = skia ? skia->getWindowFBO() : 0;

    if (!id) {
        return false;
    }

    SkISize size = skia->getCanvas()->getBaseLayerSize();

    *fbo    = id;
    *width  = size.width();
    *height = size.height();

    return true;
}
#endif

} // namespace Frontend
} // namespace Nidium
