/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/BoxBatch.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdlib>

#include "include/core/SkBlender.h"
#include "include/core/SkMesh.h"
#include "include/core/SkString.h"

#include "Core/Utils.h"
#include "Graphics/BoxContext.h"

namespace Nidium {
namespace Graphics {

// {{{ The shader
static const char *kVertexShader = R"(
Varyings main(const Attributes a) {
    Varyings v;
    v.position = a.position;
    v.shape = a.shape;
    v.box = a.box;
    v.params = a.params;
    v.tint = a.tint;
    return v;
}
)";

/*
    covered() is the part of a pixel that is in a shape : the ramp of one pixel Skia has around its own.
    blurred() is a rounded rectangle convolved with a gaussian : exact along x, four samples along y.
*/
static const char *kFragmentShader = R"(
float covered(float2 p, float4 shape, float radius) {
    float2 q = abs(p - shape.xy) - shape.zw;
    if (radius <= 0.0) {
        float2 c = clamp(0.5 - q, 0.0, 1.0) * min(2.0 * shape.zw, 1.0);
        return c.x * c.y;
    }
    q += radius;
    return clamp(0.5 - (length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius), 0.0, 1.0);
}

float2 erf2(float2 x) {
    float2 s = sign(x);
    float2 a = abs(x);
    float2 t = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a;
    t *= t;
    return s - s / (t * t);
}

float blurred(float2 p, float4 shape, float radius, float sigma) {
    p -= shape.xy;
    float2 size = shape.zw;
    float low = p.y - size.y;
    float high = p.y + size.y;
    float start = clamp(-3.0 * sigma, low, high);
    float stride = (clamp(3.0 * sigma, low, high) - start) / 4.0;
    float y = start + stride * 0.5;
    float value = 0.0;
    for (int i = 0; i < 4; i++) {
        float rest = min(size.y - radius - abs(p.y - y), 0.0);
        float across = size.x - radius + sqrt(max(0.0, radius * radius - rest * rest));
        float2 sides = 0.5 + 0.5 * erf2(float2(p.x + across, p.x - across) * (0.70710678 / sigma));
        value += (sides.x - sides.y) * exp(-(y * y) / (2.0 * sigma * sigma)) * (0.39894228 / sigma) * stride;
        y += stride;
    }
    return clamp(value, 0.0, 1.0);
}

float2 main(const Varyings v, out half4 color) {
    float2 p = v.position;
    float part = v.params.y > 0.0 ? blurred(p, v.shape, v.params.x, v.params.y) : covered(p, v.shape, v.params.x);
    if (v.params.w > 2.5) {
        part = (1.0 - part) * covered(p, v.box, v.params.z);
    } else if (v.params.w > 0.5) {
        part *= 1.0 - covered(p, v.box, v.params.z);
    }
    color = v.tint * half(part);
    return p;
}
)";

static constexpr size_t kMaxQuads = 65536 / 4;

/* The indices of the triangles, the same for every mesh */
static sk_sp<SkMesh::IndexBuffer> QuadIndices()
{
    static sk_sp<SkMesh::IndexBuffer> s_Indices = []() {
        std::vector<uint16_t> indices;

        indices.reserve(kMaxQuads * 6);
        for (size_t quad = 0; quad < kMaxQuads; quad++) {
            for (int corner : { 0, 1, 2, 2, 1, 3 }) {
                indices.push_back(static_cast<uint16_t>(quad * 4 + corner));
            }
        }

        return SkMeshes::MakeIndexBuffer(indices.data(), indices.size() * sizeof(uint16_t));
    }();

    return s_Indices;
}
// }}}

// {{{ The quads of a style
/* The radius of the corners of |shape| : a circle at most, none under it */
static float FitRadius(double radius, const SkRect &shape)
{
    /* (The ones that take a list call a function of the library, for each quad) */
    return static_cast<float>(std::max(std::min(radius, std::min(shape.width(), shape.height()) / 2.), 0.));
}

static BoxQuad MakeQuad(BoxQuad::Kind kind, const SkRect &shape, double radius, uint32_t color)
{
    BoxQuad quad;

    quad.kind   = kind;
    quad.shape  = shape;
    quad.box    = shape;
    quad.radius = FitRadius(radius, shape);
    quad.color  = color;
    /* The pixels its edges are in */
    quad.bounds = SkRect::Make(shape.makeOutset(0.5f, 0.5f).roundOut());

    return quad;
}

