/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_canvas3dcontext_h__
#define graphics_canvas3dcontext_h__

#include <stdint.h>

#include "Graphics/CanvasContext.h"
#include "include/core/SkSurface.h"
#ifdef NIDIUM_WEBGL_ANGLE
#include "Graphics/ANGLEContext.h"
#endif

namespace Nidium {
namespace Interface {
class UIInterface;
}
namespace Graphics {

class CanvasHandler;

/*
    The context attributes of WebGL : what getContext("webgl", { ... }) asks
    for, with the defaults of the web. With ANGLE only : on the OpenGL of the
    system a context has everything, whatever is asked.
*/
struct WebGLAttributes
{
    bool alpha = true;
    bool depth = true;
    bool stencil = false;
    bool antialias = true;
    bool premultipliedAlpha = true;
    /*
        A canvas of nidium keeps what was drawn in it, unless it's asked not
        to. False is the default of the web, which the <canvas> of the DOM
        gives : the buffer is cleared once it was shown (two surfaces, see
        composeImage()).
    */
    bool preserveDrawingBuffer = true;
    /* 1 or 2 : getContext("webgl"), getContext("webgl2"). Not something an application gives */
    int version = 1;
};

class Canvas3DContext : public CanvasContext
{
public:
    enum FLags
    {
        kUNPACK_FLIP_Y_WEBGL_Flag            = 1 << 0,
        kUNPACK_PREMULTIPLY_ALPHA_WEBGL_Flag = 1 << 1
    };

    using Attributes = WebGLAttributes;

    /*
        width and height is in logical pixel. |samples| per pixel of the
        framebuffer of the context, 0 : not multisampled.
    */
    Canvas3DContext(CanvasHandler *handler,
                    v8::Isolate *cx,
                    int width,
                    int height,
                    Interface::UIInterface *ui,
                    const Attributes &attributes);
    virtual ~Canvas3DContext();

    virtual void translate(double x, double y) override;
    virtual void setSize(float width, float height, bool redraw = true) override;
    virtual void
    setScale(double x, double y, double px = 1, double py = 1) override;
    virtual void clear(uint32_t color = 0x00000000) override;
    virtual void flush() override;
    virtual uint32_t getTextureID() const override;

#ifdef NIDIUM_WEBGL_ANGLE
    /* What was drawn, in the IOSurface of the context (see ANGLEContext) */
    sk_sp<SkImage> composeImage(Composed *info) override;

    /*
        To call before the GL_Xxx() functions of ANGLE : makes the context
        current. False if there is none, nothing can be called then.
    */
    bool useANGLE()
    {
        m_NeedsFlush = true;

        return m_ANGLE && m_ANGLE->makeCurrent();
    }
    /* Something was drawn in the drawing buffer : it's what the next frame shows */
    void drawingBufferChanged()
    {
        m_Drawn = true;
    }
#else
    /*
        The OpenGL context, for a call of the application (JSWebGL) : what
        the canvas displays may have changed (see composeImage())
    */
    GLContext *useGL()
    {
        m_Changed = true;

        return this->getGLContext();
    }

    /*
        Draws nothing (preComposeOn() draws the canvas) : tells whether what
        it displays changed since the last frame
    */
    sk_sp<SkImage> composeImage(Composed *info) override;
#endif

    /* Returns the size in device pixel */
    virtual void getSize(int *width, int *height) const override;

    /* What the context has : what was asked for with ANGLE, everything otherwise */
    const Attributes &getAttributes() const
    {
        return m_Attributes;
    }

    /*
        Read pixels from the underlying buffer
        Memory can be modified but not free'd
    */
    virtual uint8_t *getPixels() override;

    /*
        The framebuffer to draw on. With OpenGL |m_GLObjects.fbo| is only a
        copy of it (see flush()), with ANGLE it's the one of the surface (0).
    */
    uint32_t getFrameBufferID() const
    {
        return m_GLObjects.fbo_sampled;
    }

