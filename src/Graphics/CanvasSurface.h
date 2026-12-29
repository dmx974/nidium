/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_canvassurface_h__
#define graphics_canvassurface_h__

#include <memory>

#include "include/core/SkCanvas.h"
#include "include/core/SkSurface.h"

#include "Graphics/SkiaGPU.h"

namespace Nidium {
namespace Graphics {

class SkiaContext;

/*
    All size are expressed in device pixel
*/
class CanvasSurface
{
public:
    friend class SurfaceCache;

    static std::shared_ptr<CanvasSurface> Create(int width, int height, SkiaGPU *gr);

    static std::shared_ptr<CanvasSurface> Wrap(int width, int height, sk_sp<SkSurface> surface) {
        return std::make_shared<CanvasSurface>(width, height, surface);
    }

    CanvasSurface(int width, int height, sk_sp<SkSurface> surface) :
        m_SkiaSurface(surface), m_Width(width), m_Height(height)
    {
        Guard(surface.get());
    }

    /*
        What the context of a canvas does to the SkCanvas of its surface (its
        clips, the first ones included, which no save() precedes) is above a
        save() of the surface : reset() can then drop it for the next canvas.
        A clip can't be made bigger otherwise.
    */
    static void Guard(SkSurface *surface);

    bool resize(int width, int height);
    void replaceSurface(sk_sp<SkSurface> newSurface, int width,
        int height, bool addToCache = false);

    /*
        Draw in |newSurface| from now on : nothing is copied, only the matrix
        is kept. For the window, which has a new surface at each frame (Metal).
    */
    void setSurface(sk_sp<SkSurface> newSurface);

    /*
        Let Skia use multisampling on this surface. Big paths are then drawn by the GPU
        rather than by the CPU (much faster), but that needs a lot of memory : ~40
        more bytes per pixel.

        The content is kept, not the clip nor what was saved with SkCanvas::save().
    */
    bool setMultisampling(bool enabled);

    bool hasMultisampling() const {
        return m_Multisampling;
    }

    /*
        The device its pixels are on is lost : what is drawn goes nowhere, and only the matrix is kept.
        remake() : a surface again, empty, once there is another device.
    */
    void lose();
    bool remake(SkiaGPU *gr);
    bool isLost() const {
        return m_Lost;
    }

    /* Reset the state of the underlying SkCanvas object */
    void reset();

    sk_sp<SkSurface> getSkiaSurface() {
        return m_SkiaSurface;
    }

    int width() const {
        return m_Width;
    }

    int height() const {
        return m_Height;
    }

private:
    /* See SurfaceCache::sweep() */
    bool m_UnusedAtLastSweep = false;
    sk_sp<SkSurface> m_SkiaSurface;
    int m_Width = 0, m_Height = 0;
    bool m_Multisampling = false;
    bool m_Lost = false;
};

}}

#endif
