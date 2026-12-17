/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSPath2D.h"

#include <math.h>
#include <string.h>

#include <algorithm>
#include <type_traits>
#include <unordered_map>
#include <vector>

#include "include/core/SkMatrix.h"
#include "include/core/SkPaint.h"
#include "include/core/SkPathUtils.h"
#include "include/core/SkRRect.h"
#include "include/core/SkString.h"
#include "include/pathops/SkPathOps.h"
#include "include/utils/SkParsePath.h"

#include "src/core/SkGeometry.h"
/* The triangulator of Ganesh (CPU, the one of its path renderer) */
#include "src/gpu/ganesh/GrEagerVertexAllocator.h"
#include "src/gpu/ganesh/geometry/GrTriangulator.h"

#include "Binding/JSCanvas2DContext.h"
#include "Binding/JSUtils.h"
#include "Graphics/SkiaContext.h"
#include "Interface/SystemInterface.h"

namespace Nidium {
namespace Binding {

// {{{ Helpers

static bool DefineNumber(v8::Isolate *cx,
                         v8::Local<v8::Object> obj,
                         const char *name,
                         double value)
{
    v8::Local<v8::Value> val = v8::Number::New(cx, value);

    return JSUtils::DefineProperty(cx, obj, name, val, JSPROP_ENUMERATE);
}

static v8::Local<v8::Object> NewPoint(v8::Isolate *cx, SkPoint pt)
{
    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);

    if (obj.IsEmpty() || !DefineNumber(cx, obj, "x", pt.x())
        || !DefineNumber(cx, obj, "y", pt.y())) {
        return v8::Local<v8::Object>();
    }

