/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_canvascontext_h__
#define graphics_canvascontext_h__

#include <stdint.h>
#include <stdlib.h>
#include <stdio.h>

#include "Binding/JSApi.h"

#include "include/core/SkM44.h"
#include "include/core/SkImage.h"
#include "include/core/SkPoint.h"
#include "include/core/SkPicture.h"

#include "Graphics/GLResources.h"
#include "Graphics/ShaderNames.h"
#include "Graphics/GLState.h"
#include "Graphics/GLContext.h"

class SkSurface;

namespace Nidium {
namespace Binding {
class Canvas2DContext;
}
namespace Graphics {

struct Rect;
class CanvasHandler;

enum ContextType
{
    ContextType_kSkia2D,
    ContextType_kWebGL
};

class CanvasContext
{
public:
    explicit CanvasContext(CanvasHandler *handler);
    virtual ~CanvasContext();

    /* Explicit name used by glBindAttribLocation */
    enum
    {
        SH_ATTR_POSITION = 0,
        SH_ATTR_TEXCOORD = 1,
        SH_ATTR_MODIFIER = 2
    };

    enum mode
    {
        CONTEXT_2D,
        CONTEXT_WEBGL,
        CONTEXT_WEBGPU,
        /* A box of CSS, painted from a style : see BoxContext */
        CONTEXT_BOX
    } m_Mode;

    enum shaderType
    {
        SHADER_FRAGMENT = 0x8B30,
        SHADER_VERTEX   = 0x8B31
    };

    /*
        Create a CanvasContext of type |type|
    */
    static CanvasContext *Create(ContextType type);

    mode getContextType() const
    {
        return m_Mode;
    }

    /*
        Check if the context has a program installed
    */
    bool hasShader() const
    {
        return m_GLState && m_GLState->getProgram() != 0;
    }

    /*
        Whether the canvas is drawn on the window by its own OpenGL state (a
        shader, deformed vertices) rather than by Skia
    */
    bool hasOwnGLState() const
    {
        return m_GLState && !m_GLState->isShared();
    }

    /*
        Get the current installed program or 0
    */
    uint32_t getProgram() const
    {
        return m_GLState ? m_GLState->getProgram() : 0;
    }

    /* Null once the canvas is destroyed, or has another context */
    float getPixelRatio() const
    {
        return m_PixelRatio;
    }

    /*
        The size the canvas has in the window, in pixels : the one of its
        surface, unless it has its own (CanvasHandler::setSurfaceSize())
    */
    void getComposedSize(int *width, int *height) const;

    CanvasHandler *getHandler() const
    {
        return m_Handler;
    }

    void setHandler(CanvasHandler *handler)
    {
        m_Handler = handler;
    }

    /*
        The JS object of a context keeps the one of its canvas alive :
        to call from its jsTrace().
    */
    void traceHandler(JSTracer *trc);

    const SkM44 &getMatrix() const
    {
        return m_Transform;
    }

    void setGLState(GLState *state)
    {
        m_GLState = state;
    }

    inline GLState *getGLState() const
    {
        return m_GLState;
    }

    inline GLContext *getGLContext() const
    {
        if (!m_GLState) {
            ndm_logf(NDM_LOG_ERROR, "CanvasContext", "getGLContext() invalid glstate on %p", this);
            return NULL;
        }

        return m_GLState->getNidiumGLContext();
    }

    bool makeGLCurrent()
    {
        return m_GLState->makeGLCurrent();
    }

    bool validateCurrentFBO();

    /*
        Set the appropriate OpenGL state (bind buffers, ...)
    */
    void resetGLContext();

    /*
        Translate a shader written in the GLSL of WebGL (OpenGL ES 2) to the one of the
        current version of OpenGL. The result has to be freed.
    */
    static char *ProcessShader(const char *content, shaderType type);
    static char *ProcessMultipleShader(const char *content[], int numcontent, shaderType type);

    /*
        Same as above, then compile it. Returns 0 on failure
    */
    static uint32_t TranslateAndCompileShader(const char *content[], int numcontent, shaderType type);

    static uint32_t CompileShader(const char *data[], int numdata, int type);

    virtual void translate(double x, double y) = 0;
    virtual void setSize(float width, float height, bool redraw = true) = 0;
    virtual void setScale(double x, double y, double px = 1, double py = 1) = 0;
    virtual void clear(uint32_t color = 0x00000000) = 0;
    virtual void flush() = 0;
    virtual uint32_t getTextureID() const = 0;

    /* Returns the size in device pixel */
    virtual void getSize(int *width, int *height) const = 0;

    virtual uint8_t *getPixels()
    {
        return NULL;
    }

    virtual void markFrame(uint64_t frame) {}

    /*
        The device of the GPU was lost : what the context has on it goes, and
        what is called meanwhile draws nothing. remakeGraphics() : there is
        another one. No JS runs in either (Frontend::Context::loseGraphics()).
    */
    virtual void loseGraphics() {}
    virtual void remakeGraphics() {}

    /*
        The canvas shows and has to be painted again (its size changed, or
        requestPaint() was called) : for the contexts that aren't drawn by a
        script, which is told by the "paint" event of the canvas
    */
    virtual void paint() {}

    /*
        Create a grid of |resolution^2| points using triangle strip

        Scheme :
       http://dan.lecocq.us/wordpress/wp-content/uploads/2009/12/strip.png
        Details: http://en.wikipedia.org/wiki/Triangle_strip
    */
    static Vertices *BuildVerticesStripe(int resolution);

