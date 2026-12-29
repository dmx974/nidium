/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_shaderlayer_h__
#define graphics_shaderlayer_h__

#include <stdint.h>

#include <memory>
#include <string>
#include <vector>

#include "include/core/SkImage.h"
#include "include/core/SkPoint.h"
#include "include/core/SkRect.h"
#include "include/core/SkRefCnt.h"
#include "include/core/SkSize.h"
#include "include/core/SkSurface.h"

namespace Nidium {
namespace Graphics {

class ANGLEContext;
struct _Vertices;

/*
    The shader (or the deformed vertices) of a 2D canvas in a build with
    NIDIUM_NO_OPENGL (Metal, Direct3D 12) : what the GLState and
    CanvasContext::preComposeOn() do with OpenGL.

    The program is a GLES one, run by ANGLE in a context of its own. At each
    frame it draws the content of the canvas (the texture of its Skia surface,
    used as it is, or a copy of it with Graphite) in an IOSurface, which the compositor draws as the image
    of the canvas. A shader sees what it does with OpenGL (n_texture,
    n_Resolution, n_Padding, gl_FragCoord relative to the canvas).

    A shader that reads n_backdrop gets what the window shows under the
    canvas : the program is then run when the canvas is drawn in the window,
    once what is under it was (Backdrop, CanvasContext::composeLate()). Skia
    copies that part of the window, upside down as OpenGL has its textures,
    in a surface ANGLE reads, and ANGLE copies it in a texture of its own to
    make its mipmaps (the blurs of texture2D(n_backdrop, uv, bias)). The copy
    is kept with what identifies its pixels : the program run again over the
    same backdrop reads nothing of the window.

    The IOSurface has the size of the canvas, plus what the vertices moved
    out of it need on each side : the image then starts before the canvas.

    Shared by the context of the canvas and by the program object given to JS.
*/
class ShaderLayer
{
public:
    /* With a program that draws the canvas as it is. Null if ANGLE can't */
    static std::shared_ptr<ShaderLayer> Create();
    ~ShaderLayer();

    /*
        The device is lost : what the layers have of it goes. Each one is made again when it's next used, once
        there is another device, with its shader, its uniforms and its vertices.
    */
    static void DropDevice();

    /* The fragment shader, in the GLSL of WebGL. The program is kept on error */
    bool setShader(const char *source);

    /* Moves a vertex of the grid the canvas is drawn with, see GLState */
    void setVertexDeformation(uint32_t vertex, float x, float y);

    /* What the application gave a uniform : |count| vectors of floats, or of integers. For drop() */
    void keepUniform(int location, int components, bool integer, const void *values, int count);

    /*
        Before any GL_Xxx() call about the program (the one in use) : what it
        draws may change
    */
    bool makeCurrent();

    uint32_t program() const
    {
        return m_Program;
    }

    /* Changes each time render() ran the program : its image is another one */
    uint64_t drawCount() const
    {
        return m_DrawCount;
    }

    /* What the program reads of the window, see CanvasContext::Backdrop */
    struct Backdrop
    {
        SkSurface *window  = nullptr;
        SkISize windowSize = { 0, 0 };
        SkIRect rect       = SkIRect::MakeEmpty();
        SkRect at          = SkRect::MakeEmpty();
        uint64_t under     = 0;
    };

    /* The shader reads n_backdrop : render() is to be given one */
    bool readsBackdrop() const
    {
        return m_Uniforms.backdrop != -1;
    }

    /* The backdrop render() would use as it is */
    bool hasBackdrop(const Backdrop &backdrop) const;

    /*
        The size of the image render() gives for |content|, and its |origin|,
        without running anything
    */
    SkISize measure(SkSurface *content, float padding, float windowWidth,
                    float windowHeight, SkIPoint *origin);

    /* Whether render() would run the program : false, the image it gave last is still right */
    bool pending(SkSurface *content, float padding, float windowWidth,
                 float windowHeight, const Backdrop *backdrop = nullptr);

    /*
        Runs the program over |content|. |padding| is in pixels, as the size
        of the window. |origin| : where the image is, relative to the canvas
        (negative when vertices are out of it).
    */
    sk_sp<SkImage> render(SkSurface *content, float padding, float windowWidth,
                          float windowHeight, SkIPoint *origin,
                          const Backdrop *backdrop = nullptr);

    ShaderLayer();

private:
    /* The context, the grid and the program. Also after drop() */
    bool start();
    void drop();
    /* There is a context */
    bool ready()
    {
        return m_ANGLE || this->start();
    }

    bool link(const char *fragment[], int count);
    /* Updates m_Outsets for a canvas of this size */
    void updateOutsets(int width, int height, float windowWidth, float windowHeight);
    /* The same place of the canvas in the same backdrop : the uniforms about it are the same */
    bool samePlace(const Backdrop *backdrop) const;

#ifdef NIDIUM_GRAPHITE
    /* The surface the canvas is copied in is there, with its size */
    bool hasSource(SkSurface *content) const
    {
        return m_Source && m_Source->width() == content->width() && m_Source->height() == content->height();
    }

    /* The canvas, upside down, in a texture of the device ANGLE has too, and the one of m_BackdropSurface */
    sk_sp<SkSurface> m_Source;
    void *m_SourceTexture  = nullptr;
    void *m_BackdropShared = nullptr;
#endif

    ANGLEContext *m_ANGLE     = nullptr;
    struct _Vertices *m_Grid  = nullptr;
    uint32_t m_Program        = 0;
    uint32_t m_Buffers[2]     = { 0, 0 };
    int m_IndexCount          = 0;
    /* The one of the application, empty : the canvas is drawn as it is */
    std::string m_Fragment;

    struct Uniform
    {
        int location;
        int components;
        bool integer;
        /* The bits of the floats, or the integers */
        std::vector<int32_t> values;
    };

    std::vector<Uniform> m_Values;
    uint64_t m_DrawCount      = 0;

    /*
        What the last image was drawn from : the same content with the same
        program gives the same image
    */
    bool m_Dirty              = true;
    void *m_ContentTexture    = nullptr;
    uint32_t m_ContentVersion = 0;
    float m_Geometry[3]       = { -1, -1, -1 };

    /*
        Pixels around the canvas the deformed vertices draw in : left, top,
        right, bottom
    */
    int m_Outsets[4]          = { 0, 0, 0, 0 };

    /*
        The backdrop : the surface Skia copies the window in, the texture of
        the context that has its mipmaps with the framebuffer it's copied
        through, and what the last copy was (0 : none, or unknown pixels)
    */
    sk_sp<SkSurface> m_BackdropSurface;
    uint32_t m_BackdropTexture     = 0;
    uint32_t m_BackdropFramebuffer = 0;
    int m_BackdropSize[2]          = { 0, 0 };
    uint64_t m_BackdropUnder       = 0;
    /* What the uniforms were set for */
    bool m_BackdropGiven           = false;
    SkIRect m_BackdropRect         = SkIRect::MakeEmpty();
    SkRect m_BackdropAt            = SkRect::MakeEmpty();
    SkISize m_BackdropWindow       = { 0, 0 };

    struct
    {
        int32_t resolution    = -1;
        int32_t position      = -1;
        int32_t padding       = -1;
        int32_t modifierScale = -1;
        int32_t layerScale    = -1;
        int32_t layerOffset   = -1;
        int32_t backdrop      = -1;
        int32_t backdropRect  = -1;
        int32_t backdropMap   = -1;
    } m_Uniforms;
};

} // namespace Graphics
} // namespace Nidium

#endif