    return obj;
}

/*
    A 2D matrix : [a, b, c, d, e, f] or { a, b, c, d, e, f } (a DOMMatrix),
    as setTransform() takes them. Undefined is the identity.
*/
static bool ReadMatrix(v8::Isolate *cx, v8::Local<v8::Value> value, SkMatrix *out)
{
    double m[6] = { 1, 0, 0, 1, 0, 0 };

    *out = SkMatrix::I();

    if (value->IsNullOrUndefined()) {
        return true;
    }

    if (!value->IsObject()) {
        JSUtils::ReportError(cx, "A matrix is an array of 6 numbers or an object {a, b, c, d, e, f}");
        return false;
    }

    v8::Local<v8::Object> obj = value.As<v8::Object>();
    bool isArray = false;

    if (!JSUtils::IsArrayObject(cx, obj, &isArray)) {
        return false;
    }

    static const char *names[] = { "a", "b", "c", "d", "e", "f" };

    for (int i = 0; i < 6; i++) {
        v8::Local<v8::Value> v;
        bool ok = isArray ? JSUtils::GetElement(cx, obj, i, &v)
                          : JSUtils::GetProperty(cx, obj, names[i], &v);

        if (!ok) {
            return false;
        }

        if (v->IsUndefined()) {
            continue;
        }

        if (!JSUtils::ToNumber(cx, v, &m[i])) {
            return false;
        }
    }

    out->setAll(m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1);

    return true;
}

static bool AllFinite(std::initializer_list<double> values)
{
    for (double v : values) {
        if (!std::isfinite(v)) {
            return false;
        }
    }

    return true;
}

/*
    The radii of roundRect() : a number, or an array of 1 to 4 numbers or
    {x, y} objects, in the order of CSS (top left, top right, bottom right,
    bottom left).
*/
static bool ReadRadii(v8::Isolate *cx, v8::Local<v8::Value> value, SkVector radii[4])
{
    std::vector<SkVector> list;

    auto readOne = [&](v8::Local<v8::Value> v) -> bool {
        if (v->IsObject()) {
            v8::Local<v8::Object> obj = v.As<v8::Object>();
            v8::Local<v8::Value> rx, ry;
            double x = 0, y = 0;

            if (!JSUtils::GetProperty(cx, obj, "x", &rx)
                || !JSUtils::GetProperty(cx, obj, "y", &ry)
                || !JSUtils::ToNumber(cx, rx, &x) || !JSUtils::ToNumber(cx, ry, &y)) {
                return false;
            }
            list.push_back({ (float)x, (float)y });
        } else {
            double r = 0;

            if (!JSUtils::ToNumber(cx, v, &r)) {
                return false;
            }
            list.push_back({ (float)r, (float)r });
        }

        return true;
    };

    bool isArray = false;

    if (value->IsUndefined()) {
        list.push_back({ 0, 0 });
    } else if (value->IsObject()) {
        v8::Local<v8::Object> obj = value.As<v8::Object>();

        if (!JSUtils::IsArrayObject(cx, obj, &isArray)) {
            return false;
        }

        if (isArray) {
            uint32_t len = 0;

            if (!JSUtils::GetArrayLength(cx, obj, &len)) {
                return false;
            }

            if (len < 1 || len > 4) {
                JSUtils::ReportError(cx, "roundRect() takes 1 to 4 radii");
                return false;
            }

            for (uint32_t i = 0; i < len; i++) {
                v8::Local<v8::Value> v;

                if (!JSUtils::GetElement(cx, obj, i, &v) || !readOne(v)) {
                    return false;
                }
            }
        } else if (!readOne(value)) {
            return false;
        }
    } else if (!readOne(value)) {
        return false;
    }

    for (const SkVector &r : list) {
        if (!std::isfinite(r.x()) || !std::isfinite(r.y())) {
            return false;
        }

        if (r.x() < 0 || r.y() < 0) {
            JSUtils::ReportError(cx, "roundRect() : a radius is negative");
            return false;
        }
    }

    /* CSS order : top left, top right, bottom right, bottom left */
    switch (list.size()) {
        case 1:
            radii[0] = radii[1] = radii[2] = radii[3] = list[0];
            break;
        case 2:
            radii[0] = radii[2] = list[0];
            radii[1] = radii[3] = list[1];
            break;
        case 3:
            radii[0] = list[0];
            radii[1] = radii[3] = list[1];
            radii[2] = list[2];
            break;
        default:
            for (int i = 0; i < 4; i++) {
                radii[i] = list[i];
            }
            break;
    }

    return true;
}
// }}}

// {{{ JSPath2D
JSPath2D *
JSPath2D::Constructor(v8::Isolate *cx, JSCallArgs &args, v8::Local<v8::Object> obj)
{
    JSPath2D *path = new JSPath2D();

    if (args.length() == 0 || args[0]->IsNullOrUndefined()) {
        return path;
    }

    if (args[0]->IsObject()) {
        JSPath2D *other = JSPath2D::GetInstance(args[0].As<v8::Object>());

        if (other) {
            path->m_Builder = other->path();
            return path;
        }
    }

    /* The SVG syntax : an invalid string gives an empty path, as browsers do */
    v8::Local<v8::String> str = JSUtils::ToString(cx, args[0]);

    if (str.IsEmpty()) {
        delete path;
        return nullptr;
    }

    JSAutoByteString data(cx, str);

    if (data.ptr()) {
        std::optional<SkPath> parsed = SkParsePath::FromSVGString(data.ptr());

        if (parsed) {
            path->m_Builder = *parsed;
        }
    }

    return path;
}

v8::Local<v8::Object> JSPath2D::CreatePath(v8::Isolate *cx, const SkPath &path)
{
    return ClassMapper<JSPath2D>::CreateObject(cx, new JSPath2D(path));
}

const SkPath &JSPath2D::path()
{
    if (!m_Path) {
        m_Path = m_Builder.snapshot();
    }

    return *m_Path;
}

bool JSPath2D::ParseFillRule(v8::Isolate *cx,
                             v8::Local<v8::Value> value,
                             SkPathFillType *rule)
{
    *rule = SkPathFillType::kWinding;

    if (value->IsUndefined()) {
        return true;
    }

    v8::Local<v8::String> str = JSUtils::ToString(cx, value);

    if (str.IsEmpty()) {
        return false;
    }

    JSAutoByteString cstr(cx, str);

    if (cstr.ptr() && strcmp(cstr.ptr(), "nonzero") == 0) {
        return true;
    }

    if (cstr.ptr() && strcmp(cstr.ptr(), "evenodd") == 0) {
        *rule = SkPathFillType::kEvenOdd;
        return true;
    }

    JSUtils::ReportError(cx, "The fill rule is \"nonzero\" or \"evenodd\"");

    return false;
}

void JSPath2D::ensureSubpath(SkPoint pt)
{
    if (m_Builder.isEmpty()) {
        m_Builder.moveTo(pt);
    }
}

void JSPath2D::extendWith(const SkPath &arc)
{
    m_Builder.addPath(arc, SkPath::kExtend_AddPathMode);
    this->changed();
}

void JSPath2D::JS_moveTo(double x, double y)
{
    if (!AllFinite({ x, y })) {
        return;
    }

    m_Builder.moveTo(x, y);
    this->changed();
}

void JSPath2D::JS_lineTo(double x, double y)
{
    if (!AllFinite({ x, y })) {
        return;
    }

    if (m_Builder.isEmpty()) {
        m_Builder.moveTo(x, y);
    } else {
        m_Builder.lineTo(x, y);
    }
    this->changed();
}

void JSPath2D::JS_quadraticCurveTo(double cpx, double cpy, double x, double y)
{
    if (!AllFinite({ cpx, cpy, x, y })) {
        return;
    }

    this->ensureSubpath(SkPoint::Make(cpx, cpy));
    m_Builder.quadTo(cpx, cpy, x, y);
    this->changed();
}

void JSPath2D::JS_bezierCurveTo(
    double cp1x, double cp1y, double cp2x, double cp2y, double x, double y)
{
    if (!AllFinite({ cp1x, cp1y, cp2x, cp2y, x, y })) {
        return;
    }

    this->ensureSubpath(SkPoint::Make(cp1x, cp1y));
    m_Builder.cubicTo(cp1x, cp1y, cp2x, cp2y, x, y);
    this->changed();
}

bool JSPath2D::JS_arc(v8::Isolate *cx, JSCallArgs &args)
{
    double x, y, r, start, end;
    bool ccw = false;

    if (!ConvertArgs(cx, args, 5, &x, &y, &r, &start, &end, &ccw)) {
        return false;
    }

    if (!AllFinite({ x, y, r, start, end })) {
        return true;
    }

    if (r < 0) {
        JSUtils::ReportError(cx, "arc() : the radius is negative");
        return false;
    }

    this->extendWith(Graphics::SkiaContext::EllipseArc(x, y, r, r, 0, start, end, ccw));

    return true;
}

bool JSPath2D::JS_ellipse(v8::Isolate *cx, JSCallArgs &args)
{
    double x, y, rx, ry, rotation, start, end;
    bool ccw = false;

    if (!ConvertArgs(cx, args, 7, &x, &y, &rx, &ry, &rotation, &start, &end,
                     &ccw)) {
        return false;
    }

    if (!AllFinite({ x, y, rx, ry, rotation, start, end })) {
        return true;
    }

    if (rx < 0 || ry < 0) {
        JSUtils::ReportError(cx, "ellipse() : a radius is negative");
        return false;
    }

    this->extendWith(Graphics::SkiaContext::EllipseArc(x, y, rx, ry, rotation, start, end, ccw));

    return true;
}

bool JSPath2D::JS_arcTo(v8::Isolate *cx, JSCallArgs &args)
{
    double x1, y1, x2, y2, r;

    if (!ConvertArgs(cx, args, 5, &x1, &y1, &x2, &y2, &r)) {
        return false;
    }

    if (!AllFinite({ x1, y1, x2, y2, r })) {
        return true;
    }

    if (r < 0) {
        JSUtils::ReportError(cx, "arcTo() : the radius is negative");
        return false;
    }

    SkPoint p1 = SkPoint::Make(x1, y1);

    if (m_Builder.isEmpty()) {
        m_Builder.moveTo(p1);
    }

    /* Skia's arcTo() is the one of the canvas : a line when it can't be an arc */
    m_Builder.arcTo(p1, SkPoint::Make(x2, y2), r);
    this->changed();

    return true;
}

void JSPath2D::JS_rect(double x, double y, double width, double height)
{
    if (!AllFinite({ x, y, width, height })) {
        return;
    }

    /* As the specification says, which keeps the direction of negative sizes */
    m_Builder.moveTo(x, y);
    m_Builder.lineTo(x + width, y);
    m_Builder.lineTo(x + width, y + height);
    m_Builder.lineTo(x, y + height);
    m_Builder.close();
    m_Builder.moveTo(x, y);
    this->changed();
}

bool JSPath2D::JS_roundRect(v8::Isolate *cx, JSCallArgs &args)
{
    double x, y, width, height;
    SkVector radii[4];

    if (!ConvertArgs(cx, args, 4, &x, &y, &width, &height)) {
        return false;
    }

    if (!ReadRadii(cx, args.get(4), radii)) {
        /* Not finite : nothing is added */
        return !JSUtils::IsExceptionPending(cx);
    }

    if (!AllFinite({ x, y, width, height })) {
        return true;
    }

    /* A negative size flips the rectangle, and its corners with it */
    if (width < 0) {
        x += width;
        width = -width;
        std::swap(radii[0], radii[1]);
        std::swap(radii[2], radii[3]);
    }
    if (height < 0) {
        y += height;
        height = -height;
        std::swap(radii[0], radii[3]);
        std::swap(radii[1], radii[2]);
    }

    SkRRect rrect;
    /* Skia : upper left, upper right, lower right, lower left (as CSS) */
    rrect.setRectRadii(SkRect::MakeXYWH(x, y, width, height), radii);

    m_Builder.addRRect(rrect);
    m_Builder.moveTo(x, y);
    this->changed();

    return true;
}

void JSPath2D::JS_closePath()
{
    if (m_Builder.isEmpty()) {
        return;
    }

    m_Builder.close();
    this->changed();
}

bool JSPath2D::JS_addPath(v8::Isolate *cx, JSCallArgs &args)
{
    JSPath2D *other = args[0]->IsObject()
                          ? JSPath2D::GetInstance(args[0].As<v8::Object>())
                          : nullptr;
    SkMatrix matrix;

    if (!other) {
        JSUtils::ReportError(cx, "addPath() takes a Path2D");
        return false;
    }

    if (!ReadMatrix(cx, args.get(1), &matrix)) {
        return false;
    }

    /* A copy : |other| can be this path */
    SkPath src = other->path();

    m_Builder.addPath(src, matrix);
    this->changed();

    return true;
}

v8::Local<v8::Object> JSPath2D::JS_op(v8::Isolate *cx, JSPath2D &other, v8::Local<v8::String> op)
{
    static const struct
    {
        const char *name;
        SkPathOp op;
    } ops[] = { { "union", kUnion_SkPathOp },
                { "intersect", kIntersect_SkPathOp },
                { "difference", kDifference_SkPathOp },
                { "xor", kXOR_SkPathOp },
                { "reverseDifference", kReverseDifference_SkPathOp } };

    JSAutoByteString name(cx, op);

    for (const auto &entry : ops) {
        if (!name.ptr() || strcmp(name.ptr(), entry.name) != 0) {
            continue;
        }

        std::optional<SkPath> result = Op(this->path(), other.path(), entry.op);

        if (!result) {
            /* Pathops can fail on degenerate input : nothing rather than an exception */
            return CreatePath(cx, SkPath());
        }

        /* Pathops gives even-odd paths : the default rule of fill() is nonzero */
        std::optional<SkPath> winding = AsWinding(*result);

        return CreatePath(cx, winding ? *winding : *result);
    }

    JSUtils::ReportError(cx,
        "op() : the operation is union, intersect, difference, xor or reverseDifference");

    return v8::Local<v8::Object>();
}

v8::Local<v8::Object> JSPath2D::JS_simplify(v8::Isolate *cx)
{
    std::optional<SkPath> result = Simplify(this->path());

    if (!result) {
        return CreatePath(cx, this->path());
    }

    std::optional<SkPath> winding = AsWinding(*result);

    return CreatePath(cx, winding ? *winding : *result);
}

v8::Local<v8::Object> JSPath2D::JS_getBounds(v8::Isolate *cx)
{
    /* The shape, not its control points */
    SkRect bounds = this->path().computeTightBounds();
    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);

