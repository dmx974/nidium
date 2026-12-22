/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_boxbatch_h__
#define graphics_boxbatch_h__

#include <cstdint>
#include <vector>

#include "include/core/SkCanvas.h"
#include "include/core/SkRect.h"

namespace Nidium {
namespace Graphics {

struct BoxStyle;

/*
    One thing a box draws : a rounded rectangle that is filled, a line around
    one, a shadow around it or inside it. In pixels.
*/
struct BoxQuad
{
    enum Kind : uint8_t
    {
        /* |shape| */
        kFill,
        /* |shape|, without what is in |box| */
        kRing,
        /* |shape| blurred, without what is in |box| */
        kShadow,
        /* What is around |shape| blurred, seen through |box| */
        kInset
    };

    /* The pixels it can change */
    SkRect bounds;
    SkRect shape;
    SkRect box;
    float radius    = 0;
    float boxRadius = 0;
    float sigma     = 0;
    uint32_t color  = 0;
    Kind kind       = kFill;
};

/*
    Draws the boxes of a frame together : each quad is two triangles, and a
    shader works out each of its pixels alone from the shape, so any number of
    boxes and shadows is one call, and a part of the window that is drawn
    again gets the pixels the whole window would.

    Boxes and what isn't one (texts, images...) overlap in any order. What is
    drawn is put on levels : on each one the boxes come first, then the
    others, each kind in the order it was given. A canvas is on the lowest
    level that keeps it over everything it covers that came before it, so what
    doesn't overlap is drawn together wherever it was in the list.
*/
class BoxBatch
{
public:
    /* NIDIUM_NO_BOX_BATCH=1 : each box is drawn by Skia, to compare */
    static bool IsEnabled();

    /*
        What |style| draws for a box of |width| by |height| points, whose
        corner is at |origin| (pixels). False, and nothing is added, when
        something of it can't be drawn here.
    */
    static bool Quads(const BoxStyle &style, SkPoint origin, float width, float height, float ratio, std::vector<BoxQuad> *out);

    /* Nothing is waiting, on a window of |size| pixels */
    void begin(SkISize size);

    bool empty() const
    {
        return m_Used == 0;
    }

    /* The boxes of a canvas, moved by |offset|, in |clip|. What they are over is drawn before */
    void add(const std::vector<BoxQuad> &quads, SkPoint offset, const SkRect &clip, float opacity);
    /* Something else, that |bounds| holds : it's given back by its number once it's its turn */
    void wait(size_t item, const SkIRect &bounds);

    /* Draws everything that waits. |draw| draws what isn't a box, |ended| comes after each level */
    template <typename Draw, typename Ended>
    void flush(SkCanvas *canvas, Draw draw, Ended ended)
    {
        for (size_t i = 0; i < m_Used; i++) {
            this->drawQuads(canvas, m_Levels[i].vertices);
            for (size_t item : m_Levels[i].items) {
                draw(item);
            }
            ended();
        }
        this->reset();
    }

private:
    struct Vertex
    {
        float position[2];
        /* The middle of the shape and half of its size */
        float shape[4];
        float box[4];
        /* The radius of the shape, the standard deviation of its blur, the radius of the box, the kind */
        float params[4];
        uint32_t color;
    };

    struct Level
    {
        std::vector<Vertex> vertices;
        std::vector<size_t> items;
    };

    /* The highest level drawn in a square of the window, of a box and of something else (-1 : none) */
    struct Cell
    {
        int32_t box, other;
    };

    static constexpr int kCell = 8;

    void reset();
    Level &level(int number);
    template <typename Visit>
    void visit(const SkIRect &bounds, Visit visit);
    void drawQuads(SkCanvas *canvas, const std::vector<Vertex> &vertices);

    std::vector<Level> m_Levels;
    size_t m_Used = 0;
    std::vector<Cell> m_Cells;
    int m_Columns = 0, m_Rows = 0;
};

} // namespace Graphics
} // namespace Nidium

#endif
