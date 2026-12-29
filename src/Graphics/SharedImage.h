/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_sharedimage_h__
#define graphics_sharedimage_h__

#include <stdint.h>

#include "include/core/SkImage.h"
#include "include/core/SkRefCnt.h"

struct ID3D11Texture2D;

namespace Nidium {
namespace Graphics {

/*
    A picture that something else than Skia draws (ANGLE for WebGL, Dawn for WebGPU, each with its own queue of
    commands) and that Skia shows, on Windows (NIDIUM_D3D12) : a texture of the Direct3D 11 device ANGLE has, that
    the ones of Skia and of WebGPU open. Nothing is copied, the image follows what is drawn in it. D3D12Context has
    what orders the queues. (IOSurfaceImage is what macOS and iOS have for it.)
*/
class SharedImage
{
public:
    enum Format {
        kBGRA8_Format,
        kRGBA8_Format,
        kRGBA16F_Format,
    };

    enum Flags {
        /* A compute shader writes in it */
        kStorage_Flag = 1 << 0,
    };

    /* What to give to who draws */
    typedef ID3D11Texture2D *Handle;

    SharedImage() = default;
    ~SharedImage()
    {
        this->reset();
    }

    SharedImage(const SharedImage &) = delete;
    SharedImage &operator=(const SharedImage &) = delete;

    /* Replaces the one there was. False when there is no memory for it */
    bool create(int width, int height, Format format, int flags = 0);

    /* Null before create() */
    Handle handle() const
    {
        return m_Handle;
    }

    /*
        The image, made the first time and until reset(). |bottomUp| : the first row is the bottom of the picture
        (what OpenGL draws). |opaque| : its alpha is read as one, whatever was drawn. |straight| : its colors
        aren't multiplied by their alpha, Skia does it when it draws the image.
    */
    sk_sp<SkImage> image(bool bottomUp, bool opaque = false, bool straight = false);

    /* Transparent black. Nothing may be drawing in it */
    void clear();

    /* Who draws in it has to be done with it */
    void reset();

private:
    Handle m_Handle = nullptr;
    int m_Width     = 0;
    int m_Height    = 0;
    Format m_Format = kBGRA8_Format;

    sk_sp<SkImage> m_Image;
};

} // namespace Graphics
} // namespace Nidium

#endif
