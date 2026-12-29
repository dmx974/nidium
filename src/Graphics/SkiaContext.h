/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_skiacontext_h__
#define graphics_skiacontext_h__

#include <stdint.h>
#include <stdlib.h>
#include <memory>
#include <string>
#include <vector>

#include "Graphics/CanvasHandler.h"
#include "Graphics/CanvasSurface.h"

#include "include/core/SkFont.h"
#include "include/core/SkPaint.h"
#include "include/core/SkM44.h"
#include "include/core/SkPath.h"
#include "include/core/SkPathBuilder.h"
#include "include/core/SkPicture.h"
#include "include/core/SkPictureRecorder.h"
#include "include/core/SkSamplingOptions.h"
#include "include/core/SkSurface.h"

class SkCanvas;
class SkData;
class SkFontMgr;

namespace Nidium {
namespace Binding {
class JSDocument;
class JSCanvasPattern;
class Canvas2DContext;
class JSCanvas;
}
namespace Graphics {

class Image;
class Gradient;
class GLContext;


typedef struct _Shadow
{
    double m_X;
    double m_Y;
    double m_Blur;
    SkColor m_Color;
} Shadow_t;

struct _Line
{
    const char *m_Line;
    size_t m_Len;
};

enum _Baseline
{
    BASELINE_ALPHABETIC,
    BASELINE_TOP,
    BASELINE_HANGING,
    BASELINE_MIDDLE,
    BASELINE_IDEOGRAPHIC,
    BASELINE_BOTTOM
};

enum _TextAlign
{
    TEXT_ALIGN_LEFT,
    TEXT_ALIGN_CENTER,
    TEXT_ALIGN_RIGHT
};

/* What is saved & restored by save() and restore(), in addition to SkCanvas state */
struct _State
{
    SkPaint m_Paint;
    SkPaint m_PaintStroke;
    SkFont m_Font;
    /* What the typeface of m_Font was chosen from, see SkiaContext::updateTypeface() */
    std::string m_FontFamily;
    int m_FontWeight  = 400;
    bool m_FontItalic = false;
    /* OpenType features of the text ("liga 0, tnum"), empty : the ones the font enables */
    std::string m_FontFeatures;
    /* The weight was given by fontStyle = "bold" */
    bool m_FontBoldStyle        = false;
    enum _Baseline m_Baseline   = BASELINE_ALPHABETIC;
    enum _TextAlign m_TextAlign = TEXT_ALIGN_LEFT;
    Shadow_t m_Shadow           = { 0, 0, 0, 0 };
    uint8_t m_GlobalAlpha       = 255;
    /* See setSmooth() */
    int m_Smooth = 0;
    /* The dashes of the strokes : lengths of dashes and gaps (none : a line), and where they start */
    std::vector<SkScalar> m_LineDash;
    SkScalar m_LineDashOffset = 0;
    /* A text kept with the state, see Canvas2DContext::JSSetter_fontText() */
    std::string m_FontText;

    /*
        What is needed to give the same state to another SkCanvas, see
        SkiaContext::restoreCanvasState() : the clips (in the coordinates of
        the surface), the ones before |m_InheritedClips| being the ones of
        the previous state, and the matrix this state had when the next
        one was saved.
    */
    std::vector<SkPath> m_Clips;
    size_t m_InheritedClips = 0;
    SkM44 m_SavedMatrix;

    struct _State *next = nullptr;
};

/*
    What was drawn on a context without surface, and what the compositor
    needs to know of it to draw it in the window
*/
struct CanvasRecord
{
    sk_sp<SkPicture> picture;
    /* What was drawn, see SkiaContext::willDraw() */
    int cost     = 0;
    int draws    = 0;
    bool layered = false;
    /* It draws a picture of the GPU (a canvas, a video) : nothing is left of it with another device */
    bool textured = false;
    /* |picture| drawn in a texture, and the frames it was composed without */
    sk_sp<SkImage> image;
    int frames = 0;