    if (obj.IsEmpty() || !DefineNumber(cx, obj, "x", bounds.left())
        || !DefineNumber(cx, obj, "y", bounds.top())
        || !DefineNumber(cx, obj, "width", bounds.width())
        || !DefineNumber(cx, obj, "height", bounds.height())
        || !DefineNumber(cx, obj, "left", bounds.left())
        || !DefineNumber(cx, obj, "top", bounds.top())
        || !DefineNumber(cx, obj, "right", bounds.right())
        || !DefineNumber(cx, obj, "bottom", bounds.bottom())) {
        return v8::Local<v8::Object>();
    }

    return obj;
}

bool JSPath2D::JS_isPointInPath(v8::Isolate *cx, JSCallArgs &args)
{
    double x, y;
    SkPathFillType rule;

    if (!ConvertArgs(cx, args, 2, &x, &y)) {
        return false;
    }

    if (!ParseFillRule(cx, args.get(2), &rule)) {
        return false;
    }

    args.rval().setBoolean(
        this->path().makeFillType(rule).contains(SkPoint::Make(x, y)));

    return true;
}

bool JSPath2D::JS_isPointInStroke(double x,
                                  double y,
                                  std::optional<double> width)
{
    SkPaint paint;

    paint.setStyle(SkPaint::kStroke_Style);
    paint.setStrokeWidth(width.value_or(1));

    SkPath outline = skpathutils::FillPathWithPaint(this->path(), paint);

    return outline.contains(SkPoint::Make(x, y));
}