    /*
        The framebuffer of the context with its samples resolved, to read
        from (glReadPixels() and glCopyTexImage2D() can't read a
        multisampled one). Up to date with what was drawn.
    */
    uint32_t getResolvedFrameBufferID();

#ifndef NIDIUM_WEBGL_ANGLE
    /*
        texImage2D() of a video or a canvas without leaving the GPU (OpenGL) :
        copies |image| (an image of Skia on the GPU of the main context) into
        the level of the texture bound to |target| (2D or a face of a cube),
        at |x|, |y|, scaled to |width| x |height|. An image of several
        textures (YUV) is first drawn by Skia in a RGBA texture. Upside down
        with |flipY| (UNPACK_FLIP_Y_WEBGL), the pixels stay premultiplied.
        False if it can't, the caller reads the pixels instead.
    */
    bool copyImageToTexture(const sk_sp<SkImage> &image, uint32_t target, int level,
                            int x, int y, int width, int height, bool flipY);
#endif

    /*
        The vertex array bound when the application binds none : the core
        profile of OpenGL has no default one. 0 with ANGLE.
    */
    uint32_t getDefaultVertexArray() const
    {
        return m_GLObjects.vao;
    }

    /* The size of the framebuffer, in device pixels */
    int getDeviceWidth() const
    {
        return m_Device.width;
    }
    int getDeviceHeight() const
    {
        return m_Device.height;
    }

    int getSamples() const
    {
        return m_Samples;
    }

    void setFlag(uint32_t flag)
    {
        m_Flags = flag;
    }

    uint32_t getFlag() const
    {
        return m_Flags;
    }

    void removeFlag(uint32_t flag)
    {
        m_Flags &= ~flag;
    }

    void addFlag(uint32_t flag)
    {
        m_Flags |= flag;
    }

    bool hasFlag(uint32_t flag)
    {
        return m_Flags & flag;
    }
    /*
        A context that was lost (WEBGL_lose_context), called by its canvas
        from the loop : its webglcontextlost event was fired (and canceled
        or not, which tells if it can be restored), then the time to restore
        it came (false : it wasn't)
    */
    virtual void contextLostEventFired(bool prevented)
    {
    }

    virtual bool restoreLostContext()
    {
        return false;
    }

#ifdef NIDIUM_WEBGL_ANGLE
    // {{{ A device that is lost (Direct3D 12)
    /*
        The contexts of every canvas are lost, as WEBGL_lose_context loses one : what they have of the device goes,
        at once. The ones whose webglcontextlost event was prevented are restored by themselves after
        DeviceRestored(). The events are messages : no JS runs in these two.
    */
    static void DropDevice();
    static void DeviceRestored();
    // }}}
#endif

protected:
#ifdef NIDIUM_WEBGL_ANGLE
    virtual void deviceLost();
    virtual void deviceRestored()
    {
    }

    /* Another context of OpenGL, as a new one : nothing is left of the state nor of the objects */
    bool recreateContext();
#endif

private:
    /*
        width and height are in device pixel
    */
    bool createFBO(int width, int height);
    void cleanUp();

    struct
    {
        uint32_t fbo;
        uint32_t texture;
        uint32_t vao;
        uint32_t renderbuffer;
        uint32_t colorbuffer;

        uint32_t fbo_sampled;
    } m_GLObjects;

#ifndef NIDIUM_WEBGL_ANGLE
    /* copyImageToTexture() : the framebuffers read and drawn, and the RGBA texture of a YUV image */
    uint32_t m_UploadFBO[2] = { 0, 0 };
    sk_sp<SkSurface> m_UploadSurface;
#endif

    struct
    {
        /*
            int device pixel
        */
        int width;
        int height;
    } m_Device;

    uint32_t m_Flags;
    int m_Samples;
    Attributes m_Attributes;

    struct
    {
        int width;
        int height;

        uint8_t *pixels;
    } m_CachedPixels;

#ifdef NIDIUM_WEBGL_ANGLE
    ANGLEContext *m_ANGLE = nullptr;
    /* A function of ANGLE was called since flush() */
    bool m_NeedsFlush = true;
    /* A drawing buffer that isn't preserved : something was drawn in it since it was shown */
    bool m_Drawn = false;

    /* What a drawing buffer of WebGL starts with, the state of the application is left as it is */
    void resetDrawingBuffer();

protected:
    /* OES_draw_buffers_indexed is enabled : colorMask() isn't the mask of one buffer anymore */
    virtual bool hasIndexedColorMasks() const
    {
        return false;
    }
private:
#else
    /* The application called OpenGL, or the framebuffer was replaced, since composeImage() */
    bool m_Changed = true;
#endif
    /* Changes each time something was called since the last frame, see composeImage() */
    uint64_t m_ContentVersion = 0;
};

} // namespace Graphics
} // namespace Nidium

#endif