    /*
        It draws things over each other : translucent, it has to be drawn as
        a whole (in a layer). One shape doesn't : its opacity is the one of
        its paint.
    */
    bool needsLayer() const
    {
        return draws > 1 || layered;
    }

    /*
        For the compositor, once per frame : the record as an image, when
        drawing it again at each frame costs more than keeping it drawn
        (paths, shadows, a lot of shapes, or several shapes of a translucent
        canvas) and it didn't change for a few frames.
    */
    /* |any| : whatever it costs to draw (a transformed canvas : drawn at another angle each frame) */
    sk_sp<SkImage> cache(bool translucent, bool any = false);

    /* |picture| is another one */
    void changed()
    {
        image.reset();
        frames = 0;
    }
};

class SkiaContext
{

public:
    friend class CanvasSurface;
    /* Draws its text on the canvas and marks the record as changed (willDraw()) */
    friend class TextLayout;
    friend class Binding::Canvas2DContext;

    /*
        Create a new SkiaContext backed by an OpenGL texture.

        A new texture is also created
    */
    static SkiaContext *CreateWithTextureBackend(Frontend::Context *fctx,
                                                        int width, int height,
                                                        float ratio = 0);

    /*
        Create a new SkiaContext backed by a Frame Buffer Object.

        The framebuffer must be provided.
        0 being the window framebuffer.
    */
    static SkiaContext *CreateWithFBOBackend(Frontend::Context *fctx,
                                               int width, int height,
                                               uint32_t fbo = 0);

    /*
        Create a new SkiaContext without surface : what is drawn is recorded,
        and picture() gives it to draw it somewhere else (the window, at
        each frame). It costs no texture and drawing on it is cheap, but it
        has no pixels : what needs them (reading, erasing a part, blending
        with what was drawn, a shader...) gives it a surface, for good, see
        useSurface(). So does being drawn again and again without being
        cleared, the record would grow for ever.
    */
    static SkiaContext *CreateRecording(int width, int height, float ratio = 0);

    /*
        The pixels of a unit : the ratio of the display, unless the canvas
        has a surface with its own size (1, CanvasHandler::setSurfaceSize())
    */
    float getPixelRatio() const
    {
        return m_Ratio;
    }

    bool isRecording() const
    {
        return m_Recorder != nullptr;
    }

    /* What was drawn, in the pixels of the surface the context doesn't have */
    sk_sp<SkPicture> picture();

    /*
        The record as an image, see CanvasRecord::cache(). |any| : whatever it
        costs to draw (a transformed canvas : drawn at another angle each frame)
    */
    sk_sp<SkImage> cachePicture(bool translucent, bool any = false)
    {
        return m_Record.cache(translucent, any);
    }

    sk_sp<SkImage> cachedPicture() const
    {
        return m_Record.image;
    }

    bool recordNeedsLayer() const
    {
        return m_Record.needsLayer();
    }

    /* The same with what the compositor has to know, after picture() : see CanvasRecord */
    CanvasRecord &record()
    {
        return m_Record;
    }

    /*
        What was drawn, for who keeps it without the context : this one
        draws nothing more (see BoxContext)
    */
    CanvasRecord takeRecord();

    /*
        Stop recording : the context gets a surface with what was drawn, and
        the same state. |reason| : what needed the pixels, kept for the
        inspector (surfaceReason()).
    */
    bool useSurface(const char *reason = "pixels");

    /*
        For document.getMemoryStats() : why a context that recorded got a
        surface (nullptr if it had one from the start), the memory of its
        surface (4 bytes per pixel, 40 more with multisampling, as
        SurfaceCache::stats()), of its record and of the image of the record.
    */
    const char *surfaceReason() const
    {
        return m_SurfaceReason;
    }
    size_t surfaceBytes() const;
    bool surfaceMultisampled() const;
    size_t recordBytes() const;
    size_t cachedPictureBytes() const;

    void clear(uint32_t color);

    /*
        Returns the underlying OpenGL texture id
    */
    uint32_t getOpenGLTextureId();

