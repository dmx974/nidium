/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef frontend_context_h__
#define frontend_context_h__

#include <stdint.h>
#include <stddef.h>
#include <algorithm>
#include <vector>
#include <deque>
#include <unordered_map>

#include <nl_pool.h>
#include <nl_netlib.h>

#include <GLSLANG/ShaderLang.h>

#include "Binding/NidiumJS.h"
#include "Binding/ThreadLocalContext.h"

#include "Graphics/BoxBatch.h"
#include "Graphics/GLResources.h"
#include "Graphics/Geometry.h"

#include "Core/Context.h"
#include "Frontend/InputHandler.h"

#include "Graphics/SurfaceCache.h"

#include "include/core/SkRefCnt.h"
#include "include/core/SkPicture.h"
#include "include/core/SkImage.h"
#include "include/core/SkMatrix.h"
#include "include/core/SkRect.h"

class SkSurface;

#include <yoga/Yoga.h>

#include "Graphics/SkiaGPU.h"

namespace Nidium {
namespace Interface {
class UIInterface;
}

namespace Graphics {
class SkiaContext;
class BackgroundEffect;
class CanvasHandler;
class CanvasContext;
class DisplayTree;
class GLState;
struct ComposeContext;
struct ComposeMatrices;
}
namespace Binding {
class NidiumJS;
class JSWindow;
}
namespace Frontend {

class NML;

class LocalContext {
public:

    SkiaGPU *getGrContext() {
        return m_GrContext;
    }

    void setGrContext(SkiaGPU *grcontext) {
        m_GrContext = grcontext;
    }

    static LocalContext *Get() {
        Binding::NidiumLocalContext *nlc = Binding::NidiumLocalContext::Get();

        if (!nlc) {
            return nullptr;
        }

        return (LocalContext *)nlc->ptr;
    }
private:
    SkiaGPU *m_GrContext = nullptr;
};

// {{{ Context
class Context : public Core::Context
{
public:
    friend class Nidium::Graphics::CanvasHandler;

    Context(nl_global *net);
    virtual ~Context();

    /*
        The object of the window. Where the window is created after the
        framework is loaded (UIInterface::createsWindowLate()), asking for
        it creates the window first : nothing is given a UI without its
        window, and what needed it too soon only loses the time that was to
        be saved. peekUI() doesn't : for what reads what the application
        asked for, not the window.
    */
    Interface::UIInterface *getUI() const
    {
        if (m_GraphicsPending) {
            this->createPendingWindow();
        }
        return m_UI;
    }
    Interface::UIInterface *peekUI() const
    {
        return m_UI;
    }
    /* The window and its graphics context exist : frames can be drawn */
    bool hasGraphics() const
    {
        return m_HasGraphics;
    }
    Graphics::CanvasHandler *getRootHandler() const
    {
        return m_RootHandler;
    }

    NML *getNML() const
    {
        return m_NML;
    }

    Binding::JSWindow *getJSWindow() const
    {
        return m_JSWindow;
    }

    void setJSWindow(Binding::JSWindow *obj)
    {
        m_JSWindow = obj;
    }

    inline Graphics::GLState *getGLState() const
    {
        if (m_GraphicsPending) {
            this->createPendingWindow();
        }
        return m_GLState;
    }

    void setGLState(Graphics::GLState *state)
    {
        m_GLState = state;
    }

    ShBuiltInResources *getShaderResources()
    {
        return &m_ShResources;
    }

    ShShaderOutput getShaderOutputVersion()
    {
        return m_ShShaderOutput;
    }


    void callFrame();
    void createDebugCanvas();
#if DEBUG
    void createDebug2Canvas();
#endif
    void postDraw();
    /*
        Runs a frame : the callbacks of requestAnimationFrame(), the layout,
        the events, then draws the window. False if the window wasn't drawn,
        because it would have been with what it already shows : the canvases
        composed are the same ones, at the same place, and nothing was drawn
        on them (see Composition). There is then nothing to present.
    */
    bool frame(bool draw = true);
    void scrollLatched();

    /* The next frame draws the window whatever it shows (it was resized, exposed...) */
    void forceDraw()
    {
        m_ForceDraw = true;
    }