bool JSPath2D::JS_stroked(v8::Isolate *cx, JSCallArgs &args)
{
    double width, miterLimit = 10;
    v8::Local<v8::String> join, cap;

    if (!ConvertArgs(cx, args, 1, &width, &join, &cap, &miterLimit)) {
        return false;
    }

    SkPaint paint;
    paint.setStyle(SkPaint::kStroke_Style);
    paint.setStrokeWidth(std::isfinite(width) && width > 0 ? width : 1);
    paint.setStrokeMiter(std::isfinite(miterLimit) ? miterLimit : 10);

    if (!join.IsEmpty()) {
        JSAutoByteString str(cx, join);
        if (str.ptr() && strcmp(str.ptr(), "round") == 0) {
            paint.setStrokeJoin(SkPaint::kRound_Join);
        } else if (str.ptr() && strcmp(str.ptr(), "bevel") == 0) {
            paint.setStrokeJoin(SkPaint::kBevel_Join);
        }
    }
    if (!cap.IsEmpty()) {
        JSAutoByteString str(cx, cap);
        if (str.ptr() && strcmp(str.ptr(), "round") == 0) {
            paint.setStrokeCap(SkPaint::kRound_Cap);
        } else if (str.ptr() && strcmp(str.ptr(), "square") == 0) {
            paint.setStrokeCap(SkPaint::kSquare_Cap);
        }
    }

    SkPath outline = skpathutils::FillPathWithPaint(this->path(), paint);

    /* The outline overlaps itself (joins, loops) : one area, nonzero */
    std::optional<SkPath> simple = Simplify(outline);
    std::optional<SkPath> winding = simple ? AsWinding(*simple) : std::nullopt;

    v8::Local<v8::Object> obj = CreatePath(cx, winding ? *winding : (simple ? *simple : outline));
    if (obj.IsEmpty()) {
        return false;
    }
    args.rval().setObject(obj);

    return true;
}

void JSPath2D::measure()
{
    if (m_Measured) {
        return;
    }

    SkContourMeasureIter iter(this->path(), false);

    m_Contours.clear();
    m_Length = 0;

    while (sk_sp<SkContourMeasure> contour = iter.next()) {
        m_Length += contour->length();
        m_Contours.push_back(std::move(contour));
    }

    m_Measured = true;
}

double JSPath2D::JS_getLength()
{
    this->measure();

    return m_Length;
}

const SkContourMeasure *JSPath2D::contourAt(double distance, float *along)
{
    this->measure();

    if (m_Contours.empty()) {
        return nullptr;
    }

    distance = std::isnan(distance) ? 0 : std::clamp(distance, 0.0, m_Length);

    for (const sk_sp<SkContourMeasure> &contour : m_Contours) {
        if (distance <= contour->length()) {
            *along = distance;
            return contour.get();
        }
        distance -= contour->length();
    }

    *along = m_Contours.back()->length();

    return m_Contours.back().get();
}