    /*
        Change the underlying canvas size.
        This internally recreate a new SkSurface.

        Reference to old SkSurface should be updated

        Size are logical pixels units
    */
    bool setSize(float width, float height, bool redraw = true);

    /*
        Ask Skia to reset its internal GL state in case we have altered it
    */
    void resetGrBackendContext(uint32_t flag = 0);


    /*
        Give access to the fonts of the system
    */
    static SkFontMgr *GetFontMgr();

    /*
        Create a font from the content of a TTF, OTF, ... file
    */
    static sk_sp<SkTypeface> CreateTypeface(const void *data, size_t len);

    /*
        The arc of the ellipse of the canvas API (radians), as a path of its
        own starting with a moveTo() : the caller joins it to the current
        point (Path2D.ellipse(), arc() and the ellipse() of the context).
    */
    static SkPath EllipseArc(double x, double y, double rx, double ry,
                             double rotation, double start, double end, bool ccw);

    /*
        Get Skia GPU context.
        It's lazy created if it's not yet created and |fctx| is set
    */
    static SkiaGPU *GetGrContext(Frontend::Context *fctx = nullptr);

    /*
        The device was lost (UIInterface::recoverDevice()). DropGrContext() :
        the context goes, once no canvas has a surface of it (loseSurface()),
        and GetGrContext() gives null until RemakeGrContext() could make
        another one, which is what IsDeviceLost() tells : a canvas that is
        made meanwhile draws nothing.
    */
    static void DropGrContext();
    static bool RemakeGrContext(Frontend::Context *fctx);
    static bool IsDeviceLost();
    /*
        For each context : what it has on the GPU goes, its state stays (the
        matrix, the clips, what was saved), and what is drawn is only kept by
        the ones that record and drew no picture of the GPU. remakeSurface() :
        a surface again, empty. True when what was drawn is gone : the canvas
        has to be painted again.
    */
    void loseSurface();
    bool remakeSurface();

    static std::optional<uint32_t> ReadColor(const char *str);
    static uint32_t ParseColor(const char *str);
    static void GetStringColor(uint32_t color, char *out);


    SkCanvas *getCanvas() const
    {
        if (m_RecordCanvas) {
            return m_RecordCanvas;
        }

        if (!m_CSurface) {
            return nullptr;
        }

        return m_CSurface.get()->getSkiaSurface()->getCanvas();
    }

    /* A context that records gets a surface */
    sk_sp<SkSurface> getSurface()
    {
        if (m_Recorder) {
            this->useSurface("used as an image");
        }

        if (!m_CSurface) {
            return nullptr;
        }

        return m_CSurface.get()->getSkiaSurface();
    }

    /*
        Something is drawn. |cost| : what drawing it again costs, 1 for a
        rectangle. |flat| : nothing of it is drawn over something else of
        it (one shape, an image; not a text with its background).
    */
    void willDraw(int cost = 1, bool flat = true)
    {
        m_RecordDirty = true;
        m_Record.cost += cost;
        m_Record.draws++;

        if (!flat) {
            m_Record.layered = true;
        }
    }
    /* What is drawn has a picture of the GPU, see CanvasRecord::textured */
    void willDrawTexture()
    {
        m_Record.textured = true;
    }
    /* Called at each frame */
    void mark(uint64_t frame);

    double breakText(const char *str, size_t len, struct _Line lines[],
                     double maxWidth,
                     int *length = NULL);

