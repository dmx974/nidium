/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include <cmath>
#include "Graphics/CanvasHandler.h"
#include "Graphics/Animation.h"

#include <stdio.h>
#include <stdlib.h>
#include <stdbool.h>
#include <string.h>

#include "Binding/JSApi.h"

#include "Interface/SystemInterface.h"
#include "Binding/JSCanvas2DContext.h"
#include "Graphics/BoxContext.h"
#include "Graphics/DisplayTree.h"
#include "Graphics/Paragraph.h"

#include "include/core/SkBlurTypes.h"
#include "include/core/SkCanvas.h"
#include "include/core/SkData.h"
#include "include/core/SkMaskFilter.h"
#include "include/core/SkPaint.h"
#include "include/core/SkShader.h"
#include "include/effects/SkRuntimeEffect.h"

/* <windows.h> (included by the headers above) : CanvasHandler::MOUSE_EVENT */
#undef MOUSE_EVENT

using Nidium::Core::Args;
using Nidium::Frontend::Context;
using Nidium::Frontend::InputEvent;
using Nidium::Frontend::InputTouch;
using Nidium::Frontend::InputHandler;
using Nidium::Graphics::CanvasHandler;
using Nidium::Binding::Canvas2DContext;
using Nidium::Interface::UIInterface;

