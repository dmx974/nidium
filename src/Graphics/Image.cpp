/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/Image.h"

#include <algorithm>
#include <cmath>
#include <cstring>

#include "include/core/SkBitmap.h"
#include "include/core/SkCanvas.h"
#include "include/core/SkColorSpace.h"
#include "include/core/SkFontMgr.h"
#include "include/core/SkPictureRecorder.h"
#include "include/core/SkPixmap.h"
#include "include/core/SkStream.h"
#include "include/encode/SkPngEncoder.h"
#ifdef __APPLE__
#include "include/ports/SkImageGeneratorCG.h"
#elif defined(_WIN32)
#include <objbase.h>
#include "Graphics/ImageGenerator_win.h"
#endif

/* NIDIUM_SVG : Skia is built with its SVG module (cmake/skia) */
#ifdef NIDIUM_SVG
#include "modules/skshaper/include/SkShaper_factory.h"
#include "modules/svg/include/SkSVGDOM.h"
#include "modules/svg/include/SkSVGRenderContext.h"
#include "modules/svg/include/SkSVGSVG.h"
#endif

#include "Core/Utils.h"
#include "Graphics/SkiaContext.h"

namespace Nidium {
namespace Graphics {

Image *Image::CreateFromEncoded(void *data, size_t len)
{
    if (IsSVG(data, len)) {
        return CreateFromSVG(data, len);
    }

    sk_sp<SkData> skdata = SkData::MakeWithCopy(data, len);

#ifdef __APPLE__
    /* Skia is built without image codecs, see cmake/skia/CMakeLists.txt */
    std::unique_ptr<SkImageGenerator> generator
        = SkImageGeneratorCG::MakeFromEncodedCG(skdata);

    return generator ? CreateFromSkImage(
                           SkImages::DeferredFromGenerator(std::move(generator)))
                     : nullptr;
#elif defined(_WIN32)
    /*
        Decoded by the Windows Imaging Component, as CoreGraphics does on macOS
        (ImageGenerator_win.cpp : not the generator of Skia, which the WebP
        decoder can't read from). WIC is created through COM, which must be
        initialized on each thread (once, until the thread ends). A thread
        already initialized in another mode (RPC_E_CHANGED_MODE) can use it too.
    */
    thread_local HRESULT com = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    (void)com;

    std::unique_ptr<SkImageGenerator> generator = MakeWICImageGenerator(skdata);

    return generator ? CreateFromSkImage(
                           SkImages::DeferredFromGenerator(std::move(generator)))
                     : nullptr;
#else
    return CreateFromSkImage(SkImages::DeferredFromEncodedData(skdata));
#endif
}

Image *Image::CreateFromRGBA(const void *data, int width, int height)
{
    SkPixmap pixmap(SkImageInfo::Make(width, height, kRGBA_8888_SkColorType,
                                      kUnpremul_SkAlphaType),
                    data, width * 4);

    return CreateFromSkImage(SkImages::RasterFromPixmapCopy(pixmap));
}

bool Image::IsSVG(const void *data, size_t len)
{
    const char *str = static_cast<const char *>(data);
    size_t i        = 0;

    if (len >= 3 && memcmp(str, "\xEF\xBB\xBF", 3) == 0) {
        i = 3;
    }

    while (i < len && (str[i] == ' ' || str[i] == '\t' || str[i] == '\r' || str[i] == '\n')) {
        i++;
    }

    /* XML (<?xml, <!--, <!DOCTYPE, <svg) : no bitmap format starts with '<' */
    if (i >= len || str[i] != '<') {
        return false;
    }

    /* "<svg" in the first kilobytes, after the prolog and the comments */
    size_t end = std::min(len, i + 4096);
    for (; i + 4 <= end; i++) {
        if (memcmp(str + i, "<svg", 4) == 0) {
            return true;
        }
    }

    return false;
}

Image *Image::CreateFromSVG(const void *data, size_t len)
{
#ifndef NIDIUM_SVG
    return nullptr;
#else
    SkMemoryStream stream(data, len, false);
    SkFontMgr *fontMgr = SkiaContext::GetFontMgr();

    sk_sp<SkSVGDOM> dom = SkSVGDOM::Builder()
                              .setFontManager(sk_ref_sp(fontMgr))
                              .setTextShapingFactory(SkShapers::Primitive::Factory())
                              .make(stream);

    if (!dom || !dom->getRoot()) {
        return nullptr;
    }

    /*
        As a browser : width and height, else the viewBox (with its ratio when
        only one of them is given), else 300x150. A percentage gives no size
        (intrinsicSize() of Skia gives none as soon as one is a percentage).
    */
    SkSVGSVG *root = dom->getRoot();
    SkSVGLengthContext lctx(SkSize::Make(0, 0));
    auto resolve = [&lctx](const SkSVGLength &length, SkSVGLengthContext::LengthType type) {
        return length.unit() == SkSVGLength::Unit::kPercentage ? 0 : lctx.resolve(length, type);
    };
    SkSize size = SkSize::Make(
        resolve(root->getWidth(), SkSVGLengthContext::LengthType::kHorizontal),
        resolve(root->getHeight(), SkSVGLengthContext::LengthType::kVertical));
    const auto &viewBox = root->getViewBox();

    if (size.isEmpty() && viewBox.has_value() && !viewBox->isEmpty()) {
        SkSize box = SkSize::Make(viewBox->width(), viewBox->height());

        if (size.width() > 0) {
            size.set(size.width(), size.width() * box.height() / box.width());
        } else if (size.height() > 0) {
            size.set(size.height() * box.width() / box.height(), size.height());
        } else {
            size = box;
        }
    }
    /* What is still missing : the default size of a replaced element */
    if (!(size.width() > 0) || !std::isfinite(size.width())) {
        size.fWidth = 300;
    }
    if (!(size.height() > 0) || !std::isfinite(size.height())) {
        size.fHeight = 150;
    }

    dom->setContainerSize(size);

    SkPictureRecorder recorder;
    SkCanvas *canvas = recorder.beginRecording(SkRect::MakeSize(size));

    dom->render(canvas);

    sk_sp<SkPicture> picture = recorder.finishRecordingAsPicture();
    SkISize pixels = SkISize::Make(ceilf(size.width()), ceilf(size.height()));
    sk_sp<SkImage> raster = SkImages::DeferredFromPicture(
        picture, pixels, nullptr, nullptr, SkImages::BitDepth::kU8,
        SkColorSpace::MakeSRGB());

    if (!raster) {
        return nullptr;
    }

    Image *img = new Image();

    img->m_Image   = raster;
    img->m_Picture = picture;

    return img;
#endif
}

Image *Image::CreateFromSurface(sk_sp<SkSurface> surface)
{
    return CreateFromSkImage(CopyOfSurface(surface.get()));
}

Image *Image::CreateFromSkImage(sk_sp<SkImage> skimage)
{
    if (!skimage) {
        return nullptr;
    }

    Image *img = new Image();

    img->m_Image = skimage;

    return img;
}

size_t Image::getSize() const
{
    return static_cast<size_t>(m_Image->width()) * m_Image->height() * 4;
}

sk_sp<SkData> Image::getPNG()
{
#ifdef NIDIUM_GRAPHITE
    if (m_Image->isTextureBacked()) {
        SkBitmap pixels;

        if (!pixels.tryAllocPixels(m_Image->imageInfo())
            || !ReadGPUPixels(SkiaContext::GetGrContext(), m_Image.get(), pixels.info(), pixels.getPixels(),
                              pixels.rowBytes(), 0, 0)) {
            return nullptr;
        }

        return SkPngEncoder::Encode(nullptr, pixels.asImage().get(), {});
    }

    return SkPngEncoder::Encode(nullptr, m_Image.get(), {});
#else
    return SkPngEncoder::Encode(SkiaContext::GetGrContext(), m_Image.get(), {});
#endif
}

int Image::getWidth()
{
    return m_Image->width();
}

int Image::getHeight()
{
    return m_Image->height();
}

bool Image::readPixels(unsigned char *buf, bool flipY, bool premultiply)
{
    if (!m_Image) {
        return false;
    }

    size_t rowBytes = m_Image->width() * 4;
    int height      = m_Image->height();

    if (!ReadGPUPixels(
            SkiaContext::GetGrContext(), m_Image.get(),
            SkImageInfo::Make(m_Image->width(), height, kRGBA_8888_SkColorType,
                              premultiply ? kPremul_SkAlphaType
                                          : kUnpremul_SkAlphaType),
            buf, rowBytes, 0, 0)) {
        return false;
    }

    if (flipY) {
        for (int top = 0, bottom = height - 1; top < bottom; top++, bottom--) {
            std::swap_ranges(buf + top * rowBytes, buf + (top + 1) * rowBytes,
                             buf + bottom * rowBytes);
        }
    }

    return true;
}

} // namespace Graphics
} // namespace Nidium
