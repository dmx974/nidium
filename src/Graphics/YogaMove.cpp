/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/YogaMove.h"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <vector>

#include <yoga/algorithm/FlexDirection.h>
#include <yoga/algorithm/PixelGrid.h>
#include <yoga/event/event.h>
#include <yoga/node/Node.h>

namespace Nidium {
namespace Graphics {

namespace yoga = facebook::yoga;

/* The size of |node| is whole pixels : it's the same wherever the node is (roundLayoutResultsToPixelGrid()) */
static bool HasWholeSize(const yoga::Node *node, double scale)
{
    for (yoga::Dimension axis : { yoga::Dimension::Width, yoga::Dimension::Height }) {
        const double size = node->getLayout().measuredDimension(axis) * scale;

        /* Also false for a size that isn't known */
        if (!(std::fabs(size - std::round(size)) < 0.0001)) {
            return false;
        }
    }

    return true;
}

bool MoveNode(YGNodeRef ref, YGEdge edge, float value)
{
    yoga::Node *node        = yoga::resolveRef(ref);
    const yoga::Node *owner = node->getOwner();
    const bool row          = edge == YGEdgeLeft;

    if (node->isDirty() || !owner || node->style().positionType() != yoga::PositionType::Absolute
        || owner->style().positionType() == yoga::PositionType::Static || std::isnan(value)) {
        return false;
    }

    yoga::Style &style              = node->style();
    const yoga::Edge side           = yoga::scopedEnum(edge);
    const yoga::Style::Length before = style.position(side);

    if (static_cast<YGValue>(before).unit != YGUnitPoint || style.position(row ? yoga::Edge::Right : yoga::Edge::Bottom).isDefined()) {
        return false;
    }

    const yoga::PhysicalEdge place   = row ? yoga::PhysicalEdge::Left : yoga::PhysicalEdge::Top;
    const yoga::FlexDirection axis   = row ? yoga::FlexDirection::Row : yoga::FlexDirection::Column;
    const yoga::Direction direction  = owner->getLayout().direction();
    const float size  = owner->getLayout().measuredDimension(row ? yoga::Dimension::Width : yoga::Dimension::Height);
    const float scale = node->getConfig()->getPointScaleFactor();
    const bool isText = node->getNodeType() == yoga::NodeType::Text;

    /* As positionAbsoluteChild() and roundLayoutResultsToPixelGrid() of Yoga */
    auto placeOf = [&]() {
        const float position = style.computeInlineStartPosition(axis, direction, size)
                               + owner->style().computeInlineStartBorder(axis, direction)
                               + style.computeInlineStartMargin(axis, direction, size);

        return scale != 0 ? yoga::roundValueToPixelGrid(position, scale, false, isText) : position;
    };

    /* Anything that isn't taken into account here (a direction, a margin in percents...) gives another place */
    if (placeOf() != node->getLayout().position(place)) {
        return false;
    }

    if (scale != 0) {
        if (!HasWholeSize(node, scale)) {
            return false;
        }

        /* What Yoga goes through for a node that moves : the node, and its children */
        for (const yoga::Node *child : node->getChildren()) {
            if (!HasWholeSize(child, scale)) {
                return false;
            }
        }
    }

    style.setPosition(side, yoga::StyleLength::points(value));
    node->setLayoutPosition(placeOf(), place);

    return true;
}

LaidOut LaidOutNode(YGNodeRef ref)
{
    const yoga::LayoutResults &layout = yoga::resolveRef(ref)->getLayout();

    return { layout.position(yoga::PhysicalEdge::Left), layout.position(yoga::PhysicalEdge::Top),
             layout.dimension(yoga::Dimension::Width), layout.dimension(yoga::Dimension::Height) };
}

void TellLaidOut(void (*told)(void *context))
{
    yoga::Event::subscribe([told](YGNodeConstRef node, yoga::Event::Type type, yoga::Event::Data data) {
        if (type == yoga::Event::NodeLayout
            && data.get<yoga::Event::NodeLayout>().layoutType == yoga::LayoutType::kLayout) {
            if (void *context = YGNodeGetContext(node)) {
                told(context);
            }
        }
    });
}

bool VerifiesLayout()
{
    static const bool verifies = getenv("NIDIUM_VERIFY_LAYOUT") != nullptr;

    return verifies;
}

template <typename F>
static void EachNode(yoga::Node *node, F each)
{
    each(node);

    for (yoga::Node *child : node->getChildren()) {
        EachNode(child, each);
    }
}

void VerifyLayout(YGNodeRef ref, float width, float height)
{
    yoga::Node *root = yoga::resolveRef(ref);
    std::vector<float> before;
    size_t at = 0;
    int wrong = 0;

    auto eachNumber = [](yoga::Node *node, auto number) {
        number(node->getLayout().position(yoga::PhysicalEdge::Left));
        number(node->getLayout().position(yoga::PhysicalEdge::Top));
        number(node->getLayout().dimension(yoga::Dimension::Width));
        number(node->getLayout().dimension(yoga::Dimension::Height));
    };

    EachNode(root, [&](yoga::Node *node) {
        eachNumber(node, [&](float number) { before.push_back(number); });
    });
    EachNode(root, [](yoga::Node *node) {
        if (node->style().positionType() == yoga::PositionType::Absolute) {
            node->markDirtyAndPropagate();
        }
    });
    YGNodeCalculateLayout(ref, width, height, YGDirectionLTR);
    EachNode(root, [&](yoga::Node *node) {
        const size_t first = at;
        bool same          = true;

        eachNumber(node, [&](float number) {
            same = same && (before[at] == number || (std::isnan(before[at]) && std::isnan(number)));
            at++;
        });

        if (!same && wrong++ < 8) {
            fprintf(stderr, "[layout] MISMATCH %p : %g,%g %gx%g, Yoga has %g,%g %gx%g\n", node->getContext(), before[first],
                    before[first + 1], before[first + 2], before[first + 3], node->getLayout().position(yoga::PhysicalEdge::Left),
                    node->getLayout().position(yoga::PhysicalEdge::Top), node->getLayout().dimension(yoga::Dimension::Width),
                    node->getLayout().dimension(yoga::Dimension::Height));
        }
    });
}

} // namespace Graphics
} // namespace Nidium