v8::Local<v8::Object> JSPath2D::JS_getPointAtLength(v8::Isolate *cx, double distance)
{
    float along;
    const SkContourMeasure *contour = this->contourAt(distance, &along);
    SkPoint pos = SkPoint::Make(0, 0);
    SkVector tan;

    if (!contour) {
        /* An empty path, or only points : the first one, as SVG does */
        if (this->path().countPoints()) {
            pos = this->path().getPoint(0);
        }
        return NewPoint(cx, pos);
    }

    if (!contour->getPosTan(along, &pos, &tan)) {
        pos = SkPoint::Make(0, 0);
    }

    return NewPoint(cx, pos);
}

v8::Local<v8::Object> JSPath2D::JS_getTangentAtLength(v8::Isolate *cx, double distance)
{
    float along;
    const SkContourMeasure *contour = this->contourAt(distance, &along);
    SkPoint pos;
    SkVector tan = SkVector::Make(1, 0);

    if (contour && !contour->getPosTan(along, &pos, &tan)) {
        tan = SkVector::Make(1, 0);
    }

    v8::Local<v8::Object> obj = NewPoint(cx, tan);

    if (obj.IsEmpty() || !DefineNumber(cx, obj, "angle", atan2(tan.y(), tan.x()))) {
        return v8::Local<v8::Object>();
    }

    return obj;
}

v8::Local<v8::Object> JSPath2D::JS_trimmed(v8::Isolate *cx, double start, double end)
{
    this->measure();

    if (std::isnan(start) || std::isnan(end) || m_Length == 0) {
        return CreatePath(cx, SkPath());
    }

    start = std::clamp(start, 0.0, 1.0) * m_Length;
    end   = std::clamp(end, 0.0, 1.0) * m_Length;

    SkPathBuilder out;

    auto segment = [&](double from, double to) {
        double offset = 0;

        for (const sk_sp<SkContourMeasure> &contour : m_Contours) {
            double len = contour->length();
            double a   = std::max(from, offset);
            double b   = std::min(to, offset + len);

            if (a < b) {
                (void)contour->getSegment(a - offset, b - offset, &out, true);
            }
            offset += len;
        }
    };

    if (start <= end) {
        segment(start, end);
    } else {
        /* Wraps around : from |start| to the end, then from the start to |end| */
        segment(start, m_Length);
        segment(0, end);
    }

    return CreatePath(cx, out.detach());
}

v8::Local<v8::String> JSPath2D::JS_toSVGString(v8::Isolate *cx)
{
    SkString str = SkParsePath::ToSVGString(this->path());

    return JSUtils::NewStringLatin1(cx, str.c_str(), str.size());
}

bool JSPath2D::JS_isInterpolatable(JSPath2D &other)
{
    return this->path().isInterpolatable(other.path());
}

v8::Local<v8::Object> JSPath2D::JS_interpolate(v8::Isolate *cx, JSPath2D &other, double t)
{
    SkPath out;

    /* Skia's weight is the one of this path */
    if (!this->path().interpolate(other.path(), 1 - t, &out)) {
        return v8::Local<v8::Object>();
    }

    return CreatePath(cx, out);
}

v8::Local<v8::Object> JSPath2D::JS_transformed(
    v8::Isolate *cx, double a, double b, double c, double d, double e, double f)
{
    SkMatrix matrix;

    matrix.setAll(a, c, e, b, d, f, 0, 0, 1);

    return CreatePath(cx, this->path().makeTransform(matrix));
}

bool JSPath2D::JS_isEmpty()
{
    return m_Builder.isEmpty();
}

// {{{ Polygons & triangles

/*
    The number of lines for a curve whose control points deviate by |dd| from
    a line, so that the lines stay within |tolerance| (Wang's formula)
*/
static int SegmentsFor(float dd, float k, float tolerance)
{
    float n = ceilf(sqrtf(k * dd / tolerance));

    return std::clamp(static_cast<int>(std::isfinite(n) ? n : 1), 1, 256);
}

static SkPath FlattenPath(const SkPath &path, float tolerance)
{
    SkPathBuilder out(path.getFillType());
    SkPathIter iter = path.iter();

    auto quad = [&](const SkPoint *p) {
        int n = SegmentsFor((p[0] - p[1] * 2 + p[2]).length(), 0.25f, tolerance);
        for (int i = 1; i <= n; i++) {
            float t = static_cast<float>(i) / n, u = 1 - t;
            out.lineTo(p[0] * (u * u) + p[1] * (2 * u * t) + p[2] * (t * t));
        }
    };

    while (std::optional<SkPathIter::Rec> rec = iter.next()) {
        const SkPoint *p = rec->fPoints.data();

        switch (rec->fVerb) {
            case SkPathVerb::kMove:
                out.moveTo(p[0]);
                break;
            case SkPathVerb::kLine:
                out.lineTo(p[1]);
                break;
            case SkPathVerb::kQuad:
                quad(p);
                break;
            case SkPathVerb::kConic: {
                SkAutoConicToQuads quadder;
                const SkPoint *quads = quadder.computeQuads(p, rec->fConicWeight, tolerance);
                for (int i = 0; quads && i < quadder.countQuads(); i++) {
                    quad(quads + i * 2);
                }
            } break;
            case SkPathVerb::kCubic: {
                float dd = std::max((p[0] - p[1] * 2 + p[2]).length(), (p[1] - p[2] * 2 + p[3]).length());
                int n = SegmentsFor(dd, 0.75f, tolerance);
                for (int i = 1; i <= n; i++) {
                    float t = static_cast<float>(i) / n, u = 1 - t;
                    out.lineTo(p[0] * (u * u * u) + p[1] * (3 * u * u * t) + p[2] * (3 * u * t * t)
                               + p[3] * (t * t * t));
                }
            } break;
            case SkPathVerb::kClose:
                out.close();
                break;
        }
    }

    return out.detach();
}

