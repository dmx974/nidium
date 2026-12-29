/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_canvashandler_h__
#define graphics_canvashandler_h__

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <stdio.h>
#include <memory>
#include <vector>

#include "Binding/JSApi.h"
#include "Binding/JSInstancePtr.h"

#include "Core/Events.h"
#include "Frontend/InputHandler.h"
#include "Graphics/BackgroundEffect.h"
#include "Graphics/Geometry.h"
#include "Graphics/YogaMove.h"

#include <yoga/Yoga.h>

#include "include/core/SkMatrix.h"

class SkCanvas;

#ifndef NAN
static const unsigned long __nan[2] = {0xffffffff, 0x7fffffff};
#define NAN (*(const float *) __nan)
#endif


/*
    - Handle a canvas layer.
    - Agnostic to any renderer.
    - All size are in logical pixels (device ratio is handled by CanvasContext)
*/

namespace Nidium {
namespace Interface {
class UIInterface;
}
namespace Binding {
class JSCanvas;
class Canvas2DContext;
}
namespace Graphics {

struct AnimatedTrack;
class Animation;
class AnimatedSetter;
class CanvasHandler;
class Paragraph;
class SkiaContext;
class CanvasContext;
class BoxContext;
struct BoxQuad;
class DisplayNode;
class DisplayTree;
struct BoxStyle;

struct ComposeContext
{
    CanvasHandler *handler;
    float left;
    float top;
    double opacity;
    double zoom;
    bool   needClip;
    Rect   clip;
    /*
        The transformation of the canvas and of its parents (see
        CanvasHandler::m_Matrix), in pixels of the window (not of the
        device), and the one the clip is in : a place in the list of the
        frame, few canvases have any
    */
    bool     transformed;
    uint32_t matrices;
};

struct ComposeMatrices
{
    SkMatrix matrix;
    SkMatrix clipMatrix;
};

/*
    What the outermost canvas that has a matrix of its own (a scale, a rotation : not the ones that are only
    moved, whose position is shifted) and its children gave to the list of a frame. While that matrix changes
    the frame draws them once in a texture, and draws the texture (Context::frame(), Context::Moving).
*/
struct ComposeGroup
{
    CanvasHandler *root;
    /* The canvases of the list : from |first|, before |end| */
    uint32_t first, end;
    /* Its matrix, which every canvas in it without a transformation of its own has, and where it is (points) */
    SkMatrix matrix;
    float left, top;
};

struct LayerizeContext
{
    CanvasHandler *m_Layer;
    float m_pLeft;
    float m_pTop;
    double m_aOpacity;
    double m_aZoom;
    Rect *m_Clip;
    /* The transformation of the parents, and the one |m_Clip| is in */
    SkMatrix m_Matrix;
    SkMatrix m_ClipMatrix;
    bool m_Transformed;
    /*
        What the parents that are only translated moved by : they have no
        matrix (their position is shifted), and it's already in m_pLeft and
        m_pTop. For the canvases that aren't placed from these.
    */
    float m_tLeft = 0.;
    float m_tTop  = 0.;
    /* A press here drags the window : what the closest parent that says so says */
    bool m_Drag;
    /* ComposeContext::matrices */
    std::vector<ComposeMatrices> *m_Matrices = nullptr;
    /* The groups of the frame (see ComposeGroup), in the order of the list */
    std::vector<ComposeGroup> *m_Groups = nullptr;
    /*
        In a group that turns and is drawn from a texture : what the clip around it leaves out is listed too, so
        that the texture has all of it and stays the same when a canvas comes in the window or goes out of it
    */
    bool m_Whole = false;

    void reset()
    {
        m_tLeft      = 0.;
        m_tTop       = 0.;
        m_Layer      = NULL;
        m_pLeft      = 0.;
        m_pTop       = 0.;
        m_aOpacity   = 1.0;
        m_aZoom      = 1.0;
        m_Clip       = NULL;
        m_Matrix     = SkMatrix::I();
        m_ClipMatrix = SkMatrix::I();
        m_Transformed = false;
        m_Drag       = false;
    }
};

#define CANVAS_DEF_CLASS_PROPERTY(name, type, default_value, state) \
    CanvasProperty<type> p_##name{default_value}; \
    virtual void setProp##name(type value) { \
        this->p_##name.set(value); \
    } \
    virtual type getProp##name() { \
        return this->p_##name.get(); \
    }

/* A property whose computed value is kept too : the place and the size */
#define CANVAS_DEF_CLASS_COMPUTED_PROPERTY(name, type, default_value, state) \
    CanvasComputedProperty<type> p_##name{default_value}; \
    virtual void setProp##name(type value) { \
        this->p_##name.set(value); \
    } \
    virtual type getProp##name() { \
        return this->p_##name.get(); \
    }

