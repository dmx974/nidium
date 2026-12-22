/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_boxbatch_h__
#define graphics_boxbatch_h__

#include <cstdint>
#include <algorithm>
#include <memory>
#include <vector>

#include "Core/Parallel.h"

#include "include/core/SkCanvas.h"
#include "include/core/SkMesh.h"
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

    /* What an item of the list draws : |quads| moved by |offset|, in |clip| */
    struct Source
    {
        const std::vector<BoxQuad> *quads = nullptr;
        SkPoint offset                    = { 0, 0 };
        SkRect clip                       = SkRect::MakeEmpty();
        float opacity                     = 1;
    };

    /*
        A list of |items| to draw on a window of |size| pixels, nothing of it waits yet. |give(item, scratch, source)|
        tells what an item draws, false when it isn't boxes : it's called for all of them now, by several threads when
        there are thousands. It can make its quads in |scratch|, which is empty.
    */
    template <typename Give>
    void begin(SkISize size, size_t items, const Give &give)
    {
        const int parts = this->reset(size, items);

        Core::Parallel::Run(parts, [&](int part) {
            std::vector<BoxQuad> scratch;

            for (size_t i = items * part / parts, end = items * (part + 1) / parts; i < end; i++) {
                Source source;

                scratch.clear();
                m_Made[i].given = give(i, &scratch, &source);
                if (m_Made[i].given) {
                    Make(source, &m_Made[i], &m_Parts[part]);
                }
            }
        });
        this->number(items, parts);
    }

    /* Whether an item is boxes */
    bool has(size_t item) const
    {
        return m_Made[item].given;
    }

    bool empty() const
    {
        return m_Used == 0;
    }

    /* It's the turn of the boxes of an item. What they are over is drawn before */
    void add(size_t item);
    /* Something else, that |bounds| holds : it's given back by its number once it's its turn */
    void wait(size_t item, const SkIRect &bounds);

    /* Draws everything that waits. |draw| draws what isn't a box, |ended| comes after each level */
    template <typename Draw, typename Ended>
    void flush(SkCanvas *canvas, Draw draw, Ended ended)
    {
        for (size_t i = 0; i < m_Used; i++) {
            this->drawQuads(canvas, m_Levels[i]);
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

    /* A vector would write zeros first : megabytes, at each frame */
    template <typename T>
    class Grown
    {
    public:
        /* Room for |count| more, which the caller writes */
        T *grow(size_t count)
        {
            if (m_Size + count > m_Capacity) {
                const size_t capacity = std::max(m_Size + count, m_Capacity * 2);
                /* Not make_unique(), which clears */
                std::unique_ptr<T[]> data(new T[capacity]);

                std::copy_n(m_Data.get(), m_Size, data.get());
                m_Data     = std::move(data);
                m_Capacity = capacity;
            }

            T *added = m_Data.get() + m_Size;

            m_Size += count;

            return added;
        }

        void clear() { m_Size = 0; }
        size_t size() const { return m_Size; }
        const T *data() const { return m_Data.get(); }

    private:
        std::unique_ptr<T[]> m_Data;
        size_t m_Size = 0, m_Capacity = 0;
    };

    /* What a thread made : the quads of a part of the list, one after the other */
    struct Part
    {
        Grown<Vertex> vertices;
        /* Of its first unit */
        uint32_t unit = 0;
    };

    /* The quads of an item in its part, and the pixels they are in */
    struct Made
    {
        bool given;
        uint32_t part, first, count;
        SkIRect bounds;
    };

    /* As many vertices as a mesh can have (its indices have 16 bits), and where the GPU has them once asked */
    struct Unit
    {
        const Vertex *vertices;
        size_t count;
        sk_sp<SkMesh::VertexBuffer> buffer;
    };

    struct Level
    {
        /* The corners of its quads, in runs : the ones of a unit, from |first| to the next run */
        struct Run
        {
            uint32_t unit;
            size_t first;
        };

        Grown<uint16_t> indices;
        std::vector<Run> runs;
        std::vector<size_t> items;
        /* What its quads are in */
        SkRect bounds = SkRect::MakeEmpty();
    };

    /* The highest level drawn in a square of the window, of a box and of something else (-1 : none) */
    struct Cell
    {
        int32_t box, other;
    };

    static constexpr int kCell = 8;

    void reset();
    /* For another list : in how many parts it's cut */
    int reset(SkISize size, size_t items);
    static void Make(const Source &source, Made *made, Part *part);
    void number(size_t items, int parts);
    Level &level(int number);
    template <typename Visit>
    void visit(const SkIRect &bounds, Visit visit);
    void drawQuads(SkCanvas *canvas, const Level &level);

    std::vector<Part> m_Parts;
    std::vector<Made> m_Made;
    std::vector<Unit> m_Units;
    std::vector<Level> m_Levels;
    size_t m_Used = 0;
    std::vector<Cell> m_Cells;
    int m_Columns = 0, m_Rows = 0;
};

} // namespace Graphics
} // namespace Nidium

#endif