/* Twice the signed area : positive for a contour clockwise on screen (y down) */
static double SignedArea(const SkPoint *pts, size_t count)
{
    double area = 0;

    for (size_t i = 0, j = count - 1; i < count; j = i++) {
        area += static_cast<double>(pts[j].fX) * pts[i].fY - static_cast<double>(pts[i].fX) * pts[j].fY;
    }

    return area;
}

static bool InPolygon(const SkPoint *pts, size_t count, SkPoint p)
{
    bool in = false;

    for (size_t i = 0, j = count - 1; i < count; j = i++) {
        if ((pts[i].fY > p.fY) != (pts[j].fY > p.fY)
            && p.fX < (pts[j].fX - pts[i].fX) * (p.fY - pts[i].fY) / (pts[j].fY - pts[i].fY) + pts[i].fX) {
            in = !in;
        }
    }

    return in;
}

/* The vertices given by the triangulator, kept in memory */
class CpuVertices : public GrEagerVertexAllocator
{
public:
    void *lock(size_t stride, int eagerCount) override
    {
        m_Stride = stride;
        m_Data.resize(stride * eagerCount);
        return m_Data.data();
    }
    void unlock(int actualCount) override
    {
        m_Data.resize(m_Stride * actualCount);
    }
    const SkPoint *points() const
    {
        return reinterpret_cast<const SkPoint *>(m_Data.data());
    }
    size_t count() const
    {
        return m_Stride ? m_Data.size() / m_Stride : 0;
    }

private:
    std::vector<uint8_t> m_Data;
    size_t m_Stride = 0;
};

template <typename T>
static v8::Local<v8::Object> NewTypedArray(v8::Isolate *cx, const std::vector<T> &values)
{
    static_assert(std::is_same_v<T, float> || std::is_same_v<T, uint32_t>);
    v8::Local<v8::ArrayBuffer> buffer = v8::ArrayBuffer::New(cx, values.size() * sizeof(T));
    v8::Local<v8::Object> array;

    if constexpr (std::is_same_v<T, float>) {
        array = v8::Float32Array::New(buffer, 0, values.size());
    } else {
        array = v8::Uint32Array::New(buffer, 0, values.size());
    }

    if (array.IsEmpty()) {
        return v8::Local<v8::Object>();
    }

    void *data = JSUtils::ViewData(array);
    if (!values.empty()) {
        memcpy(data, values.data(), values.size() * sizeof(T));
    }

    return array;
}

v8::Local<v8::Object> JSPath2D::JS_flattened(v8::Isolate *cx, std::optional<double> tolerance)
{
    float tol = tolerance.value_or(0.25);

    if (!(tol > 0.001f)) {
        tol = 0.001f;
    }

    return CreatePath(cx, FlattenPath(this->path(), tol));
}

