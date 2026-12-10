/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jspath2d_h__
#define binding_jspath2d_h__

#include <optional>
#include <vector>

#include "Binding/ClassMapper.h"

#include "include/core/SkContourMeasure.h"
#include "include/core/SkPath.h"
#include "include/core/SkPathBuilder.h"

namespace Nidium {
namespace Binding {

/*
    Path2D : a path of its own, in the coordinates of the application, given
    to CanvasRenderingContext2D (fill(), stroke(), clip(), isPointInPath()...).
    Besides the API of the browsers : the SVG syntax, boolean operations
    (Skia's pathops), measures along the path, trimming and interpolation.
    What makes a new path (op(), simplify(), trimmed()...) never changes this one.
*/
class JSPath2D : public ClassMapper<JSPath2D>
{
public:
    /* Small and frequent : not a reason to collect (NidiumJS::maybeGC()) */
    static constexpr bool kCountedForGC = false;
    JSPath2D() = default;
    explicit JSPath2D(const SkPath &path) : m_Builder(path)
    {
    }

    static JSPath2D *
    Constructor(JSContext *cx, JS::CallArgs &args, JS::HandleObject obj);
    static JSFunctionSpec *ListMethods();
    static void RegisterObject(JSContext *cx);

    /* A new Path2D object with |path| */
    static JSObject *CreatePath(JSContext *cx, const SkPath &path);

    /*
        The path, the same object as long as it isn't changed : Skia caches
        what it computes for a path by its generation id.
    */
    const SkPath &path();

    /* "nonzero" (or undefined) or "evenodd", false for anything else */
    static bool ParseFillRule(JSContext *cx,
                              JS::HandleValue value,
                              SkPathFillType *rule);

protected:
    void JS_moveTo(double x, double y);
    void JS_lineTo(double x, double y);
    void JS_quadraticCurveTo(double cpx, double cpy, double x, double y);
    void JS_bezierCurveTo(
        double cp1x, double cp1y, double cp2x, double cp2y, double x, double y);
    NIDIUM_DECL_JSCALL(arc);
    NIDIUM_DECL_JSCALL(arcTo);
    NIDIUM_DECL_JSCALL(ellipse);
    void JS_rect(double x, double y, double width, double height);
    NIDIUM_DECL_JSCALL(roundRect);
    void JS_closePath();
    NIDIUM_DECL_JSCALL(addPath);

    JSObject *JS_op(JSContext *cx, JSPath2D &other, JS::HandleString op);
    JSObject *JS_simplify(JSContext *cx);
    JSObject *JS_getBounds(JSContext *cx);
    NIDIUM_DECL_JSCALL(isPointInPath);
    bool JS_isPointInStroke(double x, double y, std::optional<double> width);
    double JS_getLength();
    JSObject *JS_getPointAtLength(JSContext *cx, double distance);
    JSObject *JS_getTangentAtLength(JSContext *cx, double distance);
    JSObject *JS_trimmed(JSContext *cx, double start, double end);
    JSString *JS_toSVGString(JSContext *cx);
    bool JS_isInterpolatable(JSPath2D &other);
    JSObject *JS_interpolate(JSContext *cx, JSPath2D &other, double t);
    JSObject *JS_transformed(JSContext *cx,
                             double a,
                             double b,
                             double c,
                             double d,
                             double e,
                             double f);
    bool JS_isEmpty();
    /* The outline of the stroke : stroked(width, [lineJoin], [lineCap], [miterLimit]) */
    NIDIUM_DECL_JSCALL(stroked);
    /* Curves made of lines (tolerance : the largest distance to the curve) */
    JSObject *JS_flattened(JSContext *cx, std::optional<double> tolerance);
    /*
        { points, contours, indices } : the shape as polygons without overlap
        (the fill is on the right of each contour in a y-down space : outer
        contours are clockwise on screen, holes counterclockwise) and their
        triangles (clockwise on screen too, indices in points)
    */
    JSObject *JS_tessellate(JSContext *cx, std::optional<double> tolerance);

private:
    /* The path changed : what was computed from it is gone */
    void changed()
    {
        m_Path.reset();
        m_Contours.clear();
        m_Measured = false;
    }
    /* The current point, a moveTo() to |pt| if there is none */
    void ensureSubpath(SkPoint pt);
    /* Adds |arc| (a path), joined by a line to the current point */
    void extendWith(const SkPath &arc);
    void measure();
    /* The contour at |distance| and the distance along it */
    const SkContourMeasure *contourAt(double distance, float *along);

    SkPathBuilder m_Builder;
    std::optional<SkPath> m_Path;

    /* The contours and the length of the path, computed when they are needed */
    std::vector<sk_sp<SkContourMeasure>> m_Contours;
    double m_Length = 0;
    bool m_Measured = false;
};

} // namespace Binding
} // namespace Nidium

#endif