namespace Nidium {
namespace Graphics {

CanvasHandler::CanvasHandler(float width,
                             float height,
                             Context *nctx,
                             bool lazyLoad)
    : m_Context(NULL), m_JsCx(nctx->getNJS()->getJSContext()),
      m_Overflow(true), m_Parent(NULL), m_Children(NULL), m_Next(NULL),
      m_Prev(NULL), m_Last(NULL), m_Flags(0), m_nChildren(0),
      m_CoordPosition(COORD_DEFAULT), m_Visibility(CANVAS_VISIBILITY_VISIBLE),
      m_Zoom(1.0), m_ScaleX(1.0), m_ScaleY(1.0),
      m_AllowNegativeScroll(false), m_NidiumContext(nctx),
      m_Loaded(!lazyLoad), m_Cursor(UIInterface::ARROW)
{
    m_Identifier.idx = ++nctx->m_CanvasCreatedIdx;
    m_NidiumContext->registerCanvasSlot(m_Identifier.idx, this);
    m_Identifier.str = nullptr;

    if (!isnan(width)) {
        p_Width = nidium_max(width, 0);
        p_Width.setCachedValue(p_Width);
    }

    if (!isnan(height)) {
        p_Height = nidium_max(height, 0);
        p_Height.setCachedValue(p_Height);
    }

    m_YogaRef = YGNodeNewWithConfig(nctx->m_YogaConfig);

    YGNodeSetContext(m_YogaRef, this);

    static const bool told = [] {
        TellLaidOut([](void *context) { static_cast<CanvasHandler *>(context)->childrenChanged(); });

        return true;
    }();
    (void)told;

    if (p_Width >= 0) {
        YGNodeStyleSetWidth(m_YogaRef, p_Width);
    }

    if (p_Height >= 0) {
        YGNodeStyleSetHeight(m_YogaRef, p_Height);
    }

    YGNodeStyleSetOverflow(m_YogaRef, YGOverflowScroll);

    memset(&m_MousePosition, 0, sizeof(m_MousePosition));

    m_MousePosition.consumed = true;
    /* NaN when the size is left to the layout : not a valid int */
    float contentWidth  = p_Width;
    float contentHeight = p_Height;

    m_Content.width  = isnan(contentWidth) ? 0 : static_cast<int>(contentWidth);
    m_Content.height = isnan(contentHeight) ? 0 : static_cast<int>(contentHeight);

    m_Content._width  = m_Content.width;
    m_Content._height = m_Content.height;

    m_Content.scrollLeft = 0;
    m_Content.scrollTop  = 0;
}

/* What Yoga calls for a canvas measured by its text */
static YGSize MeasureParagraph(YGNodeConstRef node, float width, YGMeasureMode widthMode,
                               float height, YGMeasureMode heightMode)
{
    CanvasHandler *handler = static_cast<CanvasHandler *>(YGNodeGetContext(node));
    Paragraph *paragraph   = handler ? handler->getMeasure() : nullptr;

    if (!paragraph) {
        return { 0, 0 };
    }

    Paragraph::Fit fit = widthMode == YGMeasureModeExactly ? Paragraph::Fit::kExactly
                         : widthMode == YGMeasureModeAtMost ? Paragraph::Fit::kAtMost
                         : Paragraph::Fit::kUnbounded;

    /*
        Yoga applies a maximal width to the size it is given, but doesn't
        ask again for the height of the text at that width when nothing else
        bounds it (an absolute canvas)
    */
    const YGValue maxWidth = YGNodeStyleGetMaxWidth(node);

    if (maxWidth.unit == YGUnitPoint && fit != Paragraph::Fit::kExactly
        && (fit == Paragraph::Fit::kUnbounded || maxWidth.value < width)) {
        width = maxWidth.value;
        fit   = Paragraph::Fit::kAtMost;
    }

    if (fit == Paragraph::Fit::kAtMost && YGNodeGetConfig(handler->getYogaNode()) == CanvasHandler::StandardLayoutConfig()) {
        /* A box of CSS whose size is the one of its text isn't narrower than its longest word */
        const float least = paragraph->minContent();

        width = std::max(width, maxWidth.unit == YGUnitPoint ? std::min(least, maxWidth.value) : least);
    }

    const SkSize size = paragraph->measure(width, fit);

    return { size.width(), size.height() };
}

/* The least it can be : its longest word (Yoga asks with a width of 0), or as high as its lines are at |width| */
static YGSize MeasureLeast(YGNodeConstRef node, float width, YGMeasureMode widthMode, float height, YGMeasureMode heightMode)
{
    if (widthMode == YGMeasureModeAtMost && width == 0) {
        CanvasHandler *handler = static_cast<CanvasHandler *>(YGNodeGetContext(node));
        Paragraph *paragraph   = handler ? handler->getMeasure() : nullptr;

        return { paragraph ? paragraph->minContent() : 0, 0 };
    }

    return MeasureParagraph(node, width, widthMode, height, heightMode);
}

/* The baseline of its first line, for what is aligned on baselines */
static float BaselineOfParagraph(YGNodeConstRef node, float width, float height)
{
    CanvasHandler *handler = static_cast<CanvasHandler *>(YGNodeGetContext(node));
    Paragraph *paragraph   = handler ? handler->getMeasure() : nullptr;
    skia::textlayout::Paragraph *text = paragraph ? paragraph->get() : nullptr;

    return text ? text->getAlphabeticBaseline() : height;
}

void CanvasHandler::setMeasure(std::shared_ptr<Paragraph> paragraph)
{
    if (paragraph && m_nChildren != 0) {
        /* Yoga only measures leaves */
        return;
    }

    m_Measure = std::move(paragraph);

    if (m_Measure) {
        YGNodeSetMeasureFunc(m_YogaRef, MeasureParagraph);
        YGNodeSetMinContentMeasureFunc(m_YogaRef, MeasureLeast);
        YGNodeSetBaselineFunc(m_YogaRef, BaselineOfParagraph);
        /* The sizes it is given are rounded up : a narrower box would break its last word */
        YGNodeSetNodeType(m_YogaRef, YGNodeTypeText);
        /* Its text changed : the sizes Yoga remembers are the ones of the old one */
        YGNodeMarkDirty(m_YogaRef);
    } else if (YGNodeHasMeasureFunc(m_YogaRef)) {
        YGNodeMarkDirty(m_YogaRef);
        YGNodeSetMeasureFunc(m_YogaRef, nullptr);
        YGNodeSetMinContentMeasureFunc(m_YogaRef, nullptr);
        YGNodeSetBaselineFunc(m_YogaRef, nullptr);
        YGNodeSetNodeType(m_YogaRef, YGNodeTypeDefault);
    }
}

void CanvasHandler::ConfigureLayout(YGConfigRef config, YGErrata errata)
{
    /* Yoga keeps its old mistakes unless it's told not to (YGErrataFlex..., the default of a new configuration) */
    YGConfigSetErrata(config, errata);
    /* A basis in percents ("flex: 1" is 0%) is the size of the content while the one of the container isn't known */
    YGConfigSetExperimentalFeatureEnabled(config, YGExperimentalFeatureWebFlexBasis, true);
    YGConfigSetPointScaleFactor(config, Interface::SystemInterface::GetInstance()->backingStorePixelRatio());
}

YGConfigRef CanvasHandler::StandardLayoutConfig()
{
    static YGConfigRef standard = nullptr;

    if (standard == nullptr) {
        standard = YGConfigNew();
        ConfigureLayout(standard, YGErrataNone);
    }

    return standard;
}

void CanvasHandler::setLayoutFrom(YGNodeConstRef from, bool clips)
{
    if (YGNodeGetConfig(m_YogaRef) != StandardLayoutConfig()) {
        YGNodeSetConfig(m_YogaRef, StandardLayoutConfig());
    }

    YGNodeCopyStyle(m_YogaRef, from);
    this->setFixedInParent(false);
    this->setClipsContent(clips);
    m_ContentHasEdges = true;
}

void CanvasHandler::computeLayoutPositions()
{
    YGNodeCalculateLayout(m_YogaRef, p_Width, p_Height, YGDirectionLTR);

    if (VerifiesLayout()) {
        VerifyLayout(m_YogaRef, p_Width, p_Height);
    }
}

void CanvasHandler::setPositioning(CanvasHandler::COORD_POSITION mode)
{
    if (mode != m_CoordPosition) {
        this->inkChanged();
    }

    m_CoordPosition = mode;
    switch (mode) {
        case CanvasHandler::COORD_DEFAULT:
        case CanvasHandler::COORD_FIXED:
            /* Relative in Yoga means that it interacts with the flexbox */
            YGNodeStyleSetPositionType(m_YogaRef, YGPositionTypeRelative);
            break;
        case CanvasHandler::COORD_RELATIVE:
        case CanvasHandler::COORD_ABSOLUTE:
            YGNodeStyleSetPositionType(m_YogaRef, YGPositionTypeAbsolute);
            break;
    }
}

void CanvasHandler::setId(const char *str)
{
    if (!str) {
        return;
    }

    this->forgetId();

    m_NidiumContext->m_CanvasList.set(str, this);
    m_Identifier.str = strdup(str);
}

/* Another canvas may have been given the same id since : it keeps it */
void CanvasHandler::forgetId()
{
    if (!m_Identifier.str) {
        return;
    }

    if (m_NidiumContext->m_CanvasList.get(m_Identifier.str) == this) {
        m_NidiumContext->m_CanvasList.erase(m_Identifier.str);
    }

    free(m_Identifier.str);
    m_Identifier.str = nullptr;
}

void CanvasHandler::setPropMinWidth(float width)
{
    p_MinWidth.set(width);

    if (p_MinWidth.isPercentageValue()) {
        YGNodeStyleSetMinWidthPercent(m_YogaRef, p_MinWidth);

        return;
    }

    YGNodeStyleSetMinWidth(m_YogaRef, p_MinWidth);
}

void CanvasHandler::setPropMinHeight(float height)
{
    p_MinHeight.set(height);

    if (p_MinHeight.isPercentageValue()) {
        YGNodeStyleSetMinHeightPercent(m_YogaRef, p_MinHeight);

        return;
    }

    YGNodeStyleSetMinHeight(m_YogaRef, p_MinHeight);
}

void CanvasHandler::setPropMaxWidth(float width)
{
    p_MaxWidth.set(width);

    if (p_MaxWidth.isPercentageValue()) {
        YGNodeStyleSetMaxWidthPercent(m_YogaRef, p_MaxWidth);

        return;
    }

    YGNodeStyleSetMaxWidth(m_YogaRef, p_MaxWidth);
}

void CanvasHandler::setPropMaxHeight(float height)
{
    p_MaxHeight.set(height);

    if (p_MaxHeight.isPercentageValue()) {
        YGNodeStyleSetMaxHeightPercent(m_YogaRef, p_MaxHeight);

        return;
    }

    YGNodeStyleSetMaxHeight(m_YogaRef, p_MaxHeight);
}

void CanvasHandler::setPropWidth(float width)
{
    if (p_Width.get() == width) {
        return;
    }

    p_Width.set(width);

    if (isnan(width)) {
        YGNodeStyleSetWidthAuto(m_YogaRef);
        return;
    }

    if (p_Width.isPercentageValue()) {
        YGNodeStyleSetWidthPercent(m_YogaRef, width >= 0 && !isnan(width) ? width : YGUndefined);
    } else {
        YGNodeStyleSetWidth(m_YogaRef, width >= 0 && !isnan(width) ? width : YGUndefined);
        resizeContextNow();
    }
}

void CanvasHandler::setPropHeight(float height)
{
    if (p_Height.get() == height) {
        return;
    }

    p_Height.set(height);

    if (isnan(height)) {
        YGNodeStyleSetHeightAuto(m_YogaRef);
        return;
    }

    if (p_Height.isPercentageValue()) {
        YGNodeStyleSetHeightPercent(m_YogaRef, height >= 0 && !isnan(height) ? height : YGUndefined);
    } else {
        YGNodeStyleSetHeight(m_YogaRef, height >= 0 && !isnan(height) ? height : YGUndefined);
        resizeContextNow();
    }
}

/*
    Without it, what is drawn between a change of size and the next layout is
    clipped to the old size (the context only grows at the layout, keeping
    what was drawn), so a canvas resized then drawn once stays cut. The
    layout can still give another size (flex, min/max): it resizes the
    context again, as before. Not the root canvas (the window).
    WebGL too : its framebuffer is replaced by a new size (cleared, as on the
    web), what was drawn before the layout was lost.
*/
void CanvasHandler::resizeContextNow()
{
    if (!m_Context || this == m_NidiumContext->getRootHandler()) {
        return;
    }

    float width = p_Width.get(), height = p_Height.get();
    float cw = p_Width.getCachedValue(), ch = p_Height.getCachedValue();

    if (!isnan(width) && width >= 0 && !p_Width.isPercentageValue()) {
        cw = width;
    }
    if (!isnan(height) && height >= 0 && !p_Height.isPercentageValue()) {
        ch = height;
    }
    if (isnan(cw) || isnan(ch) || cw <= 0 || ch <= 0) {
        return;
    }

    m_Context->setSize(cw + (p_Coating * 2), ch + (p_Coating * 2));
}

void CanvasHandler::setSize(float width, float height, bool redraw)
{
    Animation::Release(this, AnimatedProperty::kWidth);
    Animation::Release(this, AnimatedProperty::kHeight);
    setPropWidth(width);
    setPropHeight(height);
}

bool CanvasHandler::setSurfaceSize(int width, int height)
{
    width  = nidium_max(width, 1);
    height = nidium_max(height, 1);

    if (m_Context && !this->hasSurfaceSize()) {
        /* What it drew has the units of the display */
        return false;
    }

    if (width == m_SurfaceWidth && height == m_SurfaceHeight) {
        return true;
    }

    m_SurfaceWidth  = width;
    m_SurfaceHeight = height;

    if (m_Context) {
        m_Context->setSize(width, height);
        this->invalidate();
    }

    return true;
}

float CanvasHandler::getPixelRatio() const
{
    if (this->hasSurfaceSize()) {
        return 1.f;
    }

    return m_SurfaceRatio > 0 ? m_SurfaceRatio
                              : Interface::SystemInterface::GetInstance()->backingStorePixelRatio();
}

bool CanvasHandler::isStretched() const
{
    return this->hasSurfaceSize()
           || (m_SurfaceRatio > 0
               && m_SurfaceRatio != Interface::SystemInterface::GetInstance()->backingStorePixelRatio());
}

void CanvasHandler::deviceSetSize(float width, float height)
{
    /* A surface with its own size doesn't follow the layout */
    if (m_Context && !this->hasSurfaceSize()) {
        m_Context->setSize(width + (p_Coating * 2),
                           height + (p_Coating * 2));

        m_NidiumContext->statsIncResize();
    }

    Args arg;

    arg[0].set(width);
    arg[1].set(height);

    this->fireEventSync<CanvasHandler>(RESIZE_EVENT, arg);
}


void CanvasHandler::setPropCoating(float coating)
{
    if (coating == p_Coating) {
        return;
    }

    int tmppadding = p_Coating;

    p_Coating = nidium_max(coating, 0);
    this->inkChanged();

    if (m_Context && !this->hasSurfaceSize()) {
        /* The size the layout gave : a canvas whose style has no size has no other */
        float width  = p_Width.getCachedValue();
        float height = p_Height.getCachedValue();

        m_Context->translate(-tmppadding, -tmppadding);

        if (!std::isnan(width) && !std::isnan(height)) {
            m_Context->setSize(width + (p_Coating * 2),
                               height + (p_Coating * 2));
        }

        m_Context->translate(p_Coating, p_Coating);

        this->invalidate();
    }
}

/*
    A position is kept on a pixel of the display (half a point on a display
    with a ratio of 2): what is drawn stays sharp. What is left is kept for
    the next time, so that slow scrolling adds up.
*/
static double SnapScroll(double value, double *rest)
{
    double ratio   = Interface::SystemInterface::GetInstance()->backingStorePixelRatio();
    double snapped = round((value + *rest) * ratio) / ratio;

    *rest = value + *rest - snapped;

    return snapped;
}

/*
    A position kept between 0 and |max|. At an end, what is left of a pixel is
    only kept when it comes back from the end : what would go further out is
    dropped. A slow scroll that starts at an end (less than a pixel at a time,
    which is every one of them on a display with one pixel per point) then
    adds up like any other ; the rest was dropped at each step, and the
    content never moved.
*/
static double BoundScroll(double pos, double max, double *rest)
{
    if (pos >= max) {
        if (pos > max || *rest > 0) {
            *rest = 0;
        }

        pos = max;
    }

    if (pos <= 0) {
        if (pos < 0 || *rest < 0) {
            *rest = 0;
        }

        /* Not the negative zero a position rounded from under zero is */
        pos = 0;
    }

    return pos;
}

void CanvasHandler::setScrollLeft(double value)
{
    if (value < 0 && !m_AllowNegativeScroll) value = 0;

    if (m_Content.scrollLeft != value) {
        this->inkChanged();
    }

    m_Content.scrollLeft = value;
}

void CanvasHandler::setScrollTop(double value)
{
    if (value < 0 && !m_AllowNegativeScroll) value = 0;

    /* What it has moves, in a row no frame may go to (a scroll of the rows themselves isn't one of a row) */
    if (m_Content.scrollTop != value) {
        this->inkChanged();
    }

    m_Content.scrollTop = value;
}

/*
    False when it's already there : taking a canvas out and putting it back loses its layout until the
    next one is computed (it's drawn nowhere meanwhile)
*/
bool CanvasHandler::bringToFront()
{
    if (!m_Parent || !m_Next) {
        return false;
    }

    m_Parent->addChild(this, POSITION_FRONT);

    return true;
}

bool CanvasHandler::sendToBack()
{
    if (!m_Parent || !m_Prev) {
        return false;
    }

    m_Parent->addChild(this, POSITION_BACK);

    return true;
}

void CanvasHandler::insertBefore(CanvasHandler *insert, CanvasHandler *ref)
{
    if (!ref || !insert) {
        this->addChild(insert, POSITION_FRONT);
        return;
    }
    if (ref->getParent() != this || ref == insert || insert == this) {
        return;
    }

    insert->removeFromParent(true);

    /*
        The node of Yoga goes where the canvas goes in the list. Looked for from both ends : the rows a list
        adds go before what follows it, often the last child, and each one would go through all of them
    */
    uint32_t index = 0;
    CanvasHandler *first = m_Children, *last = m_Last;

    for (; first != ref && last != ref; first = first->m_Next, last = last->m_Prev) {
        index++;
    }
    if (first != ref) {
        index = m_nChildren - 1 - index;
    }

    insert->m_Prev = ref->m_Prev;
    insert->m_Next = ref;

    if (ref->m_Prev) {
        ref->m_Prev->m_Next = insert;
    } else {
        m_Children = insert;
    }
    ref->m_Prev = insert;

    YGNodeInsertChild(m_YogaRef, insert->m_YogaRef, index);

    insert->m_Parent = this;
    m_nChildren++;
    this->childrenChanged();

    Args arg;
    insert->fireEventSync<CanvasHandler>(MOUNT_EVENT, arg);
}

void CanvasHandler::insertAfter(CanvasHandler *insert, CanvasHandler *ref)
{
    if (!ref) {
        this->addChild(insert, POSITION_FRONT);
        return;
    }

    this->insertBefore(insert, ref->m_Next);
}

void CanvasHandler::addChild(CanvasHandler *insert,
                             CanvasHandler::Position position)
{
    if (!insert || insert == this) {
        return;
    }
    /* Already belong to a parent? move it */
    insert->removeFromParent(true);

    switch (position) {
        case POSITION_FRONT:
            if (!m_Children) {
                m_Children = insert;
            }
            insert->m_Next = NULL;
            insert->m_Prev = m_Last;

            if (m_Last) {
                m_Last->m_Next = insert;
            }

            m_Last = insert;
            break;
        case POSITION_BACK:
            if (!m_Last) {
                m_Last = insert;
            }
            if (m_Children) {
                m_Children->m_Prev = insert;
            }
            insert->m_Next = m_Children;
            insert->m_Prev = NULL;
            m_Children     = insert;
            break;
    }

    /* The first child of Yoga too, when it's the first canvas */
    YGNodeInsertChild(m_YogaRef, insert->m_YogaRef, position == POSITION_BACK ? 0 : m_nChildren);

    insert->m_Parent = this;
    m_nChildren++;
    this->childrenChanged();

    Args arg;
    insert->fireEventSync<CanvasHandler>(MOUNT_EVENT, arg);

}

void CanvasHandler::removeFromParent(bool willBeAdopted)
{
    if (!m_Parent) {
        return;
    }

    InputHandler *inputHandler = m_NidiumContext->getInputHandler();
    if (!willBeAdopted && inputHandler->getCurrentClickedHandler() == this) {
        inputHandler->setCurrentClickedHandler(nullptr);
    }

    if (m_Parent->m_Children == this) {
        m_Parent->m_Children = m_Next;
    }

    if (m_Parent->m_Last == this) {
        m_Parent->m_Last = m_Prev;
    }

    if (m_Prev) {
        m_Prev->m_Next = m_Next;
    }
    if (m_Next) {
        m_Next->m_Prev = m_Prev;
    }

    m_Parent->m_nChildren--;
    m_Parent->childrenChanged();
    m_IsRow = false;

    YGNodeRemoveChild(m_Parent->m_YogaRef, m_YogaRef);

    m_Parent = NULL;
    m_Next   = NULL;
    m_Prev   = NULL;

    /*
    Args arg;
    this->fireEventSync<CanvasHandler>(UNMOUNT_EVENT, arg);
    */
}

/*
    dispatch all unprocessed mouse event to |this| canvas.
    This is called for every drawn canvas at every frame
*/
void CanvasHandler::dispatchMouseEvents(LayerizeContext &layerContext)
{
    if (!p_EventReceiver) {
        return;
    }

    std::vector<InputEvent> *eventList = m_NidiumContext->getInputHandler()->getEvents();

    if (eventList->size() == 0) {
        return;
    }

    Rect actualRect;
    actualRect.m_fLeft   = p_Left.getCachedValue();
    actualRect.m_fTop    = p_Top.getCachedValue();
    actualRect.m_fRight  = p_Width.getCachedValue() + actualRect.m_fLeft;
    actualRect.m_fBottom = p_Height.getCachedValue() + actualRect.m_fTop;

    bool transformed = m_Transformed || !layerContext.m_ClipMatrix.isIdentity();

    if (layerContext.m_Clip && !transformed) {

        if (!actualRect.intersect(layerContext.m_Clip->m_fLeft,
                                  layerContext.m_Clip->m_fTop,
                                  layerContext.m_Clip->m_fRight,
                                  layerContext.m_Clip->m_fBottom)) {

            return;
        }
    }

    /* Transformed : the point is brought back in the space of the canvas, and of its clip */
    SkMatrix toLocal, toClip;
    bool invertible = !transformed
                      || (m_Matrix.invert(&toLocal) && layerContext.m_ClipMatrix.invert(&toClip));

    auto inside = [&](const InputEvent &ev) {
        if (!transformed) {
            return actualRect.contains(ev.m_x, ev.m_y);
        }

        if (!invertible) {
            return false;
        }

        SkPoint p = SkPoint::Make(ev.m_x, ev.m_y);

        if (layerContext.m_Clip) {
            SkPoint c = toClip.mapPoint(p);

            if (!layerContext.m_Clip->contains(c.x(), c.y())) {
                return false;
            }
        }

        SkPoint l = toLocal.mapPoint(p);

        return actualRect.contains(l.x(), l.y());
    };

    /*
        |evlist| is the list of event regarding |this| canvas.
    */
    nl_pool_list_t *evlist = NULL;

    /*
        Loop through all new events.
        For the document (the first canvas of m_RootHandler), also accept
        mousemove/mouseup whose coordinates are outside the window bounds (captured drag,
        e.g. scrollbar thumb, slider, text selection).

        A canvas of the root that comes after the document is over it in the window (the
        title bar the framework draws above the application, preload.js) : it only gets
        what happens in it, and not the move and the release of a press that started in
        the document, which stay the ones of the document until the button is released.
    */
    CanvasHandler *root    = m_NidiumContext->getRootHandler();
    const bool isRootChild = (this->getParent() == root);
    const bool isDocRoot   = isRootChild && root->getFirstChild() == this;
    bool leftToDocument    = false;

    if (isRootChild && !isDocRoot) {
        CanvasHandler *pressed
            = m_NidiumContext->getInputHandler()->getCurrentClickedHandler();

        for (; pressed != NULL && pressed != this; pressed = pressed->getParent()) {
            if (pressed == root->getFirstChild()) {
                leftToDocument = true;
                break;
            }
        }
    }

    for (auto &ev : *eventList) {
        const bool followsPointer = ev.getType() == InputEvent::kMouseMove_Type
            || ev.getType() == InputEvent::kMouseClickRelease_Type;
        const bool outsideRootPointer = isDocRoot && followsPointer;

        if (leftToDocument && followsPointer) {
            continue;
        }

        /* This event is happening in a zone inside |this| canvas  */
        if (m_PointerEvents && (inside(ev) || outsideRootPointer)) {
            /*
                Increment depth (Nth canvas affected by this event)
            */
            ev.inc();

            if (!evlist) {
                evlist = nl_new_pool_list(0, 4);
            }

            /* 
               Dupplicate the event and set |this|
               as the handler of the new event 
            */
            InputEvent *dup = ev.dupWithHandler(this);

            nl_pool_push(evlist, dup);
        }
    }


    if (evlist) {
        /*
            m_NidiumContext->m_CanvasEventsCanvas is a set of all lists
        */
        nl_pool_push(&m_NidiumContext->m_CanvasEventsCanvas, evlist);
    }
}

CanvasHandler *CanvasHandler::canvasAt(float x, float y)
{
    return this->hitTest(x, y, nullptr, SkMatrix::I(), true);
}

/*
    What layerize() and dispatchMouseEvents() do for an event, without a frame : the same clips
    and transformations, from the positions and the matrices the last frame left on the canvases
    (change them together). The canvas an event is given first is the last one, in the order
    they are drawn, that it's inside : the children are asked from the last one.
*/
CanvasHandler *CanvasHandler::hitTest(float x, float y, const Rect *clip, const SkMatrix &clipMatrix, bool layer)
{
    if (m_Visibility == CANVAS_VISIBILITY_HIDDEN || p_Opacity == 0.0) {
        return nullptr;
    }

    const float left = p_Left.getCachedValue(), top = p_Top.getCachedValue();
    const float width = p_Width.getCachedValue(), height = p_Height.getCachedValue();
    bool takes = false;

    /* (the canvas the window is drawn on, |layer|, gets no event) */
    if (!layer && p_EventReceiver && m_PointerEvents) {
        Rect seen;

        seen.m_fLeft   = left;
        seen.m_fTop    = top;
        seen.m_fRight  = left + width;
        seen.m_fBottom = top + height;

        if (!m_Transformed && clipMatrix.isIdentity()) {
            takes = (!clip || seen.intersect(clip->m_fLeft, clip->m_fTop, clip->m_fRight, clip->m_fBottom))
                    && seen.contains(x, y);
        } else {
            /* Transformed : the point is brought back in the space of the canvas, and of its clip */
            SkMatrix toLocal, toClip;

            if (m_Matrix.invert(&toLocal) && clipMatrix.invert(&toClip)) {
                SkPoint p = SkPoint::Make(x, y);
                SkPoint c = toClip.mapPoint(p);
                SkPoint l = toLocal.mapPoint(p);

                takes = (!clip || clip->contains(c.x(), c.y())) && seen.contains(l.x(), l.y());
            }
        }
    }

    /* The clip of the children : the box of this canvas, in the clip it's in */
    Rect inner;
    const Rect *childClip = clip;
    SkMatrix childClipMatrix = clipMatrix;

    if (!m_Overflow) {
        SkMatrix toClip;
        bool sameSpace = clip == nullptr || clipMatrix == m_Matrix;
        bool clipThis  = true;
        SkRect box     = SkRect::MakeLTRB(left, top, left + width, top + height);

        if (!sameSpace) {
            if (clipMatrix.invert(&toClip)) {
                toClip.preConcat(m_Matrix);
                clipThis = toClip.rectStaysRect();
                box      = toClip.mapRect(box);
            } else {
                clipThis = false;
            }
        }

        if (!clipThis) {
            /* Not clipped by this canvas */
        } else if (clip == nullptr) {
            childClipMatrix = m_Matrix;
            inner.m_fLeft   = left;
            inner.m_fTop    = top;
            inner.m_fRight  = left + width;
            inner.m_fBottom = top + height;
            childClip       = &inner;
        } else {
            inner = *clip;

            if (!inner.intersect(box.left(), box.top(), box.right(), box.bottom())) {
                /* Nothing of the children shows */
                return takes ? this : nullptr;
            }

            childClip = &inner;
        }
    }

    for (CanvasHandler *cur = m_Last; cur != nullptr; cur = cur->m_Prev) {
        CanvasHandler *found;

        if (m_Skips == kSkips_Rows && cur->m_IsRow && childClip) {
            /* A row the last frame didn't go to is still where it was : asked from there (nothing is transformed here) */
            const float dx = m_ChildrenLeft - cur->m_WalkLeft, dy = m_ChildrenTop - cur->m_WalkTop;
            Rect moved     = *childClip;

            moved.m_fLeft -= dx;
            moved.m_fRight -= dx;
            moved.m_fTop -= dy;
            moved.m_fBottom -= dy;

            found = cur->hitTest(x - dx, y - dy, &moved, childClipMatrix, false);
        } else {
            found = cur->hitTest(x, y, childClip, childClipMatrix, false);
        }

        if (found) {
            return found;
        }
    }

    return takes ? this : nullptr;
}

void CanvasHandler::layerize(LayerizeContext &layerContext,
    std::vector<ComposeContext> &compList, bool draw, uint64_t frame)
{
    CanvasHandler *cur;
    Rect nclip;
    /* Dragging the window from here : said by this canvas, or by the closest parent that says */
    bool drag = m_WindowDrag == kWindowDrag_Inherit ? layerContext.m_Drag : m_WindowDrag == kWindowDrag_Yes;

    /*
        The outermost canvas that has a matrix : what it and its children give to the list is told to the
        frame once they did, whatever way this function is left (see ComposeGroup)
    */
    struct Group
    {
        CanvasHandler *root                    = nullptr;
        std::vector<ComposeGroup> *groups      = nullptr;
        const std::vector<ComposeContext> *all = nullptr;
        size_t first                           = 0;

        ~Group()
        {
            if (groups && all->size() > first) {
                groups->push_back({ root, static_cast<uint32_t>(first), static_cast<uint32_t>(all->size()),
                                    root->m_Matrix, static_cast<float>(root->p_Left.getCachedValue()),
                                    static_cast<float>(root->p_Top.getCachedValue()) });
            }
        }
    } group;
    /* See LayerizeContext::m_Whole */
    bool whole = layerContext.m_Whole;

    /* The parent asks for it, whether this canvas shows or not */
    m_LaidOut = LaidOutNode(m_YogaRef);

    if (m_Visibility == CANVAS_VISIBILITY_HIDDEN || p_Opacity == 0.0) {
        return;
    }

    // double pzoom = this->zoom * azoom;
    double popacity = p_Opacity * layerContext.m_aOpacity;

    if (isnan(m_LaidOut.width) || isnan(m_LaidOut.height) || isnan(m_LaidOut.left) || isnan(m_LaidOut.top)) {
        nlog("Could get dimensions");
        /* Couldn't read one of the value */
        return;
    }

    /* As getDimensions() */
    const float nwidth  = ceilf(m_LaidOut.width);
    const float nheight = ceilf(m_LaidOut.height);
    const float tmpLeft = floorf(m_LaidOut.left);
    const float tmpTop  = floorf(m_LaidOut.top);

    /*
        Check if we need to resize the element.
        p_Width|Height alternative values hold the last computed Yoga value.

        This will trigger an onResize event on the element
    */
    if (nwidth != p_Width.getCachedValue()
        || nheight != p_Height.getCachedValue()) {

        p_Width.setCachedValue(nwidth);
        p_Height.setCachedValue(nheight);


        deviceSetSize(nwidth, nheight);
        m_NeedPaint = true;
    }

    int maxChildrenWidth  = p_Width.getCachedValue(),
        maxChildrenHeight = p_Height.getCachedValue();
    /* A translation applied to the position of this canvas, which its children follow */
    float shiftLeft = 0, shiftTop = 0;
    /* What follows the children of a box of CSS, in what it scrolls : its padding and its border */
    int edgeRight = 0, edgeBottom = 0;

    if (m_ContentHasEdges) {
        edgeRight  = lroundf(YGNodeLayoutGetPadding(m_YogaRef, YGEdgeRight) + YGNodeLayoutGetBorder(m_YogaRef, YGEdgeRight));
        edgeBottom = lroundf(YGNodeLayoutGetPadding(m_YogaRef, YGEdgeBottom) + YGNodeLayoutGetBorder(m_YogaRef, YGEdgeBottom));
    }


    /*
        This is the base surface on top of the window frame buffer
    */
    if (layerContext.m_Layer == NULL && m_Context) {
        layerContext.m_Layer = this;
    } else {
        bool willDraw = true;
        double cleft = 0.0, ctop = 0.0;

        if (m_CoordPosition != COORD_ABSOLUTE) {
            cleft = layerContext.m_pLeft;
            ctop  = layerContext.m_pTop;
        } else {
            /*
                Relative to the window : to the area of the application in
                it, moved as its parents are
            */
            cleft = layerContext.m_tLeft;
            ctop  = m_NidiumContext->getContentTop() + layerContext.m_tTop;
        }
        /*
            Set the absolute position
        */
        p_Left.setCachedValue(cleft + tmpLeft);
        p_Top.setCachedValue(ctop + tmpTop);
        m_WalkLeft = layerContext.m_pLeft;
        m_WalkTop  = layerContext.m_pTop;

        /* The transformation of the parents, then the one of this canvas around its origin */
        if (m_Transformed || layerContext.m_Transformed) {
            m_Matrix      = layerContext.m_Matrix;
            m_Transformed = layerContext.m_Transformed;
        }

        if (!m_Transform.isIdentity()) {
            const Transform &t = m_Transform;
            if (!m_Transformed && t.scaleX == 1.0f && t.scaleY == 1.0f && t.rotate == 0.0f) {
                /*
                    Pure 2D translation fast path: shift cached coords directly so
                    thousands of moving elements skip SkMatrix concat & per-item save/clip.
                */
                shiftLeft = t.translateX;
                shiftTop  = t.translateY;
                p_Left.setCachedValue(p_Left.getCachedValue() + shiftLeft);
                p_Top.setCachedValue(p_Top.getCachedValue() + shiftTop);
            } else {
                float ox = p_Left.getCachedValue() + nwidth * t.originX;
                float oy = p_Top.getCachedValue() + nheight * t.originY;
                SkMatrix local = SkMatrix::Translate(ox + t.translateX, oy + t.translateY);

                local.preRotate(t.rotate);
                local.preScale(t.scaleX, t.scaleY);
                local.preTranslate(-ox, -oy);

                if (!m_Transformed && draw && layerContext.m_Groups) {
                    /* No parent has a matrix */
                    group.root   = this;
                    group.groups = layerContext.m_Groups;
                    group.all    = &compList;
                    group.first  = compList.size();
                }

                m_Matrix.preConcat(local);
                m_Transformed = true;

                if (group.root == this && layerContext.m_Clip && m_NidiumContext->movesWhole(this)) {
                    /*
                        Turned, nothing in it clips (see below) : its clip is the one of what is around it, which
                        the texture is drawn in. Scaled only, the clips of its canvases are in that clip too, and
                        what they leave out is to leave out.
                    */
                    SkMatrix toClip;

                    whole = layerContext.m_ClipMatrix.invert(&toClip) && !toClip.preConcat(m_Matrix).rectStaysRect();
                }
            }
        }

        /*
            draw current context on top of the root layer
        */
        const float reach = this->drawReach();

        willDraw = (!layerContext.m_Clip || m_CoordPosition == COORD_ABSOLUTE
                    || (layerContext.m_Clip->checkIntersect(
                      p_Left.getCachedValue() - reach, p_Top.getCachedValue() - reach,
                      p_Left.getCachedValue() + reach + m_LaidOut.width,
                      p_Top.getCachedValue() + reach + m_LaidOut.height)));

        if (whole) {
            willDraw = true;
        } else if (layerContext.m_Clip && (m_Transformed || !layerContext.m_ClipMatrix.isIdentity())) {
            /* Where it is on the window, and where the clip is */
            SkRect area = m_Matrix.mapRect(SkRect::MakeLTRB(
                p_Left.getCachedValue() - reach, p_Top.getCachedValue() - reach,
                p_Left.getCachedValue() + reach + nwidth,
                p_Top.getCachedValue() + reach + nheight));
            SkRect clip = layerContext.m_ClipMatrix.mapRect(SkRect::MakeLTRB(
                layerContext.m_Clip->m_fLeft, layerContext.m_Clip->m_fTop,
                layerContext.m_Clip->m_fRight, layerContext.m_Clip->m_fBottom));

            willDraw = m_CoordPosition == COORD_ABSOLUTE || SkRect::Intersects(area, clip);
        }

        if (willDraw && !m_Loaded) {
            m_Loaded = true;
            this->checkLoaded();
        }

        if (draw && willDraw) {

            ComposeContext compctx = {
                .handler  = this,
                .left     = p_Left.getCachedValue() - p_Coating,
                .top      = p_Top.getCachedValue() - p_Coating,
                .opacity  = popacity,
                .zoom     = m_Zoom,
                .needClip = (m_CoordPosition != COORD_ABSOLUTE && layerContext.m_Clip),
                .clip     = layerContext.m_Clip ? *layerContext.m_Clip : Rect(),
                .transformed = m_Transformed || (layerContext.m_Clip
                                                 && !layerContext.m_ClipMatrix.isIdentity()),
                .matrices = 0
            };

            if (compctx.transformed) {
                compctx.matrices = static_cast<uint32_t>(layerContext.m_Matrices->size());
                layerContext.m_Matrices->push_back({ m_Matrix, layerContext.m_ClipMatrix });
            }

            if (m_Context) {
                m_Context->markFrame(frame);
            }

            /*
                A canvas has no context (and no surface) until something is
                drawn on it : it still gets the mouse events, and the paint
                event during which its context can be created.
            */
            if (m_NidiumContext->tracksDragRegions()) {
                Rect seen;

                seen.m_fLeft   = p_Left.getCachedValue();
                seen.m_fTop    = p_Top.getCachedValue();
                seen.m_fRight  = p_Width.getCachedValue() + seen.m_fLeft;
                seen.m_fBottom = p_Height.getCachedValue() + seen.m_fTop;

                /* What shows of it, as for the events of the mouse */
                if (!layerContext.m_Clip
                    || seen.intersect(layerContext.m_Clip->m_fLeft, layerContext.m_Clip->m_fTop,
                                      layerContext.m_Clip->m_fRight, layerContext.m_Clip->m_fBottom)) {
                    m_NidiumContext->addDragRegion(seen, drag);
                }
            }

            this->dispatchMouseEvents(layerContext);

            /* XXX: This could mutate the current state
               of the canvas since it enter the JS */

            if (m_NeedPaint) {
                m_NeedPaint = false;
                /* A box is painted by nidium : no JS */
                if (!this->composesBox()) {
                    this->paint();
                }
            }

            /*
                The JS callback could have removed
                the canvas from its parent
            */
            if (!m_Parent) {
                return;
            }

            /* Nothing to compose without a context, but a box, or what is drawn behind the canvas */
            if (m_Context) {
                m_Context->markFrame(frame);

                compList.push_back(std::move(compctx));
            } else if (this->boxDraws() || this->getBackgroundEffect()) {
                compList.push_back(std::move(compctx));
            }
        }
    }

    if (layerContext.m_Layer != this) {
        /* The root keeps no transformation */
    } else {
        m_Matrix      = layerContext.m_Matrix;
        m_Transformed = layerContext.m_Transformed;
    }

    const int scrolledLeft = -m_Content.scrollLeft, scrolledTop = -m_Content.scrollTop;

    m_ChildrenLeft = tmpLeft + layerContext.m_pLeft + scrolledLeft + shiftLeft;
    m_ChildrenTop  = tmpTop + layerContext.m_pTop + scrolledTop + shiftTop;
    m_Skips        = kSkips_Nothing;

    if (!m_Overflow) {
        /*
            The clip of the children is the box of this canvas, in its
            transformation. A clip that is already in another one : the box
            is brought in its space when the shape stays a rectangle (scale,
            translation), else it doesn't clip.
        */
        SkMatrix toClip;
        bool sameSpace = layerContext.m_Clip == NULL
                         || layerContext.m_ClipMatrix == m_Matrix;
        bool clipThis  = true;
        SkRect box     = SkRect::MakeLTRB(p_Left.getCachedValue(), p_Top.getCachedValue(),
                                          p_Left.getCachedValue() + p_Width.getCachedValue(),
                                          p_Top.getCachedValue() + p_Height.getCachedValue());

        if (!sameSpace) {
            if (layerContext.m_ClipMatrix.invert(&toClip)) {
                toClip.preConcat(m_Matrix);
                clipThis = toClip.rectStaysRect();
                box      = toClip.mapRect(box);
            } else {
                clipThis = false;
            }
        }

        if (!clipThis) {
            /* Not clipped by this canvas */
        } else if (layerContext.m_Clip == NULL) {
            layerContext.m_ClipMatrix      = m_Matrix;
            layerContext.m_Clip            = &nclip;
            layerContext.m_Clip->m_fLeft   = p_Left.getCachedValue();
            layerContext.m_Clip->m_fTop    = p_Top.getCachedValue();
            layerContext.m_Clip->m_fRight  = m_LaidOut.width + p_Left.getCachedValue();
            layerContext.m_Clip->m_fBottom = m_LaidOut.height + p_Top.getCachedValue();
            /*
                if clip is not null, reduce it to intersect the current rect.
                /!\ clip->intersect changes "clip"
            */

        } else if (!layerContext.m_Clip->intersect(box.left(), box.top(), box.right(),
                                                   box.bottom())) {

            /* don't need to draw children (out of bounds) */
            m_Skips = m_Transformed ? kSkips_Nothing : kSkips_All;
            return;
        }
    }

    if (m_nChildren) {
        Rect tmpClip;

        /* Save the clip */
        if (layerContext.m_Clip != NULL) {
            memcpy(&tmpClip, layerContext.m_Clip, sizeof(Rect));
        }

        /* The rows (RowList) : all in the space of the window, and of the clip */
        const bool inPlace = layerContext.m_Clip && layerContext.m_Layer != this && !m_Transformed
                             && layerContext.m_ClipMatrix.isIdentity();
        const bool looks   = inPlace && m_nChildren >= kManyRows
                           && (m_Rows == kRows_Quiet || (m_Rows == kRows_Changed && ++m_RowsWalks >= kLooksEvery));
        float rowsTo       = 0;

        bool inRows        = m_Rows == kRows_Found && inPlace;

        if (inRows) {
            m_Skips = kSkips_Rows;

            const float base = m_ChildrenTop, reach = m_RowList->reach + 2;

            cur    = this->firstRowFrom(layerContext.m_Clip->m_fTop - base - reach);
            rowsTo = layerContext.m_Clip->m_fBottom - base + reach;

            maxChildrenWidth  = nidium_max(maxChildrenWidth, m_RowList->width + edgeRight);
            maxChildrenHeight = nidium_max(maxChildrenHeight, m_RowList->height + edgeBottom);
        } else {
            cur = m_Children;

            /* What changes from here (the JS of a "paint") is for the next frame */
            if (m_Rows != kRows_None) {
                m_Rows = kRows_Quiet;
            }
        }

        /* Occlusion culling */
        for (; cur != NULL; cur = cur->m_Next) {
            if (inRows) {
                if (m_Rows != kRows_Found) {
                    /* Not what they were anymore : the JS of a "paint" changed something */
                    inRows = false;
                } else if (cur == m_RowList->end || cur->m_LaidOut.top > rowsTo) {
                    inRows = false;
                    cur    = m_RowList->end;

                    if (!cur) {
                        break;
                    }
                }
            }

            int offsetLeft = 0, offsetTop = 0;

            if (CanvasHandler *next = cur->m_Next) {
                /*
                    Thousands of canvases are read at each frame, each one is where its memory was given :
                    the next one is asked for while this one is looked at
                */
                for (const void *read : { static_cast<const void *>(&next->p_Top), static_cast<const void *>(&next->m_LaidOut),
                                          static_cast<const void *>(&next->m_Content), static_cast<const void *>(&next->m_YogaRef),
                                          static_cast<const void *>(&next->m_FrameBox) }) {
                    __builtin_prefetch(read);
                }
            }

            if (cur->m_CoordPosition != COORD_FIXED) {
                offsetLeft = scrolledLeft;
                offsetTop  = scrolledTop;
            }

            struct LayerizeContext ctx
                = {.m_Layer      = layerContext.m_Layer,
                   .m_pLeft      = tmpLeft + layerContext.m_pLeft + offsetLeft + shiftLeft,
                   .m_pTop       = tmpTop  + layerContext.m_pTop  + offsetTop + shiftTop,
                   .m_aOpacity   = popacity,
                   .m_aZoom      = m_Zoom,
                   .m_Clip       = layerContext.m_Clip,
                   .m_Matrix     = m_Matrix,
                   .m_ClipMatrix = layerContext.m_ClipMatrix,
                   .m_Transformed = m_Transformed,
                   .m_tLeft      = layerContext.m_tLeft + shiftLeft,
                   .m_tTop       = layerContext.m_tTop + shiftTop,
                   .m_Drag       = drag,
                   .m_Matrices   = layerContext.m_Matrices,
                   .m_Groups     = layerContext.m_Groups,
                   .m_Whole      = whole};

            cur->layerize(ctx, compList, draw, frame);

            /*
                Incrementaly check the bottom/right most children
                in order to compute the contentHeight/Width
            */
            if (cur->m_CoordPosition != COORD_ABSOLUTE
                && cur->m_CoordPosition != COORD_FIXED
                && cur->m_Visibility == CANVAS_VISIBILITY_VISIBLE) {

                int actualChildrenHeightPlusTop
                    = cur->m_LaidOut.top + (cur->m_Overflow
                                                    ? cur->m_Content._height
                                                    : cur->m_LaidOut.height);
                int actualChildrenWidthPlusLeft
                    = cur->m_LaidOut.left + (cur->m_Overflow
                                                     ? cur->m_Content._width
                                                     : cur->m_LaidOut.width);

                if (actualChildrenHeightPlusTop + edgeBottom > maxChildrenHeight) {
                    maxChildrenHeight = actualChildrenHeightPlusTop + edgeBottom;
                }
                if (actualChildrenWidthPlusLeft + edgeRight > maxChildrenWidth) {
                    maxChildrenWidth = actualChildrenWidthPlusLeft + edgeRight;
                }
            }
            /* restore the old clip (layerize could have altered it) */
            if (layerContext.m_Clip != NULL) {
                memcpy(layerContext.m_Clip, &tmpClip, sizeof(Rect));
            }
        }

        if (looks && m_Rows == kRows_Quiet) {
            this->findRows();
        }
    }
    if (m_Content._height != maxChildrenHeight) {
        m_Content._height = maxChildrenHeight;

        this->propertyChanged(kContentHeight_Changed);
    }
    if (m_Content._width != maxChildrenWidth) {
        m_Content._width = maxChildrenWidth;

        this->propertyChanged(kContentWidth_Changed);
    }

    if (layerContext.m_Layer == this) {
        m_MousePosition.consumed = true;
        m_MousePosition.xrel     = 0;
        m_MousePosition.yrel     = 0;
    }
}

float CanvasHandler::drawReach() const
{
    const BackgroundEffect *effect = this->getBackgroundEffect();
    /* How far around it something of it is drawn : its effect, the border and the shadow of a box */
    float reach = effect ? nidium_max(static_cast<float>(p_Coating),
                                      static_cast<float>(effect->spread()))
                         : p_Coating;

    if (m_HasBox && !m_Context) {
        reach = nidium_max(reach, p_Coating + this->boxReach());
    }

    return reach;
}

/*
    Up to the first parent that clips : nothing of it is seen out of that one. A parent
    that is already told told its own ones, and one that isn't shown says so itself
    once it is.
*/
void CanvasHandler::inkChanged()
{
    const CanvasHandler *child = this;

    for (CanvasHandler *cur = m_Parent; cur != nullptr; child = cur, cur = cur->m_Parent) {
        if (cur->m_Rows == kRows_Changed) {
            return;
        }
        /* What isn't one of the rows (a scroll bar) can move, they are still what they were */
        if (cur->m_Rows != kRows_Found || child->m_IsRow) {
            cur->m_Rows = kRows_Changed;
        }
        if (!cur->m_Overflow) {
            return;
        }
    }
}

void CanvasHandler::childrenChanged()
{
    if (m_Rows == kRows_Changed) {
        return;
    }

    m_Rows = kRows_Changed;

    if (m_Overflow) {
        this->inkChanged();
    }
}

bool CanvasHandler::inkOf(float *top, float *bottom) const
{
    const Transform &t = m_Transform;

    if (m_CoordPosition == COORD_ABSOLUTE || m_Zoom != 1 || t.scaleX != 1 || t.scaleY != 1 || t.rotate != 0
        || isnan(m_LaidOut.top) || isnan(m_LaidOut.height)) {
        return false;
    }

    *top    = 0;
    *bottom = m_LaidOut.height;

    if (m_Visibility == CANVAS_VISIBILITY_HIDDEN || p_Opacity == 0.0) {
        return true;
    }

    const float reach = this->drawReach();

    *top -= reach;
    *bottom += reach;

    for (const CanvasHandler *cur = m_Overflow ? m_Children : nullptr; cur != nullptr; cur = cur->m_Next) {
        float from, to;

        if (!cur->inkOf(&from, &to)) {
            return false;
        }

        const float at = cur->m_LaidOut.top - (cur->m_CoordPosition == COORD_FIXED ? 0 : m_Content.scrollTop);

        *top    = nidium_min(*top, at + from);
        *bottom = nidium_max(*bottom, at + to);
    }

    *top += t.translateY;
    *bottom += t.translateY;

    return true;
}

/* After a walk that went to all the children */
void CanvasHandler::findRows()
{
    RowList rows;
    float top = -INFINITY, bottom = -INFINITY;
    int count          = 0;
    CanvasHandler *cur = m_Children;

    m_Rows      = kRows_None;
    m_RowsWalks = 0;

    for (; cur != nullptr; cur = cur->m_Next, count++) {
        const LaidOut &at = cur->m_LaidOut;
        float from, to;

        if ((cur->m_CoordPosition != COORD_DEFAULT && cur->m_CoordPosition != COORD_RELATIVE) || !(at.top >= top)
            || !(at.top + at.height >= bottom) || !cur->inkOf(&from, &to)) {
            break;
        }

        top          = at.top;
        bottom       = at.top + at.height;
        rows.reach   = nidium_max(rows.reach, nidium_max(-from, to - at.height));
        cur->m_IsRow = true;

        /* As layerize() */
        if (cur->m_Visibility == CANVAS_VISIBILITY_VISIBLE) {
            const int right = at.left + (cur->m_Overflow ? cur->m_Content._width : at.width);
            const int under = at.top + (cur->m_Overflow ? cur->m_Content._height : at.height);

            rows.width  = nidium_max(rows.width, right);
            rows.height = nidium_max(rows.height, under);
        }
    }

    rows.from = m_Children;
    rows.end  = cur;

    const bool found = count >= kManyRows;

    /* The others : the ones of the time before, or all of them */
    for (cur = found ? rows.end : m_Children; cur != nullptr && (m_RowList || cur != rows.end); cur = cur->m_Next) {
        cur->m_IsRow = false;
    }

    if (found) {
        m_RowList = std::make_unique<RowList>(rows);
        m_Rows    = kRows_Found;
    } else {
        m_RowList.reset();
    }
}

/* The first row that ends under |top| (the last one when none does), looked for from the one of the last frame */
CanvasHandler *CanvasHandler::firstRowFrom(float top)
{
    auto endsAt        = [](const CanvasHandler *row) { return row->m_LaidOut.top + row->m_LaidOut.height; };
    CanvasHandler *row = m_RowList->from;

    while (row->m_Prev && endsAt(row->m_Prev) >= top) {
        row = row->m_Prev;
    }

    while (row->m_Next && row->m_Next != m_RowList->end && endsAt(row) < top) {
        row = row->m_Next;
    }

    m_RowList->from = row;

    return row;
}

SkPoint CanvasHandler::movedSince() const
{
    SkPoint moved = SkPoint::Make(0, 0);

    /* (one placed in the window doesn't follow its parents) */
    for (const CanvasHandler *cur = this; cur->m_Parent && m_CoordPosition != COORD_ABSOLUTE; cur = cur->m_Parent) {
        const CanvasHandler *parent = cur->m_Parent;

        if (parent->m_Skips == kSkips_All || (parent->m_Skips == kSkips_Rows && cur->m_IsRow)) {
            moved.offset(parent->m_ChildrenLeft - cur->m_WalkLeft, parent->m_ChildrenTop - cur->m_WalkTop);

            /* It isn't scrolled with the others */
            if (cur->m_CoordPosition == COORD_FIXED) {
                moved.offset(static_cast<int>(parent->m_Content.scrollLeft), static_cast<int>(parent->m_Content.scrollTop));
            }
        }
    }

    return moved;
}

// {{{ Getters
int CanvasHandler::getContentWidth()
{
    return m_Content._width;
}

int CanvasHandler::getContentHeight()
{
    return m_Content._height;
}

/* TODO: optimize tail recursion? */
bool CanvasHandler::hasAFixedAncestor() const
{
    if (m_CoordPosition == COORD_FIXED) {
        return true;
    }
    return (m_Parent ? m_Parent->hasAFixedAncestor() : false);
}

/* Compute whether or the canvas is going to be drawn */
bool CanvasHandler::isDisplayed() const
{
    if (m_Visibility == CANVAS_VISIBILITY_HIDDEN) {
        return false;
    }

    return (m_Parent ? m_Parent->isDisplayed() : true);
}

/* From what was asked (NaN where nothing was) : where the last frame placed it is getPlacedRect() */
void CanvasHandler::askedPosition(float *left, float *top)
{
    if (m_CoordPosition == COORD_ABSOLUTE) {
        *top  = this->getPropTop() + m_NidiumContext->getContentTop();
        *left = this->getPropLeft();
        return;
    }

    double ctop = this->getTopScrolled(), cleft = this->getLeftScrolled();

    CanvasHandler *cparent = m_Parent;

    while (cparent != NULL) {

        ctop += cparent->getTopScrolled();
        cleft += cparent->getLeftScrolled();

        if (cparent->m_CoordPosition == COORD_ABSOLUTE) {
            break;
        }

        cparent = cparent->getParent();
    }

    *top  = ctop;
    *left = cleft;
}

void CanvasHandler::setWindowDrag(WindowDrag drag)
{
    if (m_WindowDrag == drag) {
        return;
    }

    m_WindowDrag = drag;

    /* The regions are worked out by the frames, from now on */
    m_NidiumContext->trackDragRegions();
    m_NidiumContext->requestFrame();
}

bool CanvasHandler::isOutOfBound()
{
    if (!m_Parent) {
        return false;
    }

    CanvasHandler *cur;

    for (cur = m_Parent; cur != NULL; cur = cur->m_Parent) {
        if (!cur->m_Overflow) {
            float left, top, clipLeft, clipTop;

            /* Not kept : the mouse is looked for where the last frame placed the canvases */
            this->askedPosition(&left, &top);
            cur->askedPosition(&clipLeft, &clipTop);

            return left + getPropWidth() <= clipLeft || top + getPropHeight() <= clipTop
                   || left >= clipLeft + cur->getPropWidth() || top >= clipTop + cur->getPropHeight();
        }
    }

    return false;
}

/*
    Where the last frame put it in the window, and its size : what was asked
    for a size can be a percentage, or nothing
*/
Rect CanvasHandler::getPlacedRect()
{
    const float left  = this->getComputedAbsoluteLeft(), top = this->getComputedAbsoluteTop(),
                width = p_Width.getCachedValue(), height = p_Height.getCachedValue();

    Rect rect;

    /* The canvas of the window has no place, only a size */
    rect.m_fLeft   = isnan(left) ? 0 : left;
    rect.m_fTop    = isnan(top) ? 0 : top;
    rect.m_fRight  = rect.m_fLeft + (isnan(width) ? 0 : width);
    rect.m_fBottom = rect.m_fTop + (isnan(height) ? 0 : height);

    return rect;
}

/* The part of |rect| that is in |clip| : empty, and inside of it, when there is none */
static Rect ClipRect(const Rect &rect, const Rect &clip)
{
    Rect ret;

    ret.m_fLeft   = nidium_clamp(rect.m_fLeft, clip.m_fLeft, clip.m_fRight);
    ret.m_fTop    = nidium_clamp(rect.m_fTop, clip.m_fTop, clip.m_fBottom);
    ret.m_fRight  = nidium_clamp(rect.m_fRight, ret.m_fLeft, clip.m_fRight);
    ret.m_fBottom = nidium_clamp(rect.m_fBottom, ret.m_fTop, clip.m_fBottom);

    return ret;
}

/* What its parents let it show : the window, and the ones that clip */
Rect CanvasHandler::getViewport()
{
    for (CanvasHandler *cur = m_Parent; cur != NULL; cur = cur->m_Parent) {
        if (!cur->m_Parent) {
            return cur->getPlacedRect();
        }

        if (!cur->m_Overflow) {
            return ClipRect(cur->getPlacedRect(), cur->getViewport());
        }
    }

    return this->getPlacedRect();
}

Rect CanvasHandler::getVisibleRect()
{
    CanvasHandler *top = this;

    while (top->m_Parent) {
        top = top->m_Parent;
    }

    if (top != m_NidiumContext->getRootHandler() || (m_Parent && isnan(p_Left.getCachedValue()))) {
        /* Not in the window, or no frame placed it yet : nothing, at the origin of the application */
        const double origin = m_NidiumContext->getContentTop();

        return { .m_fLeft = 0, .m_fTop = origin, .m_fBottom = origin, .m_fRight = 0 };
    }

    return ClipRect(this->getPlacedRect(), this->getViewport());
}

bool CanvasHandler::isHidden() const
{
    return (m_Visibility == CANVAS_VISIBILITY_HIDDEN);
}

void CanvasHandler::getChildren(CanvasHandler **out) const
{
    CanvasHandler *cur;
    int i = 0;
    for (cur = m_Children; cur != NULL; cur = cur->m_Next) {
        out[i++] = cur;
    }
}

int CanvasHandler::getCursor()
{
    if (m_Cursor != UIInterface::ARROW) {
        return m_Cursor;
    }

    /* Inherit from parent when default */
    return m_Parent ? m_Parent->getCursor() : UIInterface::ARROW;
}

void CanvasHandler::scroll(double relX, double relY)
{
    if (m_ScrollableY && relY != 0) {
        /* The user takes over what animates it */
        Animation::Release(this, AnimatedProperty::kScrollTop);

        double max = nidium_max(0, this->getContentHeight() - this->getComputedHeight());
        double pos = SnapScroll(m_Content.scrollTop + relY, &m_ScrollRestY);

        if (!m_AllowNegativeScroll) {
            pos = BoundScroll(pos, max, &m_ScrollRestY);
        }

        this->setScrollTop(pos);
    }

    if (m_ScrollableX && relX != 0) {
        Animation::Release(this, AnimatedProperty::kScrollLeft);

        double max = nidium_max(0, this->getContentWidth() - this->getComputedWidth());
        double pos = SnapScroll(m_Content.scrollLeft + relX, &m_ScrollRestX);

        if (!m_AllowNegativeScroll) {
            pos = BoundScroll(pos, max, &m_ScrollRestX);
        }

        this->setScrollLeft(pos);
    }
}

bool CanvasHandler::canScrollBy(double relX, double relY)
{
    /* A scroll that says nothing yet (the start of a gesture): what can scroll at all */
    if (relX == 0 && relY == 0) {
        return this->isScrollable();
    }

    if (fabs(relY) >= fabs(relX)) {
        double max = this->getContentHeight() - this->getComputedHeight();

        return m_ScrollableY && (relY < 0 ? m_Content.scrollTop > 0 : m_Content.scrollTop < max);
    }

    double max = this->getContentWidth() - this->getComputedWidth();

    return m_ScrollableX && (relX < 0 ? m_Content.scrollLeft > 0 : m_Content.scrollLeft < max);
}

void CanvasHandler::scrollFromEvent(InputEvent *ev)
{
    Args arg;
    EventState evState;

    arg[0].set(ev->getType());
    arg[1].set(ev->m_x);
    arg[2].set(ev->m_y);
    arg[3].setDouble(ev->m_ScrollX);  // scrollX
    arg[4].setDouble(ev->m_ScrollY);  // scrollY
    arg[5].set(ev->m_data[2]);  // velocityX
    arg[6].set(ev->m_data[3]);  // velocityY
    arg[7].set(ev->m_data[4]);  // state

    this->fireEventSync<CanvasHandler>(SCROLL_EVENT, arg, &evState);

    if (!evState.defaultPrevented) {
        this->scroll(ev->m_ScrollX, ev->m_ScrollY);
    }
}
// }}}

// {{{ Setters
void CanvasHandler::setCursor(int cursor)
{
    m_Cursor = cursor;
    Nidium::Interface::__NidiumUI->setCursor(
        (UIInterface::CURSOR_TYPE) this->getCursor());
}

void CanvasHandler::setHidden(bool val)
{
    const Visibility visibility = val ? CANVAS_VISIBILITY_HIDDEN : CANVAS_VISIBILITY_VISIBLE;

    if (visibility != m_Visibility) {
        m_Visibility = visibility;
        this->inkChanged();
    }
}

void CanvasHandler::setPropOpacity(float val)
{
    val = nidium_min(1, nidium_max(0, val));

    /* It shows, or not anymore */
    if ((val == 0) != (p_Opacity == 0.0)) {
        this->inkChanged();
    }

    p_Opacity = val;
}

void CanvasHandler::setZoom(double zoom)
{
    if (zoom != m_Zoom) {
        m_Zoom = zoom;
        this->inkChanged();
    }
}
// }}}

void CanvasHandler::setScale(double x, double y)
{
    this->recursiveScale(x, y, m_ScaleX, m_ScaleY);
    m_ScaleX = x;
    m_ScaleY = y;
}

/* A context has one canvas, and a canvas one context : each one knows the other */
void CanvasHandler::setContext(CanvasContext *context)
{
    CanvasHandler *previous = context->getHandler();

    if (previous && previous != this && previous->m_Context == context) {
        /* The context of another canvas : that one doesn't have it anymore */
        previous->m_Context = nullptr;
        previous->inkChanged();
    }

    this->detachContext();

    m_Context = context;
    m_Context->setHandler(this);
    m_Context->translate(p_Coating, p_Coating);
}

void CanvasHandler::detachContext()
{
    if (m_Context && m_Context->getHandler() == this) {
        m_Context->setHandler(nullptr);
    }

    /* A box is composed when there is no context */
    if (m_Context && m_HasBox) {
        this->inkChanged();
    }

    m_Context = nullptr;
    m_Box.reset();
}

bool CanvasHandler::setBox(std::shared_ptr<const BoxStyle> style, std::shared_ptr<Paragraph> text)
{
    if ((m_Context && !m_Box) || this->hasSurfaceSize()) {
        return false;
    }

    if (!style && !text && !m_Box) {
        return true;
    }

    const float reach = style ? style->reach() : 0;

    if (!style && !text) {
        this->detachContext();
    } else {
        if (!m_Box) {
            m_Box     = std::make_unique<BoxContext>(this);
            m_Context = m_Box.get();
        }

        m_Box->set(std::move(style), std::move(text));
    }

    if (!this->getBackgroundEffect()) {
        m_Backdrop = BackgroundEffect::Backdrop();
    }

    this->setPropCoating(reach);
    this->invalidate();

    /* (the coating says the rest of its reach) */
    if (this->getBackgroundEffect()) {
        this->inkChanged();
    }

    return true;
}

void CanvasHandler::setBackgroundEffect(std::shared_ptr<BackgroundEffect> effect)
{
    m_BackgroundEffect = std::move(effect);
    this->inkChanged();

    if (!this->getBackgroundEffect()) {
        m_Backdrop = BackgroundEffect::Backdrop();
    }
}

const BackgroundEffect *CanvasHandler::getBackgroundEffect() const
{
    if (m_BackgroundEffect) {
        return m_BackgroundEffect.get();
    }

    return m_Box && m_Box->style() ? m_Box->style()->effect.get() : nullptr;
}

double CanvasHandler::getBackgroundRadius() const
{
    const BackgroundEffect *effect = this->getBackgroundEffect();
    const double width = this->getComputedWidth(), height = this->getComputedHeight();
    const BoxStyle *style = m_Box ? m_Box->style() : nullptr;
    /* The corners of its box : the one of a BoxStyle, or the one nidium paints for an element (setBox()) */
    const double own = style ? (style->radiusPercent ? style->radius / 100 * std::min(width, height) : style->radius)
                             : (m_HasBox && m_FrameBox.radius > 0 ? m_FrameBox.radius : 0);

    return effect ? effect->cornersOf(width, height, own) : 0;
}

CanvasHandler::Insets CanvasHandler::getInsets() const
{
    auto inset = [this](YGEdge edge) {
        return YGNodeLayoutGetPadding(m_YogaRef, edge) + YGNodeLayoutGetBorder(m_YogaRef, edge);
    };

    return { inset(YGEdgeTop), inset(YGEdgeRight), inset(YGEdgeBottom), inset(YGEdgeLeft) };
}

void CanvasHandler::recursiveScale(double x, double y, double oldX, double oldY)
{
    CanvasHandler *cur = this;

    if (!cur->m_Context) return;

    cur->m_Context->setScale(x, y, oldX, oldY);

    for (cur = m_Children; cur != NULL; cur = cur->m_Next) {
        cur->recursiveScale(x, y, oldX, oldY);
    }
}

int32_t CanvasHandler::countChildren() const
{
    return m_nChildren;
}

void CanvasHandler::layerPoint(double x, double y, double *lx, double *ly) const
{
    SkMatrix inverse;
    const SkPoint moved = this->movedSince();

    x -= moved.x();
    y -= moved.y();

    if (m_Transformed && m_Matrix.invert(&inverse)) {
        SkPoint p = inverse.mapPoint(SkPoint::Make(x, y));

        x = p.x();
        y = p.y();
    }

    *lx = x - p_Left.getCachedValue();
    *ly = y - p_Top.getCachedValue();
}

bool CanvasHandler::containsPoint(float x, float y)
{
    return (x >= getPropLeftAbsolute() && x <= getPropLeftAbsolute() + getComputedWidth()
            && y >= getPropTopAbsolute() && y <= getPropTopAbsolute() + getComputedHeight());
}

void CanvasHandler::unrootHierarchy()
{
}

bool CanvasHandler::checkLoaded(bool async)
{
    if (m_Loaded) {
        Args arg;

        if (async) {
            this->fireEvent<CanvasHandler>(LOADED_EVENT, arg, true);

            return true;
        }

        this->fireEventSync<CanvasHandler>(LOADED_EVENT, arg);
        return true;
    }

    return false;
}

void CanvasHandler::setBox(const Box &box)
{
    const float reach = m_HasBox ? this->boxReach() : 0;

    m_HasBox = true;
    m_FrameBox    = box;

    /* Another color is only painted : its border or its shadow goes further */
    if (this->boxReach() != reach) {
        this->inkChanged();
    }

    /* Pre-compute FNV-1a hash of the box once instead of every frame in boxArea() */
    uint64_t hash        = 0xcbf29ce484222325ULL;
    const uint8_t *bytes = reinterpret_cast<const uint8_t *>(&m_FrameBox);
    for (size_t i = 0; i < sizeof(m_FrameBox); i++) {
        hash = (hash ^ bytes[i]) * 0x100000001b3ULL;
    }
    m_BoxHash = hash | 1;
}

void CanvasHandler::clearBox()
{
    m_HasBox = false;
    this->inkChanged();
}

/* As SkiaContext : the blur of a shadow as the standard deviation of Skia */
static inline SkScalar BoxBlurToSigma(double blur)
{
    return blur > 0 ? 0.57735f * blur + 0.5f : 0;
}

/*
 * 100% Portable Skia SkSL analytical rounded-box shadow (OpenGL, Metal,
 * and Skia Graphite / Vulkan / D3D12). Computes the 2D Gaussian convolution
 * of a rounded rectangle in a single GPU pass with zero blur FBOs.
 */
static sk_sp<SkRuntimeEffect> GetBoxShadowEffect()
{
    static sk_sp<SkRuntimeEffect> s_Effect = []() -> sk_sp<SkRuntimeEffect> {
        static const char *kShadowSkSL = R"(
uniform float4 uRect;
uniform float4 uColor;
uniform float2 uParams;

float4 erf4(float4 x) {
    float4 s = sign(x);
    float4 a = abs(x);
    float4 t = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a;
    t *= t;
    return s - s / (t * t);
}

float shadowX(float x, float y, float sigma, float corner, float2 halfSize) {
    float delta = min(halfSize.y - corner - abs(y), 0.0);
    float curved = halfSize.x - corner + sqrt(max(0.0, corner * corner - delta * delta));
    float4 integral = 0.5 + 0.5 * erf4(float4(x + curved, x - curved, 0.0, 0.0) * (0.70710678 / sigma));
    return integral.x - integral.y;
}

half4 main(float2 coord) {
    float2 lower = uRect.xy;
    float2 upper = uRect.zw;
    float2 center = 0.5 * (lower + upper);
    float2 halfSize = 0.5 * (upper - lower);
    float2 p = coord - center;
    float sigma = max(uParams.y, 0.25);
    float corner = clamp(uParams.x, 0.0, min(halfSize.x, halfSize.y));

    float low = p.y - halfSize.y;
    float high = p.y + halfSize.y;
    float start = clamp(-3.0 * sigma, low, high);
    float end = clamp(3.0 * sigma, low, high);
    float step = (end - start) / 4.0;
    float y = start + step * 0.5;
    float value = 0.0;
    for (int i = 0; i < 4; i++) {
        float g = exp(-(y * y) / (2.0 * sigma * sigma)) * (0.39894228 / sigma);
        value += shadowX(p.x, p.y - y, sigma, corner, halfSize) * g * step;
        y += step;
    }
    float a = clamp(value, 0.0, 1.0) * uColor.a;
    return half4(uColor.rgb * a, a);
}
)";
        auto result = SkRuntimeEffect::MakeForShader(SkString(kShadowSkSL));
        return result.effect;
    }();
    return s_Effect;
}

static bool DrawAnalyticalShadow(SkCanvas *canvas,
                                 float left,
                                 float top,
                                 float width,
                                 float height,
                                 float radius,
                                 float sigma,
                                 uint32_t shadowColor,
                                 float alphaMul)
{
    sk_sp<SkRuntimeEffect> effect = GetBoxShadowEffect();
    if (!effect || sigma <= 0.0f) {
        return false;
    }

    struct Uniforms
    {
        float rect[4];
        float color[4];
        float params[2];
    };
    Uniforms u;
    u.rect[0]   = left;
    u.rect[1]   = top;
    u.rect[2]   = left + width;
    u.rect[3]   = top + height;
    u.color[0]  = SkColorGetR(shadowColor) * (1.0f / 255.0f);
    u.color[1]  = SkColorGetG(shadowColor) * (1.0f / 255.0f);
    u.color[2]  = SkColorGetB(shadowColor) * (1.0f / 255.0f);
    u.color[3]  = SkColorGetA(shadowColor) * (1.0f / 255.0f) * alphaMul;
    u.params[0] = radius > 0.0f ? radius : 0.0f;
    u.params[1] = sigma;

    sk_sp<SkData> data = SkData::MakeWithCopy(&u, sizeof(u));
    sk_sp<SkShader> shader = effect->makeShader(std::move(data), nullptr, 0);
    if (!shader) {
        return false;
    }

    SkPaint paint;
    paint.setShader(std::move(shader));

    float pad = ceilf(sigma * 3.0f);
    SkRect bounds = SkRect::MakeXYWH(left - pad, top - pad, width + pad * 2.0f, height + pad * 2.0f);
    canvas->drawRect(bounds, paint);
    return true;
}

void CanvasHandler::boxArea(float ratio, float *width, float *height, uint64_t *content) const
{
    float w = m_LaidOut.width, h = m_LaidOut.height, c = p_Coating;

    /* As SkiaContext::CreateRecording() */
    *width  = ceilf(nidium_max(w + c * 2, 1) * ratio);
    *height = ceilf(nidium_max(h + c * 2, 1) * ratio);

    /* Combine pre-computed box hash with current size & ratio */
    const float size[4] = { w, h, c, ratio };
    uint64_t hash       = m_BoxHash;
    uint64_t words[2];

    memcpy(words, size, sizeof(size));
    for (uint64_t word : words) {
        /* The finalizer of splitmix64 */
        hash += word + 0x9e3779b97f4a7c15ULL;
        hash = (hash ^ (hash >> 30)) * 0xbf58476d1ce4e5b9ULL;
        hash = (hash ^ (hash >> 27)) * 0x94d049bb133111ebULL;
        hash ^= hash >> 31;
    }

    /* 0 means "unknown" for the composition */
    *content = hash | 1;
}

bool CanvasHandler::boxAround(float ratio, SkRect *area) const
{
    const Box &box = m_FrameBox;
    bool stroke    = box.strokes();
    bool shadow    = box.fills() && box.shadowBlur > 0
                     && SkColorGetA(box.shadowColor) != 0;

    if (!stroke && !shadow) {
        return false;
    }

    float origin = p_Coating * ratio;
    SkRect rect
        = SkRect::MakeXYWH(origin, origin, m_LaidOut.width * ratio, m_LaidOut.height * ratio);

    *area = rect;

    if (stroke) {
        /* Around the box */
        area->outset(box.borderWidth * ratio, box.borderWidth * ratio);
    }

    if (shadow) {
        /* Three standard deviations around the box, where it's moved : what paintBox() draws */
        float pad = ceilf(BoxBlurToSigma(box.shadowBlur) * ratio * 3.0f);

        area->join(
            rect.makeOffset(box.shadowX * ratio, box.shadowY * ratio).makeOutset(pad, pad));
    }

    return true;
}

float CanvasHandler::boxReach() const
{
    SkRect around;

    if (!this->composesBox() || !this->boxAround(1, &around)) {
        return 0;
    }

    float width = this->getComputedWidth(), height = this->getComputedHeight(),
          c = p_Coating;

    return nidium_max(nidium_max(c - around.left(), c - around.top()),
                      nidium_max(around.right() - (c + width),
                                 around.bottom() - (c + height)));
}

void CanvasHandler::paintBox(SkCanvas *canvas,
                             float ratio,
                             float opacity,
                             float x,
                             float y) const
{
    const Box &box = m_FrameBox;
    bool fill      = box.fills();
    bool stroke    = box.strokes();
    bool shadow    = fill && box.shadowBlur > 0 && SkColorGetA(box.shadowColor) != 0;
    float coating  = p_Coating;
    float ox       = x + coating * ratio;
    float oy       = y + coating * ratio;
    float w        = this->getComputedWidth() * ratio;
    float h        = this->getComputedHeight() * ratio;

    if (shadow) {
        float sigma   = BoxBlurToSigma(box.shadowBlur) * ratio;
        float radius  = box.radius > 0 ? box.radius * ratio : 0.0f;
        float bgAlpha = SkColorGetA(box.background) * (1.0f / 255.0f) * opacity;

        /*
            A shader : each pixel is worked out alone, so a part of the window
            drawn again gets the pixels the whole window would. A blurred mask
            is made for what is drawn of it, and differs from a part to another.
        */
        /* The offset is in points as the blur is : it was in pixels of the display */
        float sx = box.shadowX * ratio, sy = box.shadowY * ratio;

        if (!DrawAnalyticalShadow(canvas, ox + sx, oy + sy, w, h, radius, sigma, box.shadowColor, bgAlpha)) {
            SkRect rect = SkRect::MakeXYWH(ox + sx, oy + sy, w, h);
            SkPaint paint;

            paint.setAntiAlias(true);
            paint.setColor(box.shadowColor);
            paint.setAlphaf(paint.getAlphaf() * bgAlpha);
            paint.setMaskFilter(
                SkMaskFilter::MakeBlur(kNormal_SkBlurStyle, sigma, false));

            if (radius > 0) {
                canvas->drawRoundRect(rect, radius, radius, paint);
            } else {
                canvas->drawRect(rect, paint);
            }
        }
    }

    if (fill) {
        SkRect rect = SkRect::MakeXYWH(ox, oy, w, h);
        SkPaint paint;

        paint.setAntiAlias(true);
        paint.setDither(true);
        paint.setColor(box.background);
        paint.setAlphaf(paint.getAlphaf() * opacity);

        if (box.radius > 0) {
            float r = box.radius * ratio;
            canvas->drawRoundRect(rect, r, r, paint);
        } else {
            canvas->drawRect(rect, paint);
        }
    }

    if (stroke) {
        /* Around the box */
        float bw   = box.borderWidth * ratio;
        float half = bw * 0.5f;
        SkRect rect = SkRect::MakeXYWH(ox - half, oy - half, w + bw, h + bw);
        float r     = box.radius >= 0 ? box.radius * ratio + half : 0.0f;
        SkPaint paint;

        paint.setAntiAlias(true);
        paint.setDither(true);
        paint.setStyle(SkPaint::kStroke_Style);
        paint.setStrokeWidth(bw);
        paint.setStrokeMiter(10);
        paint.setColor(box.borderColor);
        paint.setAlphaf(paint.getAlphaf() * opacity);

        if (r > 0) {
            canvas->drawRoundRect(rect, r, r, paint);
        } else {
            canvas->drawRect(rect, paint);
        }
    }
}

void CanvasHandler::drawBox(SkCanvas *canvas, float ratio, float opacity) const
{
    const Box &box = m_FrameBox;
    bool shadow    = box.fills() && box.shadowBlur > 0
                     && SkColorGetA(box.shadowColor) != 0;
    /*
        Translucent : as a whole when a shadow is behind the background. The
        background and the border don't overlap (the border is around the
        box), so the opacity is given to their paints otherwise : a layer is
        20 us for each such box.
    */
    bool layer = opacity < 1.0f && shadow;

    if (layer) {
        canvas->saveLayerAlphaf(nullptr, opacity);
    }

    this->paintBox(canvas, ratio, layer ? 1.0f : opacity, 0, 0);

    if (layer) {
        canvas->restore();
    }
}

bool CanvasHandler::drawPlainBox(SkCanvas *canvas,
                                 float ratio,
                                 float opacity,
                                 float x,
                                 float y) const
{
    const Box &box = m_FrameBox;

    /* Translucent with a shadow : in a layer, see drawBox() */
    if (opacity < 1.0f && box.fills() && box.shadowBlur > 0
        && SkColorGetA(box.shadowColor) != 0) {
        return false;
    }

    this->paintBox(canvas, ratio, opacity, x, y);

    return true;
}

bool CanvasHandler::boxQuads(float ratio, float opacity, std::vector<BoxQuad> *quads) const
{
    const Box &box     = m_FrameBox;
    const bool shadow  = box.fills() && box.shadowBlur > 0 && SkColorGetA(box.shadowColor) != 0;
    const float width  = m_LaidOut.width * ratio;
    const float height = m_LaidOut.height * ratio;
    const SkRect rect  = SkRect::MakeXYWH(p_Coating * ratio, p_Coating * ratio, width, height);

    if (opacity < 1.0f && shadow) {
        return false;
    }

    auto add = [&](BoxQuad::Kind kind, const SkRect &shape, float radius, uint32_t color, float reach) {
        BoxQuad quad;

        quad.kind   = kind;
        quad.shape  = shape;
        quad.box    = SkRect::MakeEmpty();
        quad.radius = nidium_max(nidium_min(radius, nidium_min(shape.width(), shape.height()) / 2), 0.f);
        quad.color  = color;
        quad.bounds = SkRect::Make(shape.makeOutset(reach + 0.5f, reach + 0.5f).roundOut());
        quads->push_back(quad);
    };

    if (shadow) {
        const float sigma = BoxBlurToSigma(box.shadowBlur) * ratio;

        /* Also under the box, which can be translucent : as much as it is */
        add(BoxQuad::kShadow, rect.makeOffset(box.shadowX * ratio, box.shadowY * ratio), box.radius * ratio,
            SkColorSetA(box.shadowColor, SkColorGetA(box.shadowColor) * SkColorGetA(box.background) / 255), sigma * 3);
        quads->back().sigma = sigma;
    }

    if (box.fills()) {
        add(BoxQuad::kFill, rect, box.radius * ratio, box.background, 0);
    }

    if (box.strokes()) {
        /* Around the box */
        const float line = box.borderWidth * ratio;

        add(BoxQuad::kRing, rect.makeOutset(line, line), box.radius >= 0 ? box.radius * ratio + line : 0, box.borderColor, 0);
        quads->back().box       = rect;
        quads->back().boxRadius = nidium_max(nidium_min(box.radius * ratio, nidium_min(width, height) / 2), 0.f);
    }

    return true;
}

void CanvasHandler::paint()
{
    Args arg;
    m_NidiumContext->statsIncRepaint();

    if (m_Box) {
        m_Box->paint();

        return;
    }

    this->fireEventSync<CanvasHandler>(PAINT_EVENT, arg);
}

void CanvasHandler::contextLost()
{
    Args arg;

    /* The canvas will need to receive the loaded even again to get a new context */
    m_Loaded = false;
    m_NeedPaint = true;
    this->detachContext();

    this->fireEventSync<CanvasHandler>(CONTEXTLOST_EVENT, arg);
}

void CanvasHandler::propertyChanged(EventsChangedProperty property)
{
    Args arg;
    arg[0].set(property);

    switch (property) {
        case kContentWidth_Changed:
            arg[1].set(m_Content._width);
            break;
        case kContentHeight_Changed:
            arg[1].set(m_Content._height);
            break;
        default:
            break;
    }

    this->fireEvent<CanvasHandler>(CHANGE_EVENT, arg, true);
}

// {{{ Events
void CanvasHandler::onDrag(InputEvent *ev, CanvasHandler *target, bool end)
{
    Args arg;

    if (!end) {
        arg[0].set((m_Flags & kDrag_Flag) == 0
                       ? InputEvent::kMouseDragStart_Type
                       : InputEvent::kMouseDrag_Type);
    } else {
        arg[0].set(InputEvent::kMouseDragEnd_Type);
    }

    arg[1].set(ev->m_x);
    arg[2].set(ev->m_y);
    arg[3].set(ev->m_data[0]);
    arg[4].set(ev->m_data[1]);
    double lx, ly;
    this->layerPoint(ev->m_x, ev->m_y, &lx, &ly);
    arg[5].set(lx); // layerX
    arg[6].set(ly); // layerY
    arg[7].set(target);            // target

    if (!end && (m_Flags & kDrag_Flag) == 0) {
        m_Flags |= kDrag_Flag;
    }

    this->fireEvent<CanvasHandler>(CanvasHandler::MOUSE_EVENT, arg);

    if (!end) {
        arg[0].set(InputEvent::kMouseDragOver_Type);
        arg[7].set(this); // source

        target->fireEvent<CanvasHandler>(CanvasHandler::MOUSE_EVENT, arg);
    }
}

void CanvasHandler::onDrop(InputEvent *ev, CanvasHandler *drop)
{
    Args arg;
    arg[0].set(InputEvent::kMouseDrop_Type);
    arg[1].set(ev->m_x);
    arg[2].set(ev->m_y);
    arg[3].set((int64_t)0);
    arg[4].set((int64_t)0);
    double lx, ly;
    this->layerPoint(ev->m_x, ev->m_y, &lx, &ly);
    arg[5].set(lx); // layerX
    arg[6].set(ly); // layerY
    arg[7].set(drop);

    this->fireEvent<CanvasHandler>(CanvasHandler::MOUSE_EVENT, arg);
}

void CanvasHandler::checkDrop(InputEvent *ev,
                              Graphics::CanvasHandler *drag)
{
    if (!drag || !(drag->m_Flags & kDrag_Flag)) return;

    CanvasHandler *underneath = this;
    if (CanvasHandler *tmp = ev->getUnderneathCanvas()) {
        underneath = tmp;
    }

    CanvasHandler *target = (drag == this) ? underneath : this;

    drag->onDrag(ev, target, true);
    target->onDrop(ev, drag);

    drag->m_Flags &= ~kDrag_Flag;
}

void CanvasHandler::checkDrag(InputEvent *ev,
                              Graphics::CanvasHandler *drag)
{
    if (!drag) return;

    CanvasHandler *underneath = this;
    if (CanvasHandler *tmp = ev->getUnderneathCanvas()) {
        underneath = tmp;
    }

    drag->onDrag(ev, (this == drag) ? underneath : this);
}

void CanvasHandler::onInputEvent(InputEvent *ev)
{
    InputHandler *inputHandler = m_NidiumContext->getInputHandler();

    switch (ev->getType()) {
        case InputEvent::kTouchScroll_type: {
            int consumed = ev->m_Origin->m_data[5];

            if (consumed) {
                InputEvent::ScrollState state
                    = static_cast<InputEvent::ScrollState>(ev->m_data[4]);

                if (state == InputEvent::kScrollState_end) {
                    inputHandler->setCurrentScrollHandler(nullptr);
                }
                return;
            }

            Graphics::CanvasHandler *scrollHandler
                = inputHandler->getCurrentScrollHandler();

            if (!scrollHandler) {
                return;
            }

            Args args;
            args[0].set(ev->getType());
            args[1].set(ev->m_x);
            args[2].set(ev->m_y);
            args[3].setDouble(ev->m_data[0]); // scrollX
            args[4].setDouble(ev->m_data[1]); // scrollY
            args[5].set(ev->m_data[2]); // velocityX
            args[6].set(ev->m_data[3]); // velocityY
            args[7].set(ev->m_data[4]); // state

            // Mark the event as consumed
            ev->m_Origin->m_data[5] = 1;

            scrollHandler->fireEvent<CanvasHandler>(CanvasHandler::SCROLL_EVENT, args);
            scrollHandler->scroll(ev->m_data[0], ev->m_data[1]);
        } break;
        case InputEvent::kTouchStart_Type:
            inputHandler->setCurrentTouchedHandler(ev->getTouch()->getIdentifier(), this);
            break;
        case InputEvent::kTouchMove_Type:
            /*
                If the touchmove event is received on an handler outside of the
                origin handlers fire the touchmove event of the original handler.
            */
            if (!ev->getTouch()->hasOrigin(this)) {
                Args arg;
                this->onTouch(ev, arg, nullptr);
                ev->getTouch()->getTarget()->fireEvent<CanvasHandler>(CanvasHandler::TOUCH_EVENT, arg);
            }

            this->checkDrag(ev, inputHandler->getCurrentTouchHandler(ev->getTouch()->getIdentifier()));
            break;
        case InputEvent::kTouchEnd_Type: {
            unsigned int id = ev->getTouch()->getIdentifier();

            this->checkDrop(ev, inputHandler->getCurrentTouchHandler(id));
            inputHandler->setCurrentTouchedHandler(id, nullptr);
        } break;

        case InputEvent::kMouseClick_Type:
            if (ev->m_data[0] == 1) { // left click
                inputHandler->setCurrentClickedHandler(this);
            }
            break;
        case InputEvent::kMouseClickRelease_Type:
            if (ev->m_data[0] == 1) {
                this->checkDrop(ev, inputHandler->getCurrentClickedHandler());
                inputHandler->setCurrentClickedHandler(nullptr);
            }
            break;
        case InputEvent::kMouseMove_Type:
            this->checkDrag(ev, inputHandler->getCurrentClickedHandler());
            break;
        default:
            break;
    }

    Nidium::Interface::__NidiumUI->setCursor(
        (UIInterface::CURSOR_TYPE) this->getCursor());
}

void CanvasHandler::onTouch(InputEvent *ev, Args &args, CanvasHandler *handler)
{
    InputHandler *inputHandler = m_NidiumContext->getInputHandler();
    std::shared_ptr<InputTouch> touch = ev->getTouch();

    if (ev->getType() == InputEvent::kTouchStart_Type) {
        if (inputHandler->getCurrentScrollHandler() == handler) {
            Interface::SystemInterface::GetInstance()->stopScrolling();
            inputHandler->setCurrentScrollHandler(nullptr);
        }

        if (!inputHandler->getTouch(ev->getTouch()->getTouchID())) {
            inputHandler->addTouch(ev->getTouch());
        }

        touch->addOrigin(handler);
    } else if (ev->getType() == InputEvent::kTouchEnd_Type) {
        inputHandler->rmTouch(touch->getIdentifier());
    }

    inputHandler->addChangedTouch(touch);

    args[0].set(ev->getType());
    args[1].set(touch.get());

    /*
        Update touch coordinates when they are processed
    */
    touch->x    = ev->m_x;
    touch->y    = ev->m_y;
}

/*
    A scroll of the wheel or of the trackpad, on the canvas under the mouse
    (|this|). What it scrolls is the closest canvas that can move that way: one
    that is at its end lets the one around it scroll, as the scroll views of
    the system do. A gesture keeps what it started with until it ends, its
    momentum included, wherever the mouse goes meanwhile.
*/
void CanvasHandler::handleScroll(InputEvent *ev)
{
    InputHandler *inputHandler = m_NidiumContext->getInputHandler();
    InputEvent *origin         = ev->m_Origin ? ev->m_Origin : ev;

    if (origin->m_data[5] /* consumed */) {
        return;
    }

    origin->m_data[5] = 1;

    bool gesture         = (ev->m_data[6] & InputEvent::kScrollFlag_Gesture) != 0;
    CanvasHandler *target = nullptr;

    if (gesture && ev->m_data[4] != InputEvent::kScrollState_start) {
        target = inputHandler->getCurrentScrollHandler();
    }

    if (!target) {
        for (CanvasHandler *handler = this; handler != NULL; handler = handler->getParent()) {
            /*
                A box of the DOM (setLayout()) takes the wheel while it can scroll that
                way, and leaves it to its parents otherwise. An element of the framework
                of 2016 takes it as soon as it's scrollable that way, whatever the engine
                could scroll: most of them scroll what they draw by themselves, from
                their "scroll" event (rich text, tables, lists, the scroll area), and
                have nothing to scroll for the engine. Along the other axis it's left
                to its parents (until 2026-12-21 it took it : a finger that went
                sideways on a slider scrolled the list around it, by nothing).
            */
            bool takes = handler->m_ContentHasEdges
                             ? handler->canScrollBy(ev->m_ScrollX, ev->m_ScrollY)
                             : handler->scrollsAlong(ev->m_ScrollX, ev->m_ScrollY);

            if (takes) {
                target = handler;
                break;
            }
        }

        inputHandler->setCurrentScrollHandler(target);

        if (gesture) {
            inputHandler->scrollGestureStarted();
        }
    }

    if (target) {
        target->scrollFromEvent(ev);
    }
}

/*
    Called by Context whenever there are pending events on this canvas
    Currently only handle mouse, touch & scroll events.
*/
bool CanvasHandler::_handleEvent(InputEvent *ev)
{
    Events canvasEvent = MOUSE_EVENT;

    InputHandler *inputHandler = m_NidiumContext->getInputHandler();

    if (ev->getType() == InputEvent::kScroll_type) {
        this->handleScroll(ev);
        this->onInputEvent(ev);

        return true;
    }

    for (CanvasHandler *handler = this; handler != NULL;
         handler = handler->getParent()) {

        Args arg;

        switch (ev->getType()) {
            case InputEvent::kMouseMove_Type:
            case InputEvent::kMouseClick_Type:
            case InputEvent::kMouseClickRelease_Type:
            case InputEvent::kMouseDoubleClick_Type:
            case InputEvent::kMouseDragStart_Type:
            case InputEvent::kMouseDragEnd_Type:
            case InputEvent::kMouseDragOver_Type:
            case InputEvent::kMouseDrop_Type:
            case InputEvent::kMouseDrag_Type:
            case InputEvent::kMouseWheel_Type:
                arg[0].set(ev->getType());
                arg[1].set(ev->m_x);
                arg[2].set(ev->m_y);
                arg[3].set(ev->m_data[0]);     // xrel
                arg[4].set(ev->m_data[1]);     // yrel

                if (ev->getType() == InputEvent::kMouseWheel_Type) {
                    /* Not whole numbers: what the system says the wheel turned by */
                    arg[3].setDouble(ev->m_ScrollX);
                    arg[4].setDouble(ev->m_ScrollY);
                }

                double lx, ly;
                this->layerPoint(ev->m_x, ev->m_y, &lx, &ly);
                arg[5].set(lx); // layerX
                arg[6].set(ly); // layerY
                arg[7].set(this);              // target

                if (ev->getType() == InputEvent::kMouseClick_Type
                        && ev->m_data[0] == 1
                        && inputHandler->getCurrentScrollHandler() == handler) {
                    Interface::SystemInterface::GetInstance()->stopScrolling();
                    inputHandler->setCurrentScrollHandler(nullptr);
                }
                break;
            case InputEvent::kTouchScroll_type: {
                if (!handler->isScrollable() || ev->m_Origin->m_data[5] /* consumed */) {
                    continue;
                }

                canvasEvent = SCROLL_EVENT;

                arg[0].set(ev->getType());
                arg[1].set(ev->m_x);
                arg[2].set(ev->m_y);

                /*
                    Set a flag on the original event to mark it as consumed
                */
                ev->m_Origin->m_data[5] = 1;

                arg[3].setDouble(ev->m_data[0]); // scrollX
                arg[4].setDouble(ev->m_data[1]); // scrollY
                arg[5].set(ev->m_data[2]); // velocityX
                arg[6].set(ev->m_data[3]); // velocityY
                arg[7].set(ev->m_data[4]); // state

                inputHandler->setCurrentScrollHandler(handler);
            } break;
            case InputEvent::kTouchStart_Type:
            case InputEvent::kTouchEnd_Type:
            case InputEvent::kTouchMove_Type: {
                /*
                    If the handler isn't one of the handlers that
                    received the touchstart event ignore it.
                 */
                if (ev->getType() != InputEvent::kTouchStart_Type &&
                        !ev->getTouch()->hasOrigin(handler)) {
                    continue;
                }

                canvasEvent = TOUCH_EVENT;

                this->onTouch(ev, arg, handler);
            } break;
        }

        EventState evState;
        handler->fireEventSync<CanvasHandler>(canvasEvent, arg, &evState);

        if (canvasEvent == SCROLL_EVENT) {
            if (!evState.defaultPrevented) {
                handler->scroll(ev->m_data[0], ev->m_data[1]);
            }
            // Scroll event does not bubble
            break;
        }

        if (evState.stopped) {
            // stopPropagation() has been called on the event
            break;
        }
    }

    this->onInputEvent(ev);

    return true;
}
// }}}


CanvasHandler::~CanvasHandler()
{
    Animation::Forget(this);

    if (m_DisplayTree) {
        m_DisplayTree->hostIsGone();
    }

    if (m_DisplayNode) {
        m_DisplayNode->canvasIsGone();
    }

    /*
        The context is another JS object, that can outlive this one : its
        surface can be taken by another canvas later, and it would tell a
        canvas that doesn't exist.
    */
    this->detachContext();

    removeFromParent();

    /*
        All children got orphaned. The list is read now : a display tree
        that has this canvas as its host deletes the canvases it put in it
        when it's told (hostIsGone()). Read before, as it was until
        2026-12-19, the first child was one of them : freed memory, which
        Linux had sometimes given back to the system by then.
    */
    CanvasHandler *cur = m_Children, *cnext;

    while (cur != NULL) {
        // ndm_logf(NDM_LOG_WARN, "CanvasHandler", "A canvas got orphaned (%p)", cur);
        cnext = cur->m_Next;
        cur->removeFromParent();
        cur = cnext;
    }

    /* A gesture that scrolled it goes on without it */
    if (m_NidiumContext->getInputHandler()->getCurrentScrollHandler() == this) {
        m_NidiumContext->getInputHandler()->setCurrentScrollHandler(nullptr);
    }

    m_NidiumContext->unregisterCanvasSlot(m_Identifier.idx);
    this->forgetId();

    YGNodeFree(m_YogaRef);
}

} // namespace Graphics
} // namespace Nidium