    /*
        The device of the GPU was lost : nothing of what is displayed keeps
        anything of it. remakeGraphics() : there is another one, and the
        window is drawn whole. Never during a frame nor under JS
        (UIInterface::recoverDevice()).
    */
    void loseGraphics();
    void remakeGraphics();

    /*
        A frame is running (its callbacks, layout, events, paint) : JS that
        stops there (a debugger) mustn't change the tree of the canvases
    */
    bool isInFrame() const
    {
        return m_InFrame;
    }

    /* Frames run, and the ones of them that drew the window */
    uint64_t getFrameCount() const
    {
        return m_FrameCount;
    }

    uint64_t getDrawnFrameCount() const
    {
        return m_DrawnFrameCount;
    }

    /*
        The frames that only drew a part of the window (see frame()), the
        pixels drawn by all the frames, and with NIDIUM_VERIFY_REDRAW=1 the
        frames whose window wasn't what drawing everything gives
    */
    uint64_t getPartialFrameCount() const
    {
        return m_PartialFrameCount;
    }

    uint64_t getPixelsDrawn() const
    {
        return m_PixelsDrawn;
    }

    /* How many times what is under a canvas was filtered for its background effect */
    uint64_t getBackdropCount() const
    {
        return m_BackdropCount;
    }

    /* The textures made of what moves with a matrix (see Moving) */
    uint64_t getMovingCount() const
    {
        return m_MovingCount;
    }

    /* Whether what this canvas has is drawn from a texture, or is about to be : layerize() then lists all of it */
    bool movesWhole(const Graphics::CanvasHandler *root) const;

    uint64_t getRedrawMismatches() const
    {
        return m_RedrawMismatches;
    }

    /*
        A record of each frame that ran, the last NIDIUM_FRAME_RECORDS ones
        (document.getFrameRecords(), read by the inspector) : the time of its
        steps (the ones of NIDIUM_FRAME_TIMING), what it drew and where, the
        time spent collecting the garbage since the previous one.
    */
    struct FrameRecord
    {
        uint64_t frame = 0;
        /* When it started, in milliseconds (Utils::GetTick()) */
        double time = 0;
        /*
            Milliseconds : JS, layout, layerize, composition list, draw, flush,
            events, and the wait for the GPU before the frame (OpenGL,
            UIInterface::waitForGPU(), it ends at |time|)
        */
        float steps[8] = { 0, 0, 0, 0, 0, 0, 0, 0 };
        bool drawn   = false;
        bool partial = false;
        uint64_t pixels = 0;
        /* The canvases of the composition list, and the ones that changed since the last frame drawn */
        uint32_t composed = 0;
        uint32_t changed  = 0;
        // Inspector diagnostics. Never keep canvas pointers alive between frames.
        struct Change {
            uint64_t idx;
            int kind, mask;
            float left, top, width, height;
        };
        bool traced = false;
        std::vector<Change> changes;
        float gcMs  = 0;
        double heap = 0;
        /* The time of the GPU for the frame (OpenGL), -1 until it's known (see m_GPUQueries) */
        float gpuMs = -1;
        /* The parts of the window drawn : x, y, width, height... in pixels of the window */
        std::vector<float> damage;
    };

#ifndef NIDIUM_NO_OPENGL
    /*
        The image the window is drawn in (OpenGL, see
        SkiaContext::CreateGLSurface()) : its framebuffer and its size in
        pixels of the device. False when the window is drawn directly.
    */
    bool getWindowImage(uint32_t *fbo, int *width, int *height);
#endif

    const std::deque<FrameRecord> &getFrameRecords() const
    {
        return m_FrameRecords;
    }

    // Expires automatically after the last poll (including an unclean disconnect).
    void traceComposition() { m_TraceUntil = m_FrameCount + 120; }

    /*
        Frames are only drawn when something may have changed.

        needsFrame() is asked by the loop at each tick : it's true for a few
        frames after some JS code ran, a message was delivered, a callback of
        requestAnimationFrame() is waiting, or requestFrame() was called.
        Native code that changes what is displayed without any of these (a
        new frame of a video, an event of the window) calls requestFrame().
    */
    void requestFrame();
    /* requestFrame() was called, and no frame ran since */
    bool frameRequested() const
    {
        return m_FramesNeeded > 0;
    }