bool BoxBatch::Quads(const BoxStyle &style, SkPoint origin, float width, float height, float ratio, std::vector<BoxQuad> *out)
{
    if (style.hasBorders() && !style.hasUniformBorders()) {
        return false;
    }

    const SkRect box    = SkRect::MakeXYWH(origin.x(), origin.y(), width * ratio, height * ratio);
    const double radius = (style.radiusPercent ? std::min(width, height) * style.radius / 100 : style.radius) * ratio;
    const float line    = static_cast<float>(std::max(style.borderWidths[0], 0.) * ratio);

    auto addShadows = [&](bool inset, const SkRect &around, double corners) {
        /* The first one is over the others */
        for (auto shadow = style.shadows.rbegin(); shadow != style.shadows.rend(); ++shadow) {
            if (shadow->inset != inset || SkColorGetA(shadow->color) == 0) {
                continue;
            }

            const float spread = static_cast<float>((inset ? -shadow->spread : shadow->spread) * ratio);
            const float sigma  = static_cast<float>(shadow->blur * ratio / 2);
            SkRect shape       = around.makeOutset(spread, spread)
                               .makeOffset(static_cast<float>(shadow->x * ratio), static_cast<float>(shadow->y * ratio));

            if (shape.isEmpty()) {
                if (!inset) {
                    continue;
                }
                /* The hole is closed : all of the box is in the shade */
                shape = SkRect::MakeXYWH(shape.centerX(), shape.centerY(), 0, 0);
            }

            BoxQuad quad = MakeQuad(inset ? BoxQuad::kInset : BoxQuad::kShadow, shape,
                                    corners > 0 ? corners + spread : 0, shadow->color);

            /* A pixel shows what is over all of it : the blur of its own area comes with the one that is asked */
            quad.sigma     = sigma > 0 ? sqrtf(sigma * sigma + 1 / 12.f) : 0;
            quad.box       = around;
            quad.boxRadius = FitRadius(corners, around);
            quad.bounds    = inset ? SkRect::Make(around.makeOutset(0.5f, 0.5f).roundOut())
                                   : SkRect::Make(shape.makeOutset(sigma * 3 + 0.5f, sigma * 3 + 0.5f).roundOut());
            out->push_back(quad);
        }
    };

    addShadows(false, box, radius);

    if (SkColorGetA(style.background) != 0) {
        out->push_back(MakeQuad(BoxQuad::kFill, box, radius, style.background));
    }

    addShadows(true, box.makeInset(line, line), std::max(radius - line, 0.));

    auto addRing = [&](const SkRect &outside, double corners, float thickness, uint32_t color) {
        BoxQuad quad = MakeQuad(BoxQuad::kRing, outside, corners, color);

        quad.box       = outside.makeInset(thickness, thickness);
        quad.boxRadius = FitRadius(corners - thickness, quad.box);
        out->push_back(quad);
    };

    if (line > 0 && SkColorGetA(style.borderColors[0]) != 0) {
        if (line * 2 >= std::min(box.width(), box.height())) {
            out->push_back(MakeQuad(BoxQuad::kFill, box, radius, style.borderColors[0]));
        } else {
            addRing(box, radius, line, style.borderColors[0]);
        }
    }

    if (style.outlineWidth > 0 && SkColorGetA(style.outlineColor) != 0) {
        const float out = static_cast<float>((style.outlineOffset + style.outlineWidth) * ratio);

        /* As a line whose middle has the radius of the box and its distance */
        addRing(box.makeOutset(out, out), radius + out, static_cast<float>(style.outlineWidth * ratio), style.outlineColor);
    }

    return true;
}
// }}}

// {{{ Levels
bool BoxBatch::IsEnabled()
{
    static const bool s_Enabled = getenv("NIDIUM_NO_BOX_BATCH") == nullptr;

    return s_Enabled;
}

void BoxBatch::begin(SkISize size)
{
    m_Columns = (std::max(size.width(), 1) + kCell - 1) / kCell;
    m_Rows    = (std::max(size.height(), 1) + kCell - 1) / kCell;
    m_Cells.assign(static_cast<size_t>(m_Columns) * m_Rows, { -1, -1 });
    m_Used = 0;
}

void BoxBatch::reset()
{
    for (size_t i = 0; i < m_Used; i++) {
        m_Levels[i].vertices.clear();
        m_Levels[i].items.clear();
    }

    if (m_Used > 0) {
        std::fill(m_Cells.begin(), m_Cells.end(), Cell{ -1, -1 });
    }

    m_Used = 0;
}

BoxBatch::Level &BoxBatch::level(int number)
{
    m_Used = std::max(m_Used, static_cast<size_t>(number) + 1);

    if (m_Levels.size() < m_Used) {
        m_Levels.resize(m_Used);
    }

    return m_Levels[number];
}

template <typename Visit>
void BoxBatch::visit(const SkIRect &bounds, Visit visit)
{
    const int left   = std::max(bounds.left(), 0) / kCell;
    const int top    = std::max(bounds.top(), 0) / kCell;
    const int right  = std::min((bounds.right() + kCell - 1) / kCell, m_Columns);
    const int bottom = std::min((bounds.bottom() + kCell - 1) / kCell, m_Rows);

    for (int y = top; y < bottom; y++) {
        Cell *row = &m_Cells[static_cast<size_t>(y) * m_Columns];

        for (int x = left; x < right; x++) {
            visit(row[x]);
        }
    }
}