    /*
        The surface of the window. With OpenGL (|fbo| 0) it's an image that
        keeps what is drawn in it (a texture of Skia, no stencil until Skia
        needs one) : a frame only draws what changed, and the whole image is
        copied to the window when it's presented (UIInterface::present()).
        NIDIUM_NO_WINDOW_IMAGE=1 draws in the framebuffer of the window, as
        before (every frame draws the whole window).
    */
    static sk_sp<SkSurface> CreateGLSurface(int width, int height,
        Frontend::Context *fctx, int fbo = 0);
#ifndef NIDIUM_NO_OPENGL
    /*
        The context of the window (OpenGL) : the framebuffer of the image of
        the window, 0 when it draws in the framebuffer of the window
    */
    uint32_t getWindowFBO();
#endif
#ifdef NIDIUM_WINDOW_RENDERER
    /*
        The context of the window draws in its next image.
        Called at the beginning of each frame. |dirty| : the part of this
        image that has to be drawn, the rest already shows the window (see
        WindowRenderer::nextSurface()).
    */
    bool useNextWindowSurface(SkRegion *dirty = nullptr);
#endif
    void flush();

    int readPixels(int top, int left, int width, int height, uint8_t *pixels);
    void drawPixels(uint8_t *pixels, int width, int height, int x, int y);
    void drawText(const char *text, double x, double y, bool stroke = false);
    /* The outlines of the glyphs drawText() would draw at |x|, |y| (not transformed by the matrix) */
    SkPath textPath(const char *text, double x, double y);
    void drawTextf(int x, int y, const char *text, ...);
    void drawImage(Image *image, double x, double y);
    void drawImage(Image *image, double x, double y, double width, double height);
    void drawImage(Image *image, int sx, int sy, int swidth, int sheight,
                double dx, double dy, double dwidth, double dheight);
    void drawRect(double x, double y, double width, double height, int stroke);
    void drawRect(double x, double y, double width, double height,
        double rx, double ry, int stroke);
    void drawLine(double x1, double y1, double x2, double y2);

    uint32_t getFillColor() const;
    uint32_t getStrokeColor() const;
    double getLineWidth() const;
    double getMiterLimit() const;
    double getGlobalAlpha() const;

    double getShadowOffsetX() const
    {
        return m_State->m_Shadow.m_X;
    }

    double getShadowOffsetY() const
    {
        return m_State->m_Shadow.m_Y;
    }

    double getShadowBlur() const
    {
        return m_State->m_Shadow.m_Blur;
    }

    uint32_t getShadowColor() const
    {
        return m_State->m_Shadow.m_Color;
    }

    const char *getLineCap() const;
    const char *getLineJoin() const;

    int getWidth();
    int getHeight();

    int getSmooth() const;

    void setShadowOffsetX(double x);
    void setShadowOffsetY(double y);
    void setShadowBlur(double blur);
    void setShadowColor(const char *str);
    void setSmooth(bool val, const int quality = 2);
    void setFontSize(double size);
    /* "normal", "italic", "bold" or "bold italic" */
    void setFontStyle(const char *style);
    /* 100 to 900 */
    void setFontWeight(int weight);
    int getFontWeight() const;
    /* As CSS font-feature-settings : "normal", "tnum", "'liga' 0, 'ss01'" */
    void setFontFeatures(const char *features);
    std::string getFontFeatures() const;
    double getFontSize() const;
    /* What was given to setFontType() or to setFont(), "sans-serif" before */
    std::string getFontFamily() const;
    /* What setFontStyle() got : "bold" isn't told for a weight given another way */
    const char *getFontStyle() const;
    double getFontSkew() const
    {
        return m_FontSkew;
    }
    /*
        The CSS shorthand : "italic 300 24px Georgia, serif" (style, weight,
        size, families). False, and nothing changes, if it has no size.
    */
    bool setFont(const char *font);
    std::string getFont() const;
    void setFontSkew(double val) {
        m_FontSkew = val;
    }
    bool setFillColor(const char *str);
    void setFillColor(Gradient *gradient);
    void setFillColor(Binding::JSCanvasPattern *pattern);
    void setFillColor(uint32_t color);
    bool setStrokeColor(const char *str);
    void setStrokeColor(Gradient *gradient);
    void setStrokeColor(uint32_t color);
    void setLineWidth(double size);
    void setMiterLimit(double size);
    /* The dashes of what is stroked from now on, as setLineDash() of HTML : lengths in units of the context */
    void setLineDash(const std::vector<SkScalar> &dash);
    const std::vector<SkScalar> &getLineDash() const;
    void setLineDashOffset(double offset);
    double getLineDashOffset() const;
    void setGlobalAlpha(double value);
    void setGlobalComposite(const char *str);
    const char *getGlobalComposite() const;
    void setLineCap(const char *capStyle);
    void setLineJoin(const char *joinStyle);
    void setFontType(const char *str, Binding::JSDocument *doc = NULL);
    bool setFontFile(const char *str);