#define CANVAS_DEF_CLASS_CARDINAL_PROPERTY(name, type, default_value, state) \
    CANVAS_DEF_CLASS_PROPERTY(name##Top, type, default_value, state) \
    CANVAS_DEF_CLASS_PROPERTY(name##Right, type, default_value, state) \
    CANVAS_DEF_CLASS_PROPERTY(name##Bottom, type, default_value, state) \
    CANVAS_DEF_CLASS_PROPERTY(name##Left, type, default_value, state)

#define CANVAS_DEF_PROP_YOGA_SETTER(name, position) \
    void setProp##name##position(float val) override \
    { \
        p_##name##position.set(val); \
        if (p_##name##position.isPercentageValue()) { \
            YGNodeStyleSet##name##Percent(m_YogaRef, YGEdge##position, isnan(val) ? YGUndefined : val); \
        } else { \
            YGNodeStyleSet##name(m_YogaRef, YGEdge##position, isnan(val) ? YGUndefined : val); \
        } \
    }

#define CANVAS_DEF_PROP_YOGA_SETTER_POSITION(position) \
    void setProp##position(float val) override \
    { \
        p_##position.set(val); \
        if (p_##position.isPercentageValue()) { \
            YGNodeStyleSetPositionPercent(m_YogaRef, YGEdge##position, isnan(val) ? YGUndefined : val); \
        } else { \
            YGNodeStyleSetPosition(m_YogaRef, YGEdge##position, isnan(val) ? YGUndefined : val); \
        } \
    }

/* "left" and "top" : a canvas that is out of the flow only moves (MoveNode()) */
#define CANVAS_DEF_PROP_YOGA_SETTER_PLACE(position) \
    void setProp##position(float val) override \
    { \
        p_##position.set(val); \
        if (p_##position.isPercentageValue()) { \
            YGNodeStyleSetPositionPercent(m_YogaRef, YGEdge##position, isnan(val) ? YGUndefined : val); \
        } else if (MoveNode(m_YogaRef, YGEdge##position, val)) { \
            this->inkChanged(); \
        } else { \
            YGNodeStyleSetPosition(m_YogaRef, YGEdge##position, isnan(val) ? YGUndefined : val); \
        } \
    }

#define CANVAS_DEF_PROP_CARDINAL_YOGA_SETTER(name) \
    CANVAS_DEF_PROP_YOGA_SETTER(name, Top) \
    CANVAS_DEF_PROP_YOGA_SETTER(name, Right) \
    CANVAS_DEF_PROP_YOGA_SETTER(name, Bottom) \
    CANVAS_DEF_PROP_YOGA_SETTER(name, Left)


class CanvasHandlerBase
{
public:
    /*
        What was asked for a property of the layout (Yoga has it too, as what it computes
        with) : a value, and whether it's a percentage. 8 bytes for a float : a canvas has
        22 of them (they were 40 bytes each until December 2026, with a name, a pointer to
        the canvas and a state nothing read).
    */
    template <typename T>
    class CanvasProperty
    {
    public:
        static constexpr float kUndefined_Value  = NAN;

        explicit CanvasProperty(T val) : m_Value(val) {}

        inline T get() const {
            return m_Value;
        }

        inline operator T() const {
            return get();
        }

        inline void set(T val) {
            m_Value = val;
        }

        inline CanvasProperty<T> &operator=(const T& val) {
            set(val);
            return *this;
        }

        void setInherit() {}
        void reset() {}

        void setIsPercentageValue(bool val) {
            m_IsPercentage = val;
        }

        bool isPercentageValue() const {
            return m_IsPercentage;
        }
    private:
        T m_Value;
        bool m_IsPercentage = false;
    };

    /*
        The same, with what was computed of it at the last frame ("cached") : the place of
        the canvas in the window, its size
    */
    template <typename T>
    class CanvasComputedProperty : public CanvasProperty<T>
    {
    public:
        explicit CanvasComputedProperty(T val) : CanvasProperty<T>(val), m_CachedValue(val) {}

        inline T getCachedValue() const {
            return m_CachedValue;
        }

        inline void setCachedValue(T val) {
            m_CachedValue = val;
        }

        inline CanvasComputedProperty<T> &operator=(const T& val) {
            this->set(val);
            return *this;
        }
    private:
        T m_CachedValue;
    };

    CANVAS_DEF_CLASS_PROPERTY(Right,        float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_PROPERTY(Bottom,       float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_COMPUTED_PROPERTY(Top,    float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_COMPUTED_PROPERTY(Left,   float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_COMPUTED_PROPERTY(Width,  float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_COMPUTED_PROPERTY(Height, float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_PROPERTY(MinWidth,     float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_PROPERTY(MinHeight,    float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_PROPERTY(MaxWidth,     float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_PROPERTY(MaxHeight,    float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_PROPERTY(Coating,      float, 0,   State::kDefault);
    CANVAS_DEF_CLASS_PROPERTY(EventReceiver,bool, true, State::kDefault);
    CANVAS_DEF_CLASS_PROPERTY(Display,      bool, true, State::kDefault);
    CANVAS_DEF_CLASS_PROPERTY(Opacity,      float, 1.0, State::kDefault);
    CANVAS_DEF_CLASS_CARDINAL_PROPERTY(Margin,   float, NAN, State::kDefault);
    CANVAS_DEF_CLASS_CARDINAL_PROPERTY(Padding,  float, NAN, State::kDefault);

    virtual CanvasHandlerBase *getParentBase()=0;
};


// {{{ CanvasHandler
class CanvasHandler : public CanvasHandlerBase, public Core::Events
{
public:
    friend class SkiaContext;
    friend class TailwindEngine;
    friend class Nidium::Frontend::Context;
    friend class Binding::JSCanvas;
    friend class Binding::Canvas2DContext;
    friend class Animation;
    friend class AnimatedSetter;

    static const uint8_t EventID = 1;


    enum Flags
    {
        kDrag_Flag = 1 << 0
    };

    enum EventsChangedProperty
    {
        kContentHeight_Changed,
        kContentWidth_Changed
    };

    enum Events
    {
#undef MOUSE_EVENT /* <windows.h> */
        RESIZE_EVENT = 1,
        LOADED_EVENT,
        CHANGE_EVENT,
        MOUSE_EVENT,
        TOUCH_EVENT,
        DRAG_EVENT,
        SCROLL_EVENT,
        PAINT_EVENT,
        MOUNT_EVENT,
        UNMOUNT_EVENT,
        CONTEXTLOST_EVENT,
        /* WEBGL_lose_context : the events of WebGL, see WebGLContext::loseContext() */
        WEBGLCONTEXTLOST_EVENT,
        WEBGLCONTEXTRESTORED_EVENT
    };

    enum Position
    {
        POSITION_FRONT,
        POSITION_BACK
    };

    enum COORD_POSITION
    {
        COORD_RELATIVE,
        COORD_ABSOLUTE,
        COORD_FIXED,
        COORD_DEFAULT
    };

    enum Visibility
    {
        CANVAS_VISIBILITY_VISIBLE,
        CANVAS_VISIBILITY_HIDDEN
    };


    CanvasContext *m_Context;
    /*
        The JS object of its JSCanvas, for who keeps the canvas alive to trace
        (its parent, its context) : the m_Instance of the JSCanvas is weak.
        Traced by the JSCanvas too, the engine drops a reference nobody traces.
    */
    JSHeap<v8::Object> m_JsObj;
    /*
        Its JSCanvas, null for a canvas that has no JS object. What finds a
        canvas otherwise than by being given it by JS (its number, its id, the
        tree) gets its object from JSCanvas::LiveObject(), not from m_JsObj :
        once the collector found the object dead, and until the canvas is
        deleted, m_JsObj refers to nothing that can be read.
    */
    Binding::JSCanvas *m_JsCanvas = nullptr;
    v8::Isolate *m_JsCx;

    struct
    {
        int width;
        int height;
        /* On a pixel of the display, which isn't always a whole point */
        double scrollTop;
        double scrollLeft;
        int _width, _height;
    } m_Content;

    struct
    {
        int x, y, xrel, yrel;
        bool consumed;
    } m_MousePosition;

    CanvasContext *getContext() const
    {
        return m_Context;
    }

    double getZoom() const
    {
        return m_Zoom;
    }

    inline float getPropLeftAbsolute()
    {
        return this->getComputedAbsoluteLeft();
    }

    /*
        Where the canvas is on the window at the last frame (the scroll of
        its parents included) : the box that contains it once transformed
        (scale, rotate... of it and of its parents), with the matrix the
        frame composed it with
    */
    SkRect getWindowRect() const
    {
        SkRect rect = SkRect::MakeXYWH(p_Left.getCachedValue(), p_Top.getCachedValue(),
                                       getComputedWidth(), getComputedHeight());

        /* (the matrix is about the place it has) */
        return (m_Transformed ? m_Matrix.mapRect(rect) : rect).makeOffset(this->movedSince());
    }

    inline float getPropTopAbsolute()
    {
        return this->getComputedAbsoluteTop();
    }

    float getTopScrolled()
    {
        float top = getPropTop();
        if (m_CoordPosition == COORD_RELATIVE && m_Parent != NULL) {
            top -= m_Parent->m_Content.scrollTop;
        }

        return top;
    }

    float getLeftScrolled()
    {
        float left = getPropLeft();
        if (m_CoordPosition == COORD_RELATIVE && m_Parent != NULL) {
            left -= m_Parent->m_Content.scrollLeft;
        }
        return left;
    }

    /*
        Get the real dimensions computed by Yoga
    */
    bool getDimensions(float *width, float *height,
        float *left = nullptr, float *top = nullptr,
        float *aleft = nullptr, float *atop = nullptr)
    {
        *width = YGNodeLayoutGetWidth(m_YogaRef);
        *height = YGNodeLayoutGetHeight(m_YogaRef);

        if (isnan(*width) || isnan(*height)) {
            return false;
        }

        if (left) {
            *left = YGNodeLayoutGetLeft(m_YogaRef);
            if (isnan(*left)) {
                return false;
            }
        }

        if (top) {
            *top = YGNodeLayoutGetTop(m_YogaRef);
            if (isnan(*top)) {
                return false;
            }
        }

        if (aleft) {
            *aleft = this->getComputedAbsoluteLeft();
        }

        if (atop) {
            *atop = this->getComputedAbsoluteTop();
        }

        *width = ceilf(*width);
        *height = ceilf(*height);

        *left = floorf(*left);
        *top = floorf(*top);

        return true;
    }

    inline float getComputedTop() const {
        return YGNodeLayoutGetTop(m_YogaRef);
    }

    inline float getComputedLeft() const {
        return YGNodeLayoutGetLeft(m_YogaRef);
    }

    inline float getComputedRight() const {
        return YGNodeLayoutGetRight(m_YogaRef);
    }

    inline float getComputedBottom() const {
        return YGNodeLayoutGetBottom(m_YogaRef);
    }

    inline float getComputedWidth() const {
        return YGNodeLayoutGetWidth(m_YogaRef);
    }

    inline float getComputedHeight() const {
        return YGNodeLayoutGetHeight(m_YogaRef);
    }

    inline float getComputedAbsoluteLeft() const {
        return p_Left.getCachedValue() + this->movedSince().x();
    }

    inline float getComputedAbsoluteTop() const {
        return p_Top.getCachedValue() + this->movedSince().y();
    }

    /*
        Something changed how far out of its box this canvas, or what
        it has, draws (or whether it shows) : the parents that only look at a part of their
        children (RowList) look at all of them at the next frame
    */
    void inkChanged();

    Frontend::Context *getNidiumContext() const
    {
        return m_NidiumContext;
    }

    CANVAS_DEF_PROP_CARDINAL_YOGA_SETTER(Padding);
    CANVAS_DEF_PROP_CARDINAL_YOGA_SETTER(Margin);
    CANVAS_DEF_PROP_YOGA_SETTER_PLACE(Top);
    CANVAS_DEF_PROP_YOGA_SETTER_POSITION(Right);
    CANVAS_DEF_PROP_YOGA_SETTER_POSITION(Bottom);
    CANVAS_DEF_PROP_YOGA_SETTER_PLACE(Left);

    void setPropDisplay(bool state) override
    {
        p_Display.set(state);

        YGNodeStyleSetDisplay(m_YogaRef, state ? YGDisplayFlex : YGDisplayNone);
    }

    void setOverflow(bool state) {
        this->setClipsContent(!state);
        /*
            What scrolls clips what it has, but isn't a closed box : with YGOverflowHidden, Yoga
            measures a child with the height that is seen as the most it can have, and the height of
            a row (columns next to each other) stopped there, its padding with it
        */
        YGNodeStyleSetOverflow(m_YogaRef,
                               state || m_ScrollableX || m_ScrollableY ? YGOverflowScroll : YGOverflowHidden);
    }

    /* What is out of the canvas isn't drawn : unlike setOverflow(), the style given to Yoga is left as it is */
    void setClipsContent(bool clips) {
        if (m_Overflow == clips) {
            m_Overflow = !clips;
            this->inkChanged();
        }
    }

    bool canOverflow() const {
        return m_Overflow;
    }

    /*
        The size of the canvas is the one its text needs, for the width the
        layout gives it : Yoga asks while it lays the tree out (a canvas
        measured this way can't have children). Null : sized by its style.
    */
    void setMeasure(std::shared_ptr<Paragraph> paragraph);

    Paragraph *getMeasure() const {
        return m_Measure.get();
    }

    void setPropCoating(float value) override;

    void setScale(double x, double y);

    void setId(const char *str);

    double getScaleX() const
    {
        return m_ScaleX;
    }

    double getScaleY() const
    {
        return m_ScaleY;
    }

    uint64_t getIdentifier(char **str = NULL)
    {
        if (str != NULL) {
            *str = m_Identifier.str;
        }

        return m_Identifier.idx;
    }

    void setAllowNegativeScroll(bool val)
    {
        m_AllowNegativeScroll = val;
    }

    bool getAllowNegativeScroll() const
    {
        return m_AllowNegativeScroll;
    }

    COORD_POSITION getPositioning() const
    {
        return m_CoordPosition;
    }

    CanvasHandler(float width,
                  float height,
                  Frontend::Context *nctx,
                  bool lazyLoad = false);

    virtual ~CanvasHandler();


    void unrootHierarchy();

    void setContext(CanvasContext *context);
    /* The canvas has no context anymore, and the context no canvas */
    void detachContext();

    /*
        The canvas is a box of CSS : it paints |style| and |text| (one of
        them can be null, both : it isn't a box anymore) without a script,
        and has no "paint" event. The text is inside its paddings and its
        borders. False for a canvas that has another context.
    */
    bool setBox(std::shared_ptr<const BoxStyle> style, std::shared_ptr<Paragraph> text);

    /*
        What is drawn behind the canvas, whatever its context is (none included) : the window under it
        blurred, a shader... Null : nothing but what its box has (BoxStyle::effect)
    */
    void setBackgroundEffect(std::shared_ptr<BackgroundEffect> effect);
    /* The one that is drawn */
    const BackgroundEffect *getBackgroundEffect() const;
    /* The corners it has, in points, for the size of the canvas */
    double getBackgroundRadius() const;

    BackgroundEffect::Backdrop &backdrop()
    {
        return m_Backdrop;
    }

    struct Insets
    {
        float top, right, bottom, left;
    };

    /* The paddings and the borders the layout gave, together */
    Insets getInsets() const;

    void setPropWidth(float width) override;
    void setPropHeight(float height) override;

    void setPropMinWidth(float width) override;
    void setPropMinHeight(float height) override;

    void setPropMaxWidth(float width) override;
    void setPropMaxHeight(float height) override;

    void setSize(float width, float height, bool redraw = true);
    void setPositioning(CanvasHandler::COORD_POSITION mode);
    void setScrollTop(double value);

    double getScrollLeft() const
    {
        return m_Content.scrollLeft;
    }

    double getScrollTop() const
    {
        return m_Content.scrollTop;
    }

    void setScrollLeft(double value);

    /*
        Transformation applied when the canvas is composed, after the
        layout (nothing is laid out again) : scale, rotation (degrees) and
        translation around the origin (a fraction of the size, the center by
        default). Its children are transformed with it, and the mouse events
        are given where they are on the transformed canvas.
    */
    struct Transform
    {
        float scaleX = 1, scaleY = 1;
        float rotate = 0;
        float translateX = 0, translateY = 0;
        float originX = 0.5f, originY = 0.5f;

        bool isIdentity() const
        {
            return scaleX == 1 && scaleY == 1 && rotate == 0 && translateX == 0
                   && translateY == 0;
        }

        bool operator==(const Transform &other) const = default;
    };

    const Transform &getTransform() const
    {
        return m_Transform;
    }

    void setTransform(const Transform &transform)
    {
        if (transform != m_Transform) {
            m_Transform = transform;
            this->inkChanged();
        }
    }

    void askedPosition(float *left, float *top);
    bool isOutOfBound();
    Rect getPlacedRect();
    Rect getViewport();
    Rect getVisibleRect();

    bool bringToFront();
    bool sendToBack();
    void addChild(CanvasHandler *insert,
                  CanvasHandler::Position position = POSITION_FRONT);

    void insertBefore(CanvasHandler *insert, CanvasHandler *ref);
    void insertAfter(CanvasHandler *insert, CanvasHandler *ref);

    int getContentWidth();
    int getContentHeight();
    void setHidden(bool val);
    /*
        Whether a press on the canvas drags the window (a window without title bar is moved
        from what the application says) : yes, no, or what its parent says. See
        Frontend::Context::isWindowDragAt().
    */
    enum WindowDrag {
        kWindowDrag_Inherit,
        kWindowDrag_Yes,
        kWindowDrag_No
    };

    void setWindowDrag(WindowDrag drag);
    WindowDrag getWindowDrag() const
    {
        return m_WindowDrag;
    }

    bool isDisplayed() const;
    bool isHidden() const;
    bool hasAFixedAncestor() const;
    void setPropOpacity(float val) override;
    void setZoom(double val);
    void removeFromParent(bool willBeAdopted = false);
    void getChildren(CanvasHandler **out) const;

    bool checkLoaded(bool async = false);

    /*
        Gives the surface of the canvas a size of its own, in pixels : the
        layout doesn't change it anymore, what is drawn has these pixels as
        units (not the points of the display) and the surface is stretched
        to the canvas when it's composed, as the bitmap of a <canvas> of
        HTML. Chosen before the canvas has a context (false otherwise).
    */
    bool setSurfaceSize(int width, int height);

    bool hasSurfaceSize() const
    {
        return m_SurfaceWidth > 0;
    }

    /* How many pixels of its surface a unit of the contexts of the canvas is */
    float getPixelRatio() const;

    /*
        The pixels of its surface a point of the canvas has, when that isn't
        what the display has (0, the default) : the surface still follows the
        layout, and is stretched to the canvas when it's composed. A WebGL
        context has one pixel per point unless it asks for more (see
        JSCanvas::JS_getContext()) : everything of WebGL counts in pixels of
        the drawing buffer (the viewport, the scissor, gl_FragCoord,
        readPixels(), the textures an application sizes after its canvas), so
        an application written where a point is a pixel draws the same
        anywhere. A WebGPU one has the pixels of the display unless it asks
        for fewer. Chosen before the canvas has a context.
    */
    void setSurfaceRatio(float ratio)
    {
        m_SurfaceRatio = ratio;
    }
    /* True when its surface hasn't the pixels its place in the window has */
    bool isStretched() const;

    float m_SurfaceRatio = 0;

    int m_SurfaceWidth  = 0;
    int m_SurfaceHeight = 0;

    void setCursor(int cursor);
    int getCursor();

    /*
        The configuration of Yoga for the boxes of CSS (setLayout()) : the
        layout of the specification, without what the other canvases keep
        of the old Yoga
    */
    static YGConfigRef StandardLayoutConfig();
    /* What Yoga does as CSS, |errata| is what it doesn't */
    static void ConfigureLayout(YGConfigRef config, YGErrata errata);

    /* The layout of a box of CSS, copied from a node that has it. |clips| : what is out of the canvas isn't drawn */
    void setLayoutFrom(YGNodeConstRef from, bool clips);

    YGNodeRef getYogaNode() const
    {
        return m_YogaRef;
    }

    /* The tree that displays its nodes in this canvas (new DisplayTree(canvas)), told when the canvas goes */
    void setDisplayTree(DisplayTree *tree)
    {
        m_DisplayTree = tree;
    }

    DisplayTree *getDisplayTree() const
    {
        return m_DisplayTree;
    }

    /* The node of a display tree whose box this canvas was given to be (DisplayNode::setCanvas()) */
    void setDisplayNode(DisplayNode *node)
    {
        m_DisplayNode = node;
    }

    void setScrollable(bool x, bool y)
    {
        m_ScrollableX = x;
        m_ScrollableY = y;

        /* Not for what setLayout() gave its style to, which says it itself */
        if (!m_Overflow && !m_ContentHasEdges) {
            this->setOverflow(false);
        }
    }

    /*
        What setLayout() says of a canvas placed by Yoga alone : fixed, it
        stays where it is when what its parent has is scrolled, and isn't a
        part of what is scrolled (the bar of a box that scrolls)
    */
    void setFixedInParent(bool fixed)
    {
        if (fixed != (m_CoordPosition == COORD_FIXED)) {
            this->inkChanged();
        }

        if (fixed) {
            m_CoordPosition = COORD_FIXED;
        } else if (m_CoordPosition == COORD_FIXED) {
            m_CoordPosition = COORD_DEFAULT;
        }
    }

    bool isScrollable() {
        // XXX : Broken with yoga update, needs to be updated once ready
        /*
        return (m_ScrollableX && this->getWidth() < this->getContentWidth(true))
                || (m_ScrollableY && this->getHeight() < this->getContentHeight(true));
        */

        return (m_ScrollableX || m_ScrollableY);
    }

    /*
        True when it scrolls along the axis (x, y) scrolls the most, whatever it
        has to scroll (an element that scrolls what it draws by itself) ; along
        any axis for a scroll that says nothing yet
    */
    bool scrollsAlong(double x, double y)
    {
        if (x == 0 && y == 0) {
            return this->isScrollable();
        }

        return fabs(y) >= fabs(x) ? m_ScrollableY : m_ScrollableX;
    }

    void scroll(double x, double y);
    /* True when scrolling by (x, y) would move it, along the axis that is scrolled the most */
    bool canScrollBy(double x, double y);
    /* Fires its scroll event, then scrolls unless a listener refused */
    void scrollFromEvent(Frontend::InputEvent *ev);
    void handleScroll(Frontend::InputEvent *ev);

    void invalidate()
    {
        m_NeedPaint = true;
    }

    CanvasHandler *getParent() const
    {
        return m_Parent;
    }

    CanvasHandlerBase *getParentBase() override
    {
        return m_Parent;
    }

    CanvasHandler *getFirstChild() const
    {
        return m_Children;
    }
    CanvasHandler *getLastChild() const
    {
        return m_Last;
    }
    CanvasHandler *getNextSibling() const
    {
        return m_Next;
    }
    CanvasHandler *getPrevSibling() const
    {
        return m_Prev;
    }
    int32_t countChildren() const;
    bool containsPoint(float x, float y);
    /*
        The canvas an event of the mouse at (x, y) of the window would be given first, among
        the ones in this one (the root) : what dispatchMouseEvents() answers during a frame,
        asked at once, for what can't wait for a frame (a finger : the application says at once
        whether it keeps it). From where the canvases were at the last frame : nothing is laid
        out. Null when none takes it.
    */
    CanvasHandler *canvasAt(float x, float y);
    void layerize(LayerizeContext &layerContext,
        std::vector<ComposeContext> &compList, bool draw, uint64_t frame);

    /*
        A box painted by nidium : a background, a border and a shadow (the
        native painting of Elements.Element, see element.js). A canvas with a
        box and no context gets no paint event : the box is composed as a
        box drawn by the frame (drawBox()). Once the canvas has a context, the
        box is ignored.
    */
    struct Box
    {
        uint32_t background  = 0;
        uint32_t borderColor = 0;
        float borderWidth    = 0;
        /* < 0 : none (the border then has square corners too) */
        float radius         = -1;
        uint32_t shadowColor = 0;
        float shadowBlur     = 0;
        float shadowX        = 0;
        float shadowY        = 0;

        bool operator==(const Box &) const = default;

        bool fills() const
        {
            return (background >> 24) != 0;
        }
        bool strokes() const
        {
            return (borderColor >> 24) != 0 && borderWidth > 0;
        }
    };

    void setBox(const Box &box);
    void clearBox();
    bool hasBox() const
    {
        return m_HasBox;
    }
    /* The box of CSS it was given (setBox(style, text)), which is its context, or null */
    const BoxContext *getBoxContext() const
    {
        return m_Box.get();
    }
    /* Composed as a box : no context */
    bool composesBox() const
    {
        return m_HasBox && !m_Context;
    }
    /* The box draws something */
    bool boxDraws() const
    {
        return m_HasBox && (m_FrameBox.fills() || m_FrameBox.strokes());
    }
    /*
        What the box draws : the pixels of the window it can change (the
        size the surface of a context would have, from 0, 0) and an id that
        changes with them
    */
    void boxArea(float ratio, float *width, float *height, uint64_t *content) const;
    /*
        Where the border and the shadow of the box are drawn, from where its
        area starts (pixels) : around the box whatever the coating of the
        canvas is, so they can be out of the area. False for a box that has
        neither.
    */
    bool boxAround(float ratio, SkRect *area) const;
    /* How far around the canvas (points) the box it's composed as draws, 0 without one */
    float boxReach() const;
    /* The same for all it draws itself : its context, its effect, its box */
    float drawReach() const;
    /* Draws the box on |canvas|, whose origin is the one of the area */
    void drawBox(SkCanvas *canvas, float ratio, float opacity) const;
    /*
        The same box drawn directly at |x, y| (pixels of the window) : no
        save(), no clip, no transformation. Returns false for the one that
        is drawn as a whole, translucent with a shadow (drawBox()).
    */
    bool drawPlainBox(SkCanvas *canvas, float ratio, float opacity, float x, float y) const;
    /*
        The same box as quads (BoxBatch), whose area starts at the origin.
        Returns false for the one that is drawn as a whole (drawBox()).
    */
    bool boxQuads(float ratio, float opacity, std::vector<BoxQuad> *quads) const;
    /*
        What both draw : the shadow, the background and the border of the
        box, whose area starts at |x, y|, each with |opacity|
    */
    void paintBox(SkCanvas *canvas,
                  float ratio,
                  float opacity,
                  float x,
                  float y) const;

    CanvasHandler *m_Parent;
    CanvasHandler *m_Children;

    CanvasHandler *m_Next;
    CanvasHandler *m_Prev;
    CanvasHandler *m_Last;

    bool _handleEvent(Frontend::InputEvent *ev);

    uint32_t m_Flags;

    void computeLayoutPositions();

protected:
    void propertyChanged(EventsChangedProperty property);

private:
    /*
        Change the underlying context size (e.g. set the FBO size).
        Logical pixels
    */
    void deviceSetSize(float width, float height);
    /*
        Gives a fixed width or height to the 2D context at once (as the bitmap
        of a canvas of the web), instead of at the next layout.
    */
    void resizeContextNow();
    /*
        Send a (sync) PAINT event.
        JSCanvas will fire a "paint" event immediatly.
    */
    void paint();
    /*
        The context lost its surface : it's dropped, and a "contextlost" event
        is fired (the context is created again by the next paint). Nothing
        calls it since the surface of a canvas that exists is never given to
        another one (SurfaceCache::getCachedSurface()).
    */
    void contextLost();

    void onTouch(Frontend::InputEvent *ev, Core::Args &args, CanvasHandler *handler);
    void onInputEvent(Frontend::InputEvent *ev);
    void onDrag(Frontend::InputEvent *ev, CanvasHandler *target, bool end = false);
    void onDrop(Frontend::InputEvent *ev, CanvasHandler *droped);

    void checkDrag(Frontend::InputEvent *ev,
                   Graphics::CanvasHandler *drag);
    void checkDrop(Frontend::InputEvent *ev,
                   Graphics::CanvasHandler *drag);

    int32_t m_nChildren;
    void dispatchMouseEvents(LayerizeContext &layerContext);
    /* canvasAt(), for this canvas and its children, in the clip of its parents */
    CanvasHandler *hitTest(float x, float y, const Rect *clip, const SkMatrix &clipMatrix, bool layer);
    COORD_POSITION m_CoordPosition;
    Visibility m_Visibility;

    double m_Zoom;

    double m_ScaleX, m_ScaleY;
    bool m_AllowNegativeScroll;
    /* What a scroll left that is less than a pixel of the display, added to the next one */
    double m_ScrollRestX = 0, m_ScrollRestY = 0;

    Frontend::Context *m_NidiumContext;
    WindowDrag m_WindowDrag = kWindowDrag_Inherit;

    struct
    {
        uint64_t idx;
        char *str;
    } m_Identifier;

    void forgetId();
    void recursiveScale(double x, double y, double oldX, double oldY);


    bool m_Overflow;
    bool m_ScrollableX = false;
    bool m_ScrollableY = false;
    /* false : the mouse goes through it (its children still get it) */
    bool m_PointerEvents = true;

    Transform m_Transform;
    /* What animates its properties (Graphics/Animation.h) */
    AnimatedTrack *m_AnimatedTracks = nullptr;

    /* The transformation of the canvas and of its parents, set by layerize() */
    SkMatrix m_Matrix = SkMatrix::I();
    /* m_Matrix is the identity otherwise */
    bool m_Transformed = false;
    /* What the layout gave it, as the last frame read it (layerize()) */
    LaidOut m_LaidOut;

    /*
        Many children, each one under the one before (a list, a column that scrolls) : a
        frame only goes to the ones that are near the clip, when nothing changed in any
        of them since it went to all.
    */
    struct RowList
    {
        /* The first row the last frame went to, and the first child that isn't a row (null : they all are) */
        CanvasHandler *from = nullptr, *end = nullptr;
        /* How far above and under its box one of them draws, with what it has */
        float reach = 0;
        /* What they make of the size of the content */
        int width = 0, height = 0;
    };
    enum RowsState : uint8_t
    {
        /* A child, or something in one, changed since the last walk */
        kRows_Changed,
        /*
            Nothing did : the next walk looks for rows if it finds this again. One walk in
            kLooksEvery does anyway : what changes at each frame can be next to them (a scroll bar)
        */
        kRows_Quiet,
        /* It looked, there are none */
        kRows_None,
        /* |m_RowList| */
        kRows_Found
    };
    RowsState m_Rows = kRows_Changed;
    uint8_t m_RowsWalks = 0;
    /* It's one of the rows of its parent */
    bool m_IsRow = false;
    /*
        What the last walk didn't go to : some of the rows, or no child at all (they are clipped).
        These are still placed as they were before (movedSince()).
    */
    enum Skips : uint8_t
    {
        kSkips_Nothing,
        kSkips_Rows,
        kSkips_All
    };
    Skips m_Skips = kSkips_Nothing;
    /* Where the children are placed from, and where the last walk placed this canvas from */
    float m_ChildrenLeft = 0, m_ChildrenTop = 0;
    float m_WalkLeft = 0, m_WalkTop = 0;
    std::unique_ptr<RowList> m_RowList;

    /* A child came or went, or the layout placed them again */
    void childrenChanged();
    /* Fewer cost nothing to look at */
    static constexpr int kManyRows = 32;
    static constexpr int kLooksEvery = 8;
    void findRows();
    CanvasHandler *firstRowFrom(float top);
    /*
        Between which heights, from the top of its box, the canvas and what it has draw.
        False when it isn't known : placed in the window, rotated, scaled...
    */
    bool inkOf(float *top, float *bottom) const;
    /* How far it is from where it was placed, for what no walk went to since */
    SkPoint movedSince() const;

    /* Where |x, y| (pixels of the window) is on the canvas, transformed or not */
    void layerPoint(double x, double y, double *lx, double *ly) const;

    /*
        A box of CSS (laid out with setLayout()) : what it scrolls ends
        after its padding and its border, as its content starts after them
    */
    bool m_ContentHasEdges = false;
    bool m_Loaded;
    int m_Cursor;
    bool m_NeedPaint = true;
    std::shared_ptr<Paragraph> m_Measure;
    /* |m_Context| when the canvas is a box : the other contexts are owned by their JS object */
    std::unique_ptr<BoxContext> m_Box;
    std::shared_ptr<BackgroundEffect> m_BackgroundEffect;
    BackgroundEffect::Backdrop m_Backdrop;
    DisplayTree *m_DisplayTree = nullptr;
    DisplayNode *m_DisplayNode = nullptr;
    /* false : the 2D context records what is drawn, see SkiaContext::CreateRecording() */
    bool m_OwnSurface = true;

    bool m_HasBox = false;
    Box m_FrameBox;
    uint64_t m_BoxHash = 1;


    /* Reference to the Yoga node */
    YGNodeRef m_YogaRef;
};


} // namespace Graphics
} // namespace Nidium

#endif