v8::Local<v8::Object> JSPath2D::JS_tessellate(v8::Isolate *cx, std::optional<double> tolerance)
{
    float tol = tolerance.value_or(0.25);

    if (!(tol > 0.001f)) {
        tol = 0.001f;
    }

    /* Lines, then the same area without overlap nor self-intersection */
    SkPath flat = FlattenPath(this->path(), tol);
    std::optional<SkPath> simple = Simplify(flat);
    SkPath shape = simple ? *simple : flat;

    /* The contours */
    std::vector<SkPoint> points;
    std::vector<uint32_t> contours;
    SkPathIter iter = shape.iter();
    size_t start = 0;

    auto endContour = [&]() {
        /* Without the point that closes it, nor repeated points */
        size_t count = points.size() - start;
        if (count > 1 && points.back() == points[start]) {
            points.pop_back();
            count--;
        }
        if (count < 3) {
            points.resize(start);
        } else {
            contours.push_back(start);
            contours.push_back(count);
        }
        start = points.size();
    };

    while (std::optional<SkPathIter::Rec> rec = iter.next()) {
        const SkPoint *p = rec->fPoints.data();

        switch (rec->fVerb) {
            case SkPathVerb::kMove:
                endContour();
                points.push_back(p[0]);
                break;
            case SkPathVerb::kLine:
                if (points.size() == start || points.back() != p[1]) {
                    points.push_back(p[1]);
                }
                break;
            case SkPathVerb::kClose:
                break;
            default:
                /* Simplify() of lines only gives lines */
                break;
        }
    }
    endContour();

    /* Fill on the right : clockwise on screen for the outer ones, the holes the other way */
    size_t contourCount = contours.size() / 2;

    for (size_t c = 0; c < contourCount; c++) {
        SkPoint *pts  = points.data() + contours[c * 2];
        size_t count  = contours[c * 2 + 1];
        int depth     = 0;
        /* A point inside, next to the middle of the first edge */
        SkPoint mid   = (pts[0] + pts[1]) * 0.5f;

        for (size_t o = 0; o < contourCount; o++) {
            if (o != c && InPolygon(points.data() + contours[o * 2], contours[o * 2 + 1], mid)) {
                depth++;
            }
        }
        bool hole = depth % 2 == 1;
        if ((SignedArea(pts, count) > 0) == hole) {
            std::reverse(pts, pts + count);
        }
    }

    /* The triangles of the same lines, as indices of the points */
    std::vector<uint32_t> indices;
    CpuVertices vertices;
    bool isLinear;
    int vertexCount = 0;

    if (!shape.isEmpty()
        && GrTriangulator::PathToTriangles(shape, tol, shape.getBounds(), &vertices, &isLinear,
                                           &vertexCount)) {
        std::unordered_map<uint64_t, uint32_t> byPosition;
        auto key = [](SkPoint p) {
            uint32_t x, y;
            memcpy(&x, &p.fX, 4);
            memcpy(&y, &p.fY, 4);
            return (static_cast<uint64_t>(x) << 32) | y;
        };
        for (size_t i = 0; i < points.size(); i++) {
            byPosition.emplace(key(points[i]), static_cast<uint32_t>(i));
        }

        const SkPoint *tri = vertices.points();
        size_t count       = std::min<size_t>(vertices.count(), vertexCount);

        for (size_t i = 0; i + 2 < count; i += 3) {
            uint32_t idx[3];
            for (int k = 0; k < 3; k++) {
                auto found = byPosition.find(key(tri[i + k]));
                if (found == byPosition.end()) {
                    /* A vertex of the triangulator only (it shouldn't happen) */
                    idx[k] = static_cast<uint32_t>(points.size());
                    byPosition.emplace(key(tri[i + k]), idx[k]);
                    points.push_back(tri[i + k]);
                } else {
                    idx[k] = found->second;
                }
            }
            SkPoint t[3] = { points[idx[0]], points[idx[1]], points[idx[2]] };
            double area = SignedArea(t, 3);
            if (area == 0) {
                continue;
            }
            if (area < 0) {
                std::swap(idx[1], idx[2]);
            }
            indices.insert(indices.end(), idx, idx + 3);
        }
    }

    std::vector<float> coords;
    coords.reserve(points.size() * 2);
    for (const SkPoint &p : points) {
        coords.push_back(p.fX);
        coords.push_back(p.fY);
    }

    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
    v8::Local<v8::Object> arr;
    v8::Local<v8::Value> val;

    if (obj.IsEmpty()) {
        return v8::Local<v8::Object>();
    }

    arr = NewTypedArray(cx, coords);
    val = JSUtils::ObjectOrNullValue(cx, arr);
    if (arr.IsEmpty() || !JSUtils::DefineProperty(cx, obj, "points", val, JSPROP_ENUMERATE)) {
        return v8::Local<v8::Object>();
    }
    arr = NewTypedArray(cx, contours);
    val = JSUtils::ObjectOrNullValue(cx, arr);
    if (arr.IsEmpty() || !JSUtils::DefineProperty(cx, obj, "contours", val, JSPROP_ENUMERATE)) {
        return v8::Local<v8::Object>();
    }
    arr = NewTypedArray(cx, indices);
    val = JSUtils::ObjectOrNullValue(cx, arr);
    if (arr.IsEmpty() || !JSUtils::DefineProperty(cx, obj, "indices", val, JSPROP_ENUMERATE)) {
        return v8::Local<v8::Object>();
    }

    return obj;
}
// }}}

JSFunctionSpec *JSPath2D::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN_TYPED(JSPath2D, moveTo),
        CLASSMAPPER_FN_TYPED(JSPath2D, lineTo),
        CLASSMAPPER_FN_TYPED(JSPath2D, quadraticCurveTo),
        CLASSMAPPER_FN_TYPED(JSPath2D, bezierCurveTo),
        CLASSMAPPER_FN(JSPath2D, arc, 5),
        CLASSMAPPER_FN(JSPath2D, arcTo, 5),
        CLASSMAPPER_FN(JSPath2D, ellipse, 7),
        CLASSMAPPER_FN_TYPED(JSPath2D, rect),
        CLASSMAPPER_FN(JSPath2D, roundRect, 4),
        CLASSMAPPER_FN_TYPED(JSPath2D, closePath),
        CLASSMAPPER_FN(JSPath2D, addPath, 1),
        CLASSMAPPER_FN_TYPED(JSPath2D, op),
        CLASSMAPPER_FN_TYPED(JSPath2D, simplify),
        CLASSMAPPER_FN_TYPED(JSPath2D, getBounds),
        CLASSMAPPER_FN(JSPath2D, isPointInPath, 2),
        CLASSMAPPER_FN_TYPED(JSPath2D, isPointInStroke),
        CLASSMAPPER_FN_TYPED(JSPath2D, getLength),
        CLASSMAPPER_FN_TYPED(JSPath2D, getPointAtLength),
        CLASSMAPPER_FN_TYPED(JSPath2D, getTangentAtLength),
        CLASSMAPPER_FN_TYPED(JSPath2D, trimmed),
        CLASSMAPPER_FN_TYPED(JSPath2D, toSVGString),
        CLASSMAPPER_FN_TYPED(JSPath2D, isInterpolatable),
        CLASSMAPPER_FN_TYPED(JSPath2D, interpolate),
        CLASSMAPPER_FN_TYPED(JSPath2D, transformed),
        CLASSMAPPER_FN_TYPED(JSPath2D, isEmpty),
        CLASSMAPPER_FN(JSPath2D, stroked, 1),
        CLASSMAPPER_FN_TYPED(JSPath2D, flattened),
        CLASSMAPPER_FN_TYPED(JSPath2D, tessellate),
        JS_FS_END
    };

    return funcs;
}