void BoxBatch::add(const std::vector<BoxQuad> &quads, SkPoint offset, const SkRect &clip, float opacity)
{
    SkRect all = SkRect::MakeEmpty();

    for (const BoxQuad &quad : quads) {
        all.join(quad.bounds);
    }

    all.offset(offset);

    if (!all.intersect(clip)) {
        return;
    }

    const SkIRect bounds = all.roundOut();
    int number           = 0;

    this->visit(bounds, [&](const Cell &cell) { number = std::max(number, std::max(cell.box, cell.other + 1)); });
    this->visit(bounds, [&](Cell &cell) { cell.box = number; });

    std::vector<Vertex> &vertices = this->level(number).vertices;

    for (const BoxQuad &quad : quads) {
        SkRect at = quad.bounds.makeOffset(offset);

        if (!at.intersect(clip)) {
            continue;
        }

        const float alpha = static_cast<float>(SkColorGetA(quad.color)) * opacity / 255;
        /* Premultiplied, in the order of the bytes of a color */
        auto channel = [&](uint32_t value) { return static_cast<uint32_t>(static_cast<float>(value) * alpha + 0.5f); };

        Vertex corners[4];
        Vertex &vertex = corners[0];

        vertex.shape[0]  = quad.shape.centerX() + offset.x();
        vertex.shape[1]  = quad.shape.centerY() + offset.y();
        vertex.shape[2]  = quad.shape.width() / 2;
        vertex.shape[3]  = quad.shape.height() / 2;
        vertex.box[0]    = quad.box.centerX() + offset.x();
        vertex.box[1]    = quad.box.centerY() + offset.y();
        vertex.box[2]    = quad.box.width() / 2;
        vertex.box[3]    = quad.box.height() / 2;
        vertex.params[0] = quad.radius;
        vertex.params[1] = quad.sigma;
        vertex.params[2] = quad.boxRadius;
        vertex.params[3] = static_cast<float>(quad.kind);
        vertex.color     = channel(SkColorGetR(quad.color)) | channel(SkColorGetG(quad.color)) << 8
                       | channel(SkColorGetB(quad.color)) << 16 | channel(255) << 24;

        for (int corner = 3; corner >= 0; corner--) {
            corners[corner]             = vertex;
            corners[corner].position[0] = corner & 1 ? at.right() : at.left();
            corners[corner].position[1] = corner & 2 ? at.bottom() : at.top();
        }

        vertices.insert(vertices.end(), corners, corners + 4);
    }
}

void BoxBatch::wait(size_t item, const SkIRect &bounds)
{
    int number = 0;

    this->visit(bounds, [&](const Cell &cell) { number = std::max(number, std::max(cell.box, cell.other)); });
    this->visit(bounds, [&](Cell &cell) { cell.other = number; });

    this->level(number).items.push_back(item);
}

void BoxBatch::drawQuads(SkCanvas *canvas, const std::vector<Vertex> &vertices)
{
    using Attribute = SkMeshSpecification::Attribute;
    using Varying   = SkMeshSpecification::Varying;

    static sk_sp<SkMeshSpecification> s_Specification = []() {
        const Attribute attributes[] = {
            { Attribute::Type::kFloat2, offsetof(Vertex, position), SkString("position") },
            { Attribute::Type::kFloat4, offsetof(Vertex, shape), SkString("shape") },
            { Attribute::Type::kFloat4, offsetof(Vertex, box), SkString("box") },
            { Attribute::Type::kFloat4, offsetof(Vertex, params), SkString("params") },
            { Attribute::Type::kUByte4_unorm, offsetof(Vertex, color), SkString("tint") },
        };
        const Varying varyings[] = {
            { Varying::Type::kFloat2, SkString("position") }, { Varying::Type::kFloat4, SkString("shape") },
            { Varying::Type::kFloat4, SkString("box") },      { Varying::Type::kFloat4, SkString("params") },
            { Varying::Type::kHalf4, SkString("tint") },
        };
        auto made = SkMeshSpecification::Make(attributes, sizeof(Vertex), varyings, SkString(kVertexShader),
                                              SkString(kFragmentShader));

        if (!made.specification) {
            /* A mistake in the shader : no machine draws it */
            fprintf(stderr, "BoxBatch: %s\n", made.error.c_str());
            Core::Utils::Exit(1);
        }

        return made.specification;
    }();

    for (size_t first = 0; first < vertices.size(); first += kMaxQuads * 4) {
        const size_t count = std::min(vertices.size() - first, kMaxQuads * 4);
        SkRect bounds      = SkRect::MakeEmpty();

        for (size_t i = first; i < first + count; i += 4) {
            bounds.join(SkRect::MakeLTRB(vertices[i].position[0], vertices[i].position[1], vertices[i + 3].position[0],
                                         vertices[i + 3].position[1]));
        }

        auto mesh = SkMesh::MakeIndexed(s_Specification, SkMesh::Mode::kTriangles,
                                        SkMeshes::MakeVertexBuffer(vertices.data() + first, count * sizeof(Vertex)), count, 0,
                                        QuadIndices(), count / 4 * 6, 0, nullptr, {}, bounds);

        /* The color is the one of the shader, not the one of the paint */
        canvas->drawMesh(mesh.mesh, SkBlender::Mode(SkBlendMode::kDst), SkPaint());
    }
}
// }}}

} // namespace Graphics
} // namespace Nidium