    /*
        Where a press drags the window, for a window without title bar : the canvases that show,
        in the order they are drawn, each with what it says (or what its closest parent that says
        does, CanvasHandler::setWindowDrag()). Worked out by each frame once a canvas said
        something; the canvas a point is on is the last one of the list that has it.
    */
    bool tracksDragRegions() const
    {
        return m_TrackDragRegions;
    }
    void trackDragRegions()
    {
        m_TrackDragRegions = true;
    }
    void addDragRegion(const Graphics::Rect &rect, bool drag)
    {
        m_DragRegions.push_back({ rect, drag });
    }
    bool isWindowDragAt(double x, double y) const;

    /*
        Time of the refresh of the display the next frame is drawn for, given
        to the requestAnimationFrame() callbacks. Without it they get the
        time the frame starts at.
    */
    void setFrameTime(uint64_t time)
    {
        m_FrameTime = time;
    }
    /* The milliseconds waited for the GPU since the last frame (the "wait" step of the next one) */
    void addGPUWait(double ms)
    {
        m_GPUWaitMs += ms;
    }
    bool needsFrame();

    // called during offline rendering
    void rendered(uint8_t *pdata, int width, int height);

    void setWindowSize(int width, int height);

    /* The files of the application are loaded, and its scripts ran */
    bool isApplicationReady() const
    {
        return m_ApplicationReady;
    }
    void setApplicationReady()
    {
        m_ApplicationReady = true;
    }
    void setWindowFrame(int x, int y, int width, int height);
    void sizeChanged(int w, int h);

    /*
        Where the area of the application starts in the window, from its top :
        what is above is the title bar of the framework (window.contentTop).
        What JS sees of the window is relative to this area (its height, the
        mouse, where the canvases are), as with a title bar of the system.
        The canvases, the events and the frame stay in the coordinates of the
        window : the bindings convert. 0 without such a bar.

        What the system covers at the top of the window (the status bar of a
        phone : UIInterface::getSafeArea()) is above the application the same
        way once it's asked to be kept free (window.keepSafeArea(), which the
        framework asks) : the area starts under the two.
    */
    int getContentTop() const
    {
        return m_ContentTop;
    }
    void setContentTop(int top);

    void keepSafeArea(bool keep);
    bool keepsSafeArea() const
    {
        return m_KeepsSafeArea;
    }
    /* The system said another safe area : true when the area of the application changed */
    bool safeAreaChanged();

    /*
        Makes the root canvas and the objects of JS. Without |graphics| what
        needs the window and its graphics context is left to initGraphics(),
        called once they exist.
    */
    void setUIObject(Interface::UIInterface *ui, bool graphics = true);
    void initGraphics();
    void setNML(NML *nml)
    {
        m_NML = nml;
    }

    void sizeNeedUpdate()
    {
        m_SizeDirty = true;
    }

    bool isSizeDirty() const
    {
        return m_SizeDirty;
    }


    Graphics::CanvasHandler *getCanvasById(const char *str)
    {
        return m_CanvasList.get(str);
    }

    /* Every canvas, by its numeric identifier (flat O(1) vector: zero per-element heap alloc) */
    const std::vector<Graphics::CanvasHandler *> &getCanvases() const
    {
        return m_CanvasSlots;
    }

    Graphics::CanvasHandler *getCanvasByIdx(uint64_t idx)
    {
        return idx < m_CanvasSlots.size() ? m_CanvasSlots[idx] : nullptr;
    }

    void registerCanvasSlot(uint64_t idx, Graphics::CanvasHandler *handler)
    {
        if (idx >= m_CanvasSlots.size()) {
            m_CanvasSlots.resize(idx + 1, nullptr);
        }
        m_CanvasSlots[idx] = handler;
    }

    void unregisterCanvasSlot(uint64_t idx)
    {
        if (idx < m_CanvasSlots.size()) {
            m_CanvasSlots[idx] = nullptr;
        }
    }

