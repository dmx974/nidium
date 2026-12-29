/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_yogamove_h__
#define graphics_yogamove_h__

#include <yoga/Yoga.h>

namespace Nidium {
namespace Graphics {

/*
    A node that is out of the flow (YGPositionTypeAbsolute) and gets another "left" or "top" is only moved : nothing
    else depends on it. Yoga lays out again the node, its parents, and goes through all that these have : thousands of
    nodes for one that moves, at each frame of an animation.

    MoveNode() gives the node its style and its place at once, as Yoga would have, and returns true ; nothing is marked
    dirty. False when it isn't that simple (a node or a parent that waits for a layout, a percentage, a size that comes
    from "right", a size that isn't whole pixels, which depends on where it is) : nothing was changed, the caller
    goes through Yoga.

    NIDIUM_VERIFY_LAYOUT=1 lays everything out again at each frame (VerifyLayout(), from the root) and says on stderr
    what isn't where Yoga puts it.
*/
bool MoveNode(YGNodeRef node, YGEdge edge, float value);

/* What the layout gave a node, in points : read at once, for each canvas at each frame */
struct LaidOut
{
    float left = 0, top = 0, width = 0, height = 0;
};

LaidOut LaidOutNode(YGNodeRef node);

/*
    |told| is called with the context of each node a layout works out again (its size, the places of its children),
    not for the ones whose last layout is still good : YGNodeGetHasNewLayout() doesn't say it, the rounding to pixels
    takes it back (patch/yoga_round_laid_out.patch). To call once.
*/
void TellLaidOut(void (*told)(void *context));

bool VerifiesLayout();
void VerifyLayout(YGNodeRef root, float width, float height);

} // namespace Graphics
} // namespace Nidium

#endif
