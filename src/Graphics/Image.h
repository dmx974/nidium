/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_image_h__
#define graphics_image_h__

#include "include/core/SkData.h"
#include "include/core/SkImage.h"
#include "include/core/SkPicture.h"
#include "include/core/SkRefCnt.h"
#include "include/core/SkSurface.h"

/**
  *  Image hold a reference to an image into the GPU.
  *  It's meant to be later drawn into a surface.
  *
*/
namespace Nidium {
namespace Graphics {

class Image
{
public:
    /*
        Create from encoded data source (png, jpeg, ..., or an SVG document)
    */
    static Image *CreateFromEncoded(void *data, size_t len);

    /*
        An SVG document : a vector image, see m_Picture. Its size is the one
        of the root <svg> (width and height, else its viewBox, else 300x150).
    */
    static Image *CreateFromSVG(const void *data, size_t len);
    /* Whether |data| looks like an SVG document rather than a bitmap */
    static bool IsSVG(const void *data, size_t len);
    /*
        Create from a copy of pixels (not premultiplied)
    */
    static Image *CreateFromRGBA(const void *data, int width, int height);

    /*  
        Create from a surface
    */
    static Image *CreateFromSurface(sk_sp<SkSurface> surface);

    /*
        Create from an existing SkImage. Will hold a reference
    */
    static Image *CreateFromSkImage(sk_sp<SkImage> skimage);

    /*
        Try to encode the pixels as a PNG image
        This can fail and return nullptr.
    */
    sk_sp<SkData> getPNG();

    /*
        Read the RGBA pixels. |buf| must have a size of at least getSize()
    */
    bool readPixels(unsigned char *buf, bool flipY, bool premultiply);

    /*
        Size of the RGBA pixels, in bytes
    */
    size_t getSize() const;
    int      getWidth();
    int      getHeight();

    sk_sp<SkImage> m_Image;

    /*
        The drawing of a vector image, in a rectangle of its size : drawn as
        it is (drawImage()), it stays sharp at any scale. |m_Image| is then
        the same drawing in pixels, made when they are needed (patterns,
        getImageData(), WebGL textures...).
    */
    sk_sp<SkPicture> m_Picture;

    bool isVector() const
    {
        return m_Picture != nullptr;
    }
private:
    Image() = default;
};

} // namespace Graphics
} // namespace Nidium

#endif