    InputHandler *getInputHandler()
    {
        return &m_InputHandler;
    }


    uint64_t getCurrentFrame() {
        return m_Stats.nframe;
    }

    void log(const char *str) override;
    void onMessage(const Core::SharedMessages::Message &msg) override;
    void logClear() override;
    void logShow() override;
    void logHide() override;

    /* The trees that make boxes of their nodes : looked at by each frame, before and after the layout */
    void addDisplayTree(Graphics::DisplayTree *tree)
    {
        m_DisplayTrees.push_back(tree);
    }

    void removeDisplayTree(Graphics::DisplayTree *tree);

    YGConfigRef m_YogaConfig;
    uint64_t m_CanvasCreatedIdx = 8;
    Graphics::SurfaceCache m_ContextCache;
private:
    bool m_ApplicationReady = false;
    Graphics::GLResources m_Resources;
    Graphics::CanvasHandler *m_RootHandler;
    Graphics::CanvasHandler *m_DebugHandler;
    int m_ContentTop = 0;
    int m_BarTop     = 0;
    bool m_KeepsSafeArea = false;

    void applyContentTop();
#ifdef DEBUG
    Graphics::CanvasHandler *m_Debug2Handler;
#endif
    Interface::UIInterface *m_UI;
    /* initGraphics() ran / is to be run by the first thing that needs the window */
    bool m_HasGraphics     = false;
    bool m_GraphicsPending = false;
    void createPendingWindow() const;
    void initRootContext();
    NML *m_NML;
    InputHandler m_InputHandler;

    Graphics::GLState *m_GLState;
    ShBuiltInResources m_ShResources;
    ShShaderOutput m_ShShaderOutput;
    Binding::JSWindow *m_JSWindow;
    bool m_SizeDirty;

    /*
        What a canvas gave to the last frame that drew the window : the
        canvas, where it is and what identifies its pixels
    */
    struct Composition
    {
        const void *context;
        int kind;
        uint64_t content;
        float left, top, opacity;
        float clip[4];
        /* The pixels of the window it can change : left, top, right, bottom */
        int32_t bounds[4];
        /*
            Numbers made of its transformation (CanvasHandler::m_Transform), and of the size of an image, where
            it starts and what it's stretched to. 0 for the ones that have none : nearly all of them, and there is
            a list of these per frame
        */
        uint64_t shape = 0, size = 0;
        /*
            What is drawn behind it : its effect, and what that one reads of the window (0 without effect), in pixels
            of its own (|bounds| are the ones of the canvas alone : what changes there doesn't change these)
        */
        uint64_t effect         = 0;
        int32_t effectBounds[4] = { 0, 0, 0, 0 };
        /*
            Drawn from the texture of what moves with it (see Moving) : a number made of what the texture holds
            and of its scale, 0 when it's drawn by itself. Its pixels aren't the same either way.
        */
        uint64_t moving = 0;

        bool operator==(const Composition &) const = default;

        bool sameEffect(const Composition &other) const
        {
            return effect == other.effect && std::equal(effectBounds, effectBounds + 4, other.effectBounds);
        }

        /* But for its effect */
        bool sameContent(const Composition &other) const
        {
            Composition copy = other;

            copy.effect = effect;
            std::copy(effectBounds, effectBounds + 4, copy.effectBounds);

            return *this == copy;
        }
    };

    /*
        What each canvas displays, asked before anything is drawn on the
        window : a record (a canvas without surface), an image (its texture,
        not a copy), or nothing for the ones with their own OpenGL program
        (a shader, WebGL), which are drawn directly.
    */
    struct ComposedMore;