void JSPath2D::RegisterObject(v8::Isolate *cx)
{
    JSPath2D::ExposeClass(cx, "Path2D");
}
// }}}

// {{{ Canvas2DContext : the methods that take a Path2D
/*
    fill([path], [rule]), clip([path], [rule]), stroke([path]),
    isPointInPath([path], x, y, [rule]), isPointInStroke([path], x, y).
    Without path, the current path (built in the pixels of the surface).
*/
static bool GetPathArg(v8::Isolate *cx, JSCallArgs &args, JSPath2D **path)
{
    *path = nullptr;

    if (args.length() == 0 || !args[0]->IsObject()) {
        return true;
    }

    *path = JSPath2D::GetInstance(args[0].As<v8::Object>());

    if (!*path) {
        JSUtils::ReportError(cx, "Invalid argument : a Path2D was expected");
        return false;
    }

    return true;
}

bool Canvas2DContext::JS_fill(v8::Isolate *cx, JSCallArgs &args)
{
    JSPath2D *path;
    SkPathFillType rule;

    if (!GetPathArg(cx, args, &path)
        || !JSPath2D::ParseFillRule(cx, args.get(path ? 1 : 0), &rule)) {
        return false;
    }

    if (path) {
        m_Skia->fillPath(path->path().makeFillType(rule));
    } else {
        if (m_Skia->m_CurrentPath) {
            m_Skia->m_CurrentPath->setFillType(rule);
        }
        m_Skia->fill();
    }

    return true;
}

bool Canvas2DContext::JS_stroke(v8::Isolate *cx, JSCallArgs &args)
{
    JSPath2D *path;

    if (!GetPathArg(cx, args, &path)) {
        return false;
    }

    if (path) {
        m_Skia->strokePath(path->path());
    } else {
        m_Skia->stroke();
    }

    return true;
}

bool Canvas2DContext::JS_clip(v8::Isolate *cx, JSCallArgs &args)
{
    JSPath2D *path;
    SkPathFillType rule;

    if (!GetPathArg(cx, args, &path)
        || !JSPath2D::ParseFillRule(cx, args.get(path ? 1 : 0), &rule)) {
        return false;
    }

    if (path) {
        m_Skia->clipPath(path->path().makeFillType(rule));
    } else {
        if (m_Skia->m_CurrentPath) {
            m_Skia->m_CurrentPath->setFillType(rule);
        }
        m_Skia->clip();
    }

    return true;
}

bool Canvas2DContext::JS_isPointInPath(v8::Isolate *cx, JSCallArgs &args)
{
    JSPath2D *path;
    SkPathFillType rule;
    double x, y;

    if (!GetPathArg(cx, args, &path)) {
        return false;
    }

    unsigned first = path ? 1 : 0;

    if (args.length() < first + 2) {
        JSUtils::ReportError(cx, "isPointInPath() : x and y are missing");
        return false;
    }

    if (!JSUtils::ToNumber(cx, args[first], &x)
        || !JSUtils::ToNumber(cx, args[first + 1], &y)
        || !JSPath2D::ParseFillRule(cx, args.get(first + 2), &rule)) {
        return false;
    }

    if (path) {
        args.rval().setBoolean(
            m_Skia->pathContains(path->path().makeFillType(rule), x, y));
    } else {
        if (m_Skia->m_CurrentPath) {
            m_Skia->m_CurrentPath->setFillType(rule);
        }
        args.rval().setBoolean(m_Skia->SkPathContainsPoint(x, y));
    }

    return true;
}

bool Canvas2DContext::JS_isPointInStroke(v8::Isolate *cx, JSCallArgs &args)
{
    JSPath2D *path;
    double x, y;

    if (!GetPathArg(cx, args, &path)) {
        return false;
    }

    unsigned first = path ? 1 : 0;

    if (args.length() < first + 2) {
        JSUtils::ReportError(cx, "isPointInStroke() : x and y are missing");
        return false;
    }

    if (!JSUtils::ToNumber(cx, args[first], &x)
        || !JSUtils::ToNumber(cx, args[first + 1], &y)) {
        return false;
    }

    if (path) {
        args.rval().setBoolean(m_Skia->strokeContains(path->path(), x, y));
        return true;
    }

    if (!m_Skia->m_CurrentPath) {
        args.rval().setBoolean(false);
        return true;
    }

    /* The current path is in the pixels of the surface, as stroke() draws it */
    SkPaint paint(m_Skia->m_State->m_PaintStroke);
    float ratio = Interface::SystemInterface::GetInstance()->backingStorePixelRatio();

    paint.setStrokeWidth(ratio * paint.getStrokeWidth());

    SkPath outline = skpathutils::FillPathWithPaint(
        m_Skia->m_CurrentPath->snapshot(), paint);

    args.rval().setBoolean(outline.contains(SkPoint::Make(x, y)));

    return true;
}
// }}}

} // namespace Binding
} // namespace Nidium