    void clearRect(double, double, double, double);

    /* Shapes */
    void beginPath();
    void moveTo(double x, double y);
    void lineTo(double x, double y);
    void fill();
    void stroke();
    void closePath();
    void clip();
    void rect(double x, double y, double width, double height);
    void roundRect(double x, double y, double width, double height, double radius);
    /*
        The shadow of a box with round corners, as box-shadow of CSS has it :
        around the box only (nothing under it), or inside it only with |inset|
    */
    void drawBoxShadow(double x, double y, double width, double height, double radius,
                       double offsetX, double offsetY, double blur, double spread,
                       uint32_t color, bool inset);
    /*
        The borders of a box with round corners : |widths| and |colors| are
        the ones of its top, right, bottom and left sides, which meet on the
        line from the corner of the box to the one of what is inside
    */
    void drawBoxBorders(double x, double y, double width, double height, double radius,
                        const double widths[4], const uint32_t colors[4]);
    void arc(double x, double y, double r, double startAngle, double endAngle, int CCW);
    void arcTo(double x1, double y1, double x2, double y2, double r);
    void ellipse(double x, double y, double rx, double ry, double rotation,
                 double startAngle, double endAngle, bool CCW);
    void quadraticCurveTo(double cpx, double cpy, double x, double y);
    void bezierCurveTo(
        double cpx, double cpy, double cpx2, double cpy2, double x, double y);
    void rotate(double angle);
    void scale(double x, double y);
    void translate(double x, double y);
    void skew(double x, double y);
    void transform(double scalex,
                   double skewx,
                   double skewy,
                   double scaley,
                   double translatex,
                   double translatey,
                   int set);
    void save();
    void restore();
    void itransform(double scalex,
                    double skewy,
                    double skewx,
                    double scaley,
                    double translatex,
                    double translatey);
    double measureText(const char *str, size_t length);
    bool SkPathContainsPoint(double x, double y);

    /*
        A path of its own (Path2D), in the coordinates of the application :
        drawn with the current matrix, unlike |m_CurrentPath|. Its fill type
        is the fill rule.
    */
    void fillPath(const SkPath &path);
    void strokePath(const SkPath &path);
    void clipPath(const SkPath &path);
    /*
        |x|, |y| : pixels of the canvas, without the current matrix (as for
        the current path, and as the browsers do with the pixels of theirs)
    */
    bool pathContains(const SkPath &path, double x, double y);
    bool strokeContains(const SkPath &path, double x, double y);
    void
    getPathBounds(double *left, double *right, double *top, double *bottom);
    void textAlign(const char *mode);
    void textBaseline(const char *mode);
    /* "left", "center" or "right" */
    const char *getTextAlign() const;
    /* "alphabetic", "top", "middle" or "bottom" : what textBaseline() kept of its mode */
    const char *getTextBaseline() const;

    void setFontText(const char *text)
    {
        m_State->m_FontText = text;
    }

    const std::string &getFontText() const
    {
        return m_State->m_FontText;
    }

    enum BindMode
    {
        BIND_NO,
        BIND_GL,
        BIND_OFFSCREEN,
        BIND_ONSCREEN,
        BIND_RECORD
    } m_CanvasBindMode;

    ~SkiaContext();

    friend class CanvasHandler;
    /*
        Qualified : with clang-cl (MSVC compatibility) a friend declaration
        declares a class that ordinary lookup finds
    */
    friend class Binding::JSCanvas;


private:
    SkiaContext(std::shared_ptr<CanvasSurface> surface, float ratio);
    /* Recording, the size is in device pixels */
    SkiaContext(SkISize size, float ratio);