    struct Composed
    {
        sk_sp<SkPicture> picture;
        sk_sp<SkImage> image;
        /* An image, what is transformed, what has an effect : null for the others */
        ComposedMore *more = nullptr;
        /* Its clip, if it has one */
        SkRect clip = SkRect::MakeEmpty();
        /* The pixels of the window it can change */
        SkIRect bounds = SkIRect::MakeEmpty();
        /* Nothing of it is in its clip */
        bool hidden = false;
        /*
            A box (CanvasHandler::drawBox()) : what it draws, from where its
            canvas starts (its area, its border, its shadow)
        */
        bool box = false;
        SkRect boxArea = SkRect::MakeEmpty();
        /* A box of CSS (BoxContext::composeQuads()) : its quads, |picture| is its text */
        const std::vector<Graphics::BoxQuad> *quads = nullptr;
        /* A record that draws nothing over itself */
        bool flat = false;
        /* Transformed (it or a parent, CanvasHandler::m_Transform). Its clip isn't folded in |src|, |dst| and |area| */
        bool transformed = false;
        /* A context that has nothing to show yet */
        bool empty = false;
        /*
            An image that is made when it's drawn, from the window under it
            (CanvasContext::composeLate()), and whether it has to read it again
        */
        bool late = false;
        bool readsAgain = false;
        /*
            What is drawn behind it and around its box (pixels of the window, before its
            transformation), which can be out of its clip
        */
        const Graphics::BackgroundEffect *effect = nullptr;
    };

    struct ComposedMore
    {
        /* An image : the part of it that is drawn, and where (pixels of the window) */
        SkRect src = SkRect::MakeEmpty(), dst = SkRect::MakeEmpty();
        /* The matrix of what is transformed and the one of its clip, in pixels of the device */
        SkMatrix matrix, clipMatrix;
        SkRect effectBox = SkRect::MakeEmpty();
        /*
            The pixels under it that the effect reads, empty when it reads none, and what they
            are made of (0 : unknown)
        */
        SkIRect backdrop = SkIRect::MakeEmpty();
        uint64_t under = 0;
        /* What a late image reads */
        SkIRect reads = SkIRect::MakeEmpty();
        SkRect readsAt = SkRect::MakeEmpty();
        uint64_t readsUnder = 0;
    };

    std::vector<Composition> m_Drawn;
    /*
        What moves with a matrix, drawn once (Graphics::ComposeGroup : a canvas that is scaled or rotated,
        with all it has). While its matrix changes from a frame to the next and what it shows doesn't, the
        frame draws it in a texture, in its own space, and draws the texture through the matrix : one image
        where there was every canvas of it, one by one (they aren't in the batch of the boxes). After
        kMovingStill frames without a change of the matrix the texture is released and everything is drawn
        by itself again, as sharp as it can be. NIDIUM_NO_MOVING_TEXTURE=1 never makes one (to compare).

        Not for : another matrix inside, what is drawn behind a canvas or reads the window (an effect, a late
        image), a canvas that can't tell what it shows or has its own OpenGL program, clips of what is around
        it that aren't the same one for all it has, more than twice the window.
    */
    struct Moving
    {
        /* The last frame it was a group of, and its matrix then */
        uint64_t frame = 0;
        uint64_t shape = 0;
        /* The frames since its matrix changed : at rest to begin with */
        int still = 1 << 20;
        /* What it showed, but for its matrix, the frames it stayed so, and the times in a row it didn't */
        uint64_t content = 0;
        int settled      = 0;
        int changes      = 0;
        /* Not tried anymore until it's at rest */
        bool refused = false;
        /* The texture, of |drawn| : |bounds| of the space of the group (pixels, from its root), |scale| times */
        sk_sp<SkImage> image;
        uint64_t drawn = 0;
        SkRect bounds  = SkRect::MakeEmpty();
        float scale    = 1;
        /* As large as it may be : a matrix that enlarges more doesn't make another one */
        bool capped = false;
    };