    static uint32_t CreatePassThroughVertex();
    static uint32_t CreatePassThroughFragment();
    static uint32_t CreatePassThroughProgram(GLResources &resource);


    /*
        What the canvas displays, as an image Skia draws in the window : the
        texture of the canvas, not a copy. Null when the context has to be
        drawn with preComposeOn().
    */
    struct Composed
    {
        /*
            Where the image is relative to the canvas, in pixels : not (0, 0)
            when the image is bigger than the canvas
        */
        SkIPoint origin = { 0, 0 };
        /*
            Identifies the pixels of the image : the same value as at the
            previous frame means that nothing changed. 0 when the context
            can't tell, the window is then drawn again (see Context::frame()).
        */
        uint64_t content = 0;
        /*
            Set with a null image : the context has nothing to show yet (it
            isn't to be drawn with preComposeOn() either)
        */
        bool empty = false;
        /*
            Set with a null image : the image is made when the canvas is
            drawn, from what the window shows under it by then
            (composeLate() : a shader that reads n_backdrop, without OpenGL).
            |size| is the one the image will have, |surface| the one of what
            the canvas draws on, |reach| how far around the canvas it reads,
            in pixels.
        */
        bool late        = false;
        SkISize size     = { 0, 0 };
        SkISize surface  = { 0, 0 };
        float reach      = 0;
    };

    virtual sk_sp<SkImage> composeImage(Composed *info)
    {
        return nullptr;
    }

    /* What a late image reads of the window */
    struct Backdrop
    {
        /* The window as it's drawn so far, null when it's only asked about */
        SkSurface *window = nullptr;
        SkISize windowSize = { 0, 0 };
        /* The pixels that are read, from the top of the window ; empty : none */
        SkIRect rect = SkIRect::MakeEmpty();
        /* Where the surface of the canvas is in the window (what holds it, when it's transformed) */
        SkRect at = SkRect::MakeEmpty();
        /* What these pixels are made of : the same number is the same pixels. 0 : unknown */
        uint64_t under = 0;
    };

    /*
        For a late image. lateContent() : what composeImage() says in
        Composed::content, for what the image will be once made from this
        backdrop. lateReads() : whether making it reads the window again (the
        pixels of the same |under| are kept). composeLate() makes the image.
    */
    virtual uint64_t lateContent(const Backdrop &backdrop)
    {
        return 0;
    }

    virtual bool lateReads(const Backdrop &backdrop)
    {
        return true;
    }

    virtual sk_sp<SkImage> composeLate(const Backdrop &backdrop)
    {
        return nullptr;
    }

    /*
        What was drawn on a canvas without surface (see
        SkiaContext::CreateRecording()), to draw it in the window. Asked
        before composeImage() : null for the canvases that have a surface,
        and for the ones whose record is kept as an image. |flat| : nothing
        of it is drawn over something else of it, so a translucent canvas
        doesn't need to be drawn as a whole.
    */
    virtual sk_sp<SkPicture> composePicture(double opacity, bool *flat)
    {
        return nullptr;
    }

    /*
        Draws the texture of the canvas with OpenGL and the program of the
        context (a shader, deformed vertices, WebGL) : Skia has to be
        flushed before, and its state reset after.
    */
    void preComposeOn(Binding::Canvas2DContext *layer,
                      float left,
                      float top,
                      double opacity,
                      double zoom,
                      const Rect *rclip,
                      const SkMatrix *matrix  = nullptr,
                      const SkRect *deviceClip = nullptr);

    virtual v8::Local<v8::Object> getJSInstance()=0;

    /*
        A program that reads n_backdrop gets what the window shows under the
        canvas, |m_BackdropMargin| pixels (of the window) around it included
        (OpenGL only)
    */
    float m_BackdropMargin = 16;

protected:
    /* The copy of the window under the canvas (bindBackdrop()) */
    uint32_t m_BackdropTexture = 0;
    int m_BackdropWidth        = 0;
    int m_BackdropHeight       = 0;

    /*
        Copies what the framebuffer being composed shows under the canvas
        (|x|, |y|, |width|, |height| in pixels of the device, before
        |matrix|) in m_BackdropTexture, with mipmaps, bound on the unit 1.
        False when the program doesn't read it.
    */
    bool bindBackdrop(float x, float y, int width, int height, SkISize layerSize,
                      const SkMatrix *matrix);

    /* Hold the current matrix (model) sent to the Vertex shader */
    SkM44 m_Transform;
    CanvasHandler *m_Handler;
    /* The pixels of a unit, see CanvasHandler::getPixelRatio() : read once, the canvas may go first */
    float m_PixelRatio;
    GLState *m_GLState;

    /*
        |matrix| : the transformation of the canvas (CanvasHandler::m_Transform),
        in pixels of the device
    */
    void updateMatrix(float left,
                      float top,
                      float layerWidth,
                      float layerHeight,
                      GLState *glstate,
                      const SkMatrix *matrix = nullptr);

    /*
        Set various uniform values
        to the attached canvas shader
    */
    /*
        |matrix| : the transformation of the canvas, in pixels of the device
        (a layer |layerHeight| pixels high)
    */
    void setupShader(float opacity,
                     int width,
                     int height,
                     float left,
                     float top,
                     float wWidth,
                     float wHeight,
                     const SkMatrix *matrix = nullptr,
                     float layerHeight      = 0);
};

} // namespace Graphics
} // namespace Nidium

#endif