    void init();

    /* Start a record, with |content| already drawn */
    void beginRecording(sk_sp<SkPicture> content);
    /* Nothing was drawn : the record starts again, with the state of the context */
    void forgetRecord();
    /* Where the text given at |x|, |y| starts, with the baseline and the alignment of the state */
    void textOrigin(const char *text, size_t len, SkScalar *x, SkScalar *y,
                    const float *width = nullptr);
    /* The typeface of the family, the weight and the style of the state */
    void updateTypeface();
    /* No clip at all : what is cleared is the whole canvas */
    bool hasClip() const
    {
        return !m_State->m_Clips.empty();
    }
    /*
        Give |canvas| (a new one) the states saved by save(), their clips
        and |matrix|.
    */
    void restoreCanvasState(SkCanvas *canvas, const SkM44 &matrix);

    static sk_sp<SkiaGPU> CreateGrContext(Frontend::Context *fctx);

    void initPaints();

    /*
        Current transformation, from the coordinates used by the application to the
        ones of the surface. |m_CurrentPath| is in surface coordinates.
    */
    SkMatrix getMatrix() const;
    SkSamplingOptions getSampling() const;

    /*
        Call |draw(canvas, paint)| for the shadow, if any, and for the shape itself
    */
    template <typename F>
    void drawWithShadow(const SkPaint &paint, F draw);
    void drawCurrentPath(const SkPaint &paint, bool shadow, bool stroked = false);
    /* What drawing |path| with the current matrix costs, see willDraw() */
    void willDrawPath(const SkPath &path, const SkMatrix &matrix);
    /* The pixel (|x|, |y|) of the canvas in the coordinates of the application */
    std::optional<SkPoint> toUserSpace(double x, double y) const;
    template <typename F>
    void drawImageWithShadow(Image *image, F draw);

    /* Use multisampling if it's worth it, see CanvasSurface::setMultisampling() */
    void updateMultisampling();

    struct _State *m_State;
    std::unique_ptr<SkPathBuilder> m_CurrentPath;
    /*
        What the current path is when it's one rectangle, one round rectangle or
        one circle, in surface coordinates, and the verbs it had then : it's
        something else once it has more. Skia draws, clips and blurs them with
        a shader of their own, but doesn't find them in a path that arc() or a
        transformation made.
    */
    struct
    {
        SkRRect rrect;
        int verbs = 0;
    } m_Shape;
    void setShape(const SkRRect &rrect);
    SkPath getPath(bool stroked = false) const;
    /* Number of paths drawn by the CPU since the last frame */
    int m_BigPaths = 0;
    std::shared_ptr<CanvasSurface> m_CSurface;

    /* A context that records has no surface */
    std::unique_ptr<SkPictureRecorder> m_Recorder;
    SkCanvas *m_RecordCanvas = nullptr;
    /* The size of the surface it would have */
    SkISize m_RecordSize = SkISize::MakeEmpty();
    float m_Ratio        = 1;
    /*
        Its picture is what was recorded when picture() was last called, the
        rest counts what was drawn since the canvas was cleared
    */
    CanvasRecord m_Record;
    /* Something was drawn since */
    bool m_RecordDirty = false;
    /* Times the picture was completed since the canvas was cleared */
    int m_RecordAppends = 0;
    /* What was drawn went with the device, see loseSurface() */
    bool m_PixelsLost = false;
    /* See surfaceReason() */
    const char *m_SurfaceReason = nullptr;

    double m_FontSkew;

#ifndef NIDIUM_NO_OPENGL
    /* See getWindowFBO() : the surface it was asked for (kept, so its address isn't reused) */
    sk_sp<SkSurface> m_WindowFBOSurface;
    uint32_t m_WindowFBO = 0;
#endif

};
// }}}

} // namespace Graphics
} // namespace Nidium

#endif