    std::unordered_map<const Graphics::CanvasHandler *, Moving> m_Moving;
    uint64_t m_MovingCount = 0;
    /* The boxes of the frame that is drawn */
    Graphics::BoxBatch m_Boxes;
    /*
        The lists of a frame are the same size as the one before : a frame
        takes these (its own locals), and gives them back when it ends. A
        frame run inside another one (a modal box that pumps the events of
        the window) finds them empty and allocates its own.
    */
    std::vector<Graphics::ComposeContext> m_CompListScratch;
    std::vector<Graphics::ComposeMatrices> m_MatricesScratch;
    std::vector<Composed> m_ComposedScratch;
    std::vector<ComposedMore> m_ComposedMoreScratch;
    std::vector<Composition> m_CompositionSpare;
    /* Frames drawn with m_Drawn */
    int m_DrawnTimes             = 0;
    int m_DrawnWidth             = 0;
    int m_DrawnHeight            = 0;
    /*
        Every canvas of m_Drawn told what it displays : one that can't tell
        may draw anywhere (moved vertices), the next frame draws everything
    */
    bool m_DrawnKnown            = false;
    bool m_ForceDraw             = true;
    uint64_t m_FrameCount        = 0;
    uint64_t m_TraceUntil        = 0;
    bool m_InFrame               = false;
    uint64_t m_DrawnFrameCount   = 0;
    uint64_t m_PartialFrameCount = 0;
    uint64_t m_PixelsDrawn       = 0;
    uint64_t m_BackdropCount     = 0;
    uint64_t m_RedrawMismatches  = 0;
    std::deque<FrameRecord> m_FrameRecords;
#ifndef NIDIUM_NO_OPENGL
    /*
        The time the GPU spends on each frame : a GL_TIME_ELAPSED query from
        the beginning of the frame to its end (the commands of the main
        context), read once available, 2 or 3 frames later, and given to the
        record of its frame. A frame starting while the 4 are pending has none.
    */
    void beginGPUTiming();
    void endGPUTiming();
    uint32_t m_GPUQueries[4]     = { 0, 0, 0, 0 };
    uint64_t m_GPUQueryFrame[4]  = { 0, 0, 0, 0 };
    int m_GPUQueryRunning        = -1;
#endif
    /* NIDIUM_VERIFY_REDRAW : the whole window, drawn to compare */
    sk_sp<SkSurface> m_VerifySurface;

    /* See needsFrame() */
    int m_FramesNeeded           = 0;
    uint64_t m_FrameTime         = 0;
    double m_GPUWaitMs           = 0;
    /* The time the callbacks of the last frame were given : the one of the next isn't before */
    uint64_t m_LastFrameTime     = 0;
    struct DragRegion
    {
        Graphics::Rect rect;
        bool drag;
    };
    std::vector<DragRegion> m_DragRegions;
    std::vector<Graphics::DisplayTree *> m_DisplayTrees;
    bool m_TrackDragRegions = false;

    uint64_t m_FrameEntryCount   = 0;
    uint64_t m_FrameMessageCount = 0;

    struct
    {
        uint64_t nframe;
        uint64_t starttime;
        uint64_t lastmeasuredtime;
        uint64_t lastdifftime;
        uint32_t cumulframe;
        float cumultimems;
        float samples[60];
        float fps;
        float minfps;
        float sampleminfps;

        int repaint = 0;
        int resize = 0;
        int composed = 0;
    } m_Stats;

    void statsIncRepaint() {
        m_Stats.repaint++;
    }

    void statsIncResize() {
        m_Stats.resize++;
    }

    void forceLinking();
    void loadNativeObjects(int width, int height);

    void initStats();
    bool initShaderLang();
    void initHandlers(int width, int height);


    /* Flat table of all canvases indexed by numeric identifier */
    std::vector<Graphics::CanvasHandler *> m_CanvasSlots;
    /* Hash of all canvases (key: string identifier) */
    Core::Hash<Graphics::CanvasHandler *> m_CanvasList;

    std::vector<Graphics::CanvasHandler *> m_CanvasOrderedEvents;

    nl_pool_list_t m_CanvasEventsCanvas;

    Graphics::CanvasHandler *m_CurrentClickedHandler;

    void triggerEvents();

    static bool WriteStructuredCloneOp(v8::Isolate *cx,
                                       v8::ValueSerializer *w,
                                       v8::Local<v8::Object> obj,
                                       void *closure);

    static v8::Local<v8::Object> ReadStructuredCloneOp(v8::Isolate *cx,
                                                       v8::ValueDeserializer *r,
                                                       uint32_t tag,
                                                       void *closure);
};
// }}}

} // namespace Frontend
} // namespace Nidium

#endif
