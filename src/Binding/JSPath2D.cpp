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
#include "js/experimental/TypedData.h"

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
static constexpr double kPi = 3.14159265358979323846;

static bool DefineNumber(JSContext *cx,
                         JS::HandleObject obj,
                         const char *name,
                         double value)
{
    JS::RootedValue val(cx, JS::NumberValue(value));

    return JS_DefineProperty(cx, obj, name, val, JSPROP_ENUMERATE);
}

static JSObject *NewPoint(JSContext *cx, SkPoint pt)
{
    JS::RootedObject obj(cx, JS_NewPlainObject(cx));

    if (!obj || !DefineNumber(cx, obj, "x", pt.x())
        || !DefineNumber(cx, obj, "y", pt.y())) {
        return nullptr;
    }

    return obj;
}

/*
    A 2D matrix : [a, b, c, d, e, f] or { a, b, c, d, e, f } (a DOMMatrix),
    as setTransform() takes them. Undefined is the identity.
*/
static bool ReadMatrix(JSContext *cx, JS::HandleValue value, SkMatrix *out)
{
    double m[6] = { 1, 0, 0, 1, 0, 0 };

    *out = SkMatrix::I();

    if (value.isNullOrUndefined()) {
        return true;
    }

    if (!value.isObject()) {
        JS_ReportErrorUTF8(cx, "A matrix is an array of 6 numbers or an object {a, b, c, d, e, f}");
        return false;
    }

    JS::RootedObject obj(cx, &value.toObject());
    bool isArray = false;

    if (!JS::IsArrayObject(cx, obj, &isArray)) {
        return false;
    }

    static const char *names[] = { "a", "b", "c", "d", "e", "f" };

    for (int i = 0; i < 6; i++) {
        JS::RootedValue v(cx);
        bool ok = isArray ? JS_GetElement(cx, obj, i, &v)
                          : JS_GetProperty(cx, obj, names[i], &v);

        if (!ok) {
            return false;
        }

        if (v.isUndefined()) {
            continue;
        }

        if (!JS::ToNumber(cx, v, &m[i])) {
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
    The arc of the ellipse of the canvas API (radians), as a path of its own
    starting with a moveTo() : the caller joins it to the current point.
*/
static SkPath EllipseArc(double x,
                         double y,
                         double rx,
                         double ry,
                         double rotation,
                         double start,
                         double end,
                         bool ccw)
{
    const double tau = 2 * kPi;
    double sweep;

    if (!ccw && end - start >= tau) {
        sweep = tau;
    } else if (ccw && start - end >= tau) {
        sweep = -tau;
    } else if (!ccw) {
        sweep = fmod(end - start, tau);
        if (sweep < 0) {
            sweep += tau;
        }
    } else {
        sweep = fmod(start - end, tau);
        if (sweep < 0) {
            sweep += tau;
        }
        sweep = -sweep;
    }

    SkRect oval      = SkRect::MakeLTRB(-rx, -ry, rx, ry);
    double startDeg  = start * 180 / kPi;
    double sweepDeg  = sweep * 180 / kPi;
    SkPathBuilder arc;

    if (sweep == 0) {
        arc.moveTo(rx * cos(start), ry * sin(start));
    } else if (fabs(sweepDeg) >= 360) {
        /* Skia draws nothing for a sweep of 360 degrees : two halves */
        arc.arcTo(oval, startDeg, sweepDeg / 2, true);
        arc.arcTo(oval, startDeg + sweepDeg / 2, sweepDeg / 2, false);
    } else {
        arc.arcTo(oval, startDeg, sweepDeg, true);
    }

    SkMatrix matrix = SkMatrix::Translate(x, y);
    matrix.preRotate(rotation * 180 / kPi);

    return arc.detach(&matrix);
}

/*
    The radii of roundRect() : a number, or an array of 1 to 4 numbers or
    {x, y} objects, in the order of CSS (top left, top right, bottom right,
    bottom left).
*/
static bool ReadRadii(JSContext *cx, JS::HandleValue value, SkVector radii[4])
{
    std::vector<SkVector> list;

    auto readOne = [&](JS::HandleValue v) -> bool {
        if (v.isObject()) {
            JS::RootedObject obj(cx, &v.toObject());
            JS::RootedValue rx(cx), ry(cx);
            double x = 0, y = 0;

            if (!JS_GetProperty(cx, obj, "x", &rx)
                || !JS_GetProperty(cx, obj, "y", &ry)
                || !JS::ToNumber(cx, rx, &x) || !JS::ToNumber(cx, ry, &y)) {
                return false;
            }
            list.push_back({ (float)x, (float)y });
        } else {
            double r = 0;

            if (!JS::ToNumber(cx, v, &r)) {
                return false;
            }
            list.push_back({ (float)r, (float)r });
        }

        return true;
    };

    bool isArray = false;

    if (value.isUndefined()) {
        list.push_back({ 0, 0 });
    } else if (value.isObject()) {
        JS::RootedObject obj(cx, &value.toObject());

        if (!JS::IsArrayObject(cx, obj, &isArray)) {
            return false;
        }

        if (isArray) {
            uint32_t len = 0;

            if (!JS::GetArrayLength(cx, obj, &len)) {
                return false;
            }

            if (len < 1 || len > 4) {
                JS_ReportErrorUTF8(cx, "roundRect() takes 1 to 4 radii");
                return false;
            }

            for (uint32_t i = 0; i < len; i++) {
                JS::RootedValue v(cx);

                if (!JS_GetElement(cx, obj, i, &v) || !readOne(v)) {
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
            JS_ReportErrorUTF8(cx, "roundRect() : a radius is negative");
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
JSPath2D::Constructor(JSContext *cx, JS::CallArgs &args, JS::HandleObject obj)
{
    JSPath2D *path = new JSPath2D();

    if (args.length() == 0 || args[0].isNullOrUndefined()) {
        return path;
    }

    if (args[0].isObject()) {
        JSPath2D *other = JSPath2D::GetInstance(&args[0].toObject());

        if (other) {
            path->m_Builder = other->path();
            return path;
        }
    }

    /* The SVG syntax : an invalid string gives an empty path, as browsers do */
    JS::RootedString str(cx, JS::ToString(cx, args[0]));

    if (!str) {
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

JSObject *JSPath2D::CreatePath(JSContext *cx, const SkPath &path)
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

bool JSPath2D::ParseFillRule(JSContext *cx,
                             JS::HandleValue value,
                             SkPathFillType *rule)
{
    *rule = SkPathFillType::kWinding;

    if (value.isUndefined()) {
        return true;
    }

    JS::RootedString str(cx, JS::ToString(cx, value));

    if (!str) {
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

    JS_ReportErrorUTF8(cx, "The fill rule is \"nonzero\" or \"evenodd\"");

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

bool JSPath2D::JS_arc(JSContext *cx, JS::CallArgs &args)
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
        JS_ReportErrorUTF8(cx, "arc() : the radius is negative");
        return false;
    }

    this->extendWith(EllipseArc(x, y, r, r, 0, start, end, ccw));

    return true;
}

bool JSPath2D::JS_ellipse(JSContext *cx, JS::CallArgs &args)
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
        JS_ReportErrorUTF8(cx, "ellipse() : a radius is negative");
        return false;
    }

    this->extendWith(EllipseArc(x, y, rx, ry, rotation, start, end, ccw));

    return true;
}

bool JSPath2D::JS_arcTo(JSContext *cx, JS::CallArgs &args)
{
    double x1, y1, x2, y2, r;

    if (!ConvertArgs(cx, args, 5, &x1, &y1, &x2, &y2, &r)) {
        return false;
    }

    if (!AllFinite({ x1, y1, x2, y2, r })) {
        return true;
    }

    if (r < 0) {
        JS_ReportErrorUTF8(cx, "arcTo() : the radius is negative");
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

bool JSPath2D::JS_roundRect(JSContext *cx, JS::CallArgs &args)
{
    double x, y, width, height;
    SkVector radii[4];

    if (!ConvertArgs(cx, args, 4, &x, &y, &width, &height)) {
        return false;
    }

    if (!ReadRadii(cx, args.get(4), radii)) {
        /* Not finite : nothing is added */
        return !JS_IsExceptionPending(cx);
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

bool JSPath2D::JS_addPath(JSContext *cx, JS::CallArgs &args)
{
    JSPath2D *other = args[0].isObject()
                          ? JSPath2D::GetInstance(&args[0].toObject())
                          : nullptr;
    SkMatrix matrix;

    if (!other) {
        JS_ReportErrorUTF8(cx, "addPath() takes a Path2D");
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

JSObject *JSPath2D::JS_op(JSContext *cx, JSPath2D &other, JS::HandleString op)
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

    JS_ReportErrorUTF8(cx,
        "op() : the operation is union, intersect, difference, xor or reverseDifference");

    return nullptr;
}

JSObject *JSPath2D::JS_simplify(JSContext *cx)
{
    std::optional<SkPath> result = Simplify(this->path());

    if (!result) {
        return CreatePath(cx, this->path());
    }

    std::optional<SkPath> winding = AsWinding(*result);

    return CreatePath(cx, winding ? *winding : *result);
}

JSObject *JSPath2D::JS_getBounds(JSContext *cx)
{
    /* The shape, not its control points */
    SkRect bounds = this->path().computeTightBounds();
    JS::RootedObject obj(cx, JS_NewPlainObject(cx));

    if (!obj || !DefineNumber(cx, obj, "x", bounds.left())
        || !DefineNumber(cx, obj, "y", bounds.top())
        || !DefineNumber(cx, obj, "width", bounds.width())
        || !DefineNumber(cx, obj, "height", bounds.height())
        || !DefineNumber(cx, obj, "left", bounds.left())
        || !DefineNumber(cx, obj, "top", bounds.top())
        || !DefineNumber(cx, obj, "right", bounds.right())
        || !DefineNumber(cx, obj, "bottom", bounds.bottom())) {
        return nullptr;
    }

    return obj;
}

bool JSPath2D::JS_isPointInPath(JSContext *cx, JS::CallArgs &args)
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

bool JSPath2D::JS_stroked(JSContext *cx, JS::CallArgs &args)
{
    double width, miterLimit = 10;
    JS::RootedString join(cx), cap(cx);

    if (!ConvertArgs(cx, args, 1, &width, &join, &cap, &miterLimit)) {
        return false;
    }

    SkPaint paint;
    paint.setStyle(SkPaint::kStroke_Style);
    paint.setStrokeWidth(std::isfinite(width) && width > 0 ? width : 1);
    paint.setStrokeMiter(std::isfinite(miterLimit) ? miterLimit : 10);

    if (join) {
        JSAutoByteString str(cx, join);
        if (str.ptr() && strcmp(str.ptr(), "round") == 0) {
            paint.setStrokeJoin(SkPaint::kRound_Join);
        } else if (str.ptr() && strcmp(str.ptr(), "bevel") == 0) {
            paint.setStrokeJoin(SkPaint::kBevel_Join);
        }
    }
    if (cap) {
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

    JSObject *obj = CreatePath(cx, winding ? *winding : (simple ? *simple : outline));
    if (!obj) {
        return false;
    }
    args.rval().setObject(*obj);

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

JSObject *JSPath2D::JS_getPointAtLength(JSContext *cx, double distance)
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

JSObject *JSPath2D::JS_getTangentAtLength(JSContext *cx, double distance)
{
    float along;
    const SkContourMeasure *contour = this->contourAt(distance, &along);
    SkPoint pos;
    SkVector tan = SkVector::Make(1, 0);

    if (contour && !contour->getPosTan(along, &pos, &tan)) {
        tan = SkVector::Make(1, 0);
    }

    JS::RootedObject obj(cx, NewPoint(cx, tan));

    if (!obj || !DefineNumber(cx, obj, "angle", atan2(tan.y(), tan.x()))) {
        return nullptr;
    }

    return obj;
}

JSObject *JSPath2D::JS_trimmed(JSContext *cx, double start, double end)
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

JSString *JSPath2D::JS_toSVGString(JSContext *cx)
{
    SkString str = SkParsePath::ToSVGString(this->path());

    return JS_NewStringCopyN(cx, str.c_str(), str.size());
}

bool JSPath2D::JS_isInterpolatable(JSPath2D &other)
{
    return this->path().isInterpolatable(other.path());
}

JSObject *JSPath2D::JS_interpolate(JSContext *cx, JSPath2D &other, double t)
{
    SkPath out;

    /* Skia's weight is the one of this path */
    if (!this->path().interpolate(other.path(), 1 - t, &out)) {
        return nullptr;
    }

    return CreatePath(cx, out);
}

JSObject *JSPath2D::JS_transformed(
    JSContext *cx, double a, double b, double c, double d, double e, double f)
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
static JSObject *NewTypedArray(JSContext *cx, const std::vector<T> &values)
{
    static_assert(std::is_same_v<T, float> || std::is_same_v<T, uint32_t>);
    JS::RootedObject array(cx, std::is_same_v<T, float> ? JS_NewFloat32Array(cx, values.size())
                                                        : JS_NewUint32Array(cx, values.size()));

    if (!array) {
        return nullptr;
    }

    bool shared;
    JS::AutoCheckCannotGC nogc;
    void *data;

    if constexpr (std::is_same_v<T, float>) {
        data = JS_GetFloat32ArrayData(array, &shared, nogc);
    } else {
        data = JS_GetUint32ArrayData(array, &shared, nogc);
    }
    if (!values.empty()) {
        memcpy(data, values.data(), values.size() * sizeof(T));
    }

    return array;
}

JSObject *JSPath2D::JS_flattened(JSContext *cx, std::optional<double> tolerance)
{
    float tol = tolerance.value_or(0.25);

    if (!(tol > 0.001f)) {
        tol = 0.001f;
    }

    return CreatePath(cx, FlattenPath(this->path(), tol));
}

JSObject *JSPath2D::JS_tessellate(JSContext *cx, std::optional<double> tolerance)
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

    JS::RootedObject obj(cx, JS_NewPlainObject(cx));
    JS::RootedObject arr(cx);
    JS::RootedValue val(cx);

    if (!obj) {
        return nullptr;
    }

    arr = NewTypedArray(cx, coords);
    val.setObjectOrNull(arr);
    if (!arr || !JS_DefineProperty(cx, obj, "points", val, JSPROP_ENUMERATE)) {
        return nullptr;
    }
    arr = NewTypedArray(cx, contours);
    val.setObjectOrNull(arr);
    if (!arr || !JS_DefineProperty(cx, obj, "contours", val, JSPROP_ENUMERATE)) {
        return nullptr;
    }
    arr = NewTypedArray(cx, indices);
    val.setObjectOrNull(arr);
    if (!arr || !JS_DefineProperty(cx, obj, "indices", val, JSPROP_ENUMERATE)) {
        return nullptr;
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

void JSPath2D::RegisterObject(JSContext *cx)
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
static bool GetPathArg(JSContext *cx, JS::CallArgs &args, JSPath2D **path)
{
    *path = nullptr;

    if (args.length() == 0 || !args[0].isObject()) {
        return true;
    }

    *path = JSPath2D::GetInstance(&args[0].toObject());

    if (!*path) {
        JS_ReportErrorUTF8(cx, "Invalid argument : a Path2D was expected");
        return false;
    }

    return true;
}

bool Canvas2DContext::JS_fill(JSContext *cx, JS::CallArgs &args)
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

bool Canvas2DContext::JS_stroke(JSContext *cx, JS::CallArgs &args)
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

bool Canvas2DContext::JS_clip(JSContext *cx, JS::CallArgs &args)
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

bool Canvas2DContext::JS_isPointInPath(JSContext *cx, JS::CallArgs &args)
{
    JSPath2D *path;
    SkPathFillType rule;
    double x, y;

    if (!GetPathArg(cx, args, &path)) {
        return false;
    }

    unsigned first = path ? 1 : 0;

    if (args.length() < first + 2) {
        JS_ReportErrorUTF8(cx, "isPointInPath() : x and y are missing");
        return false;
    }

    if (!JS::ToNumber(cx, args[first], &x)
        || !JS::ToNumber(cx, args[first + 1], &y)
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

bool Canvas2DContext::JS_isPointInStroke(JSContext *cx, JS::CallArgs &args)
{
    JSPath2D *path;
    double x, y;

    if (!GetPathArg(cx, args, &path)) {
        return false;
    }

    unsigned first = path ? 1 : 0;

    if (args.length() < first + 2) {
        JS_ReportErrorUTF8(cx, "isPointInStroke() : x and y are missing");
        return false;
    }

    if (!JS::ToNumber(cx, args[first], &x)
        || !JS::ToNumber(cx, args[first + 1], &y)) {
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
