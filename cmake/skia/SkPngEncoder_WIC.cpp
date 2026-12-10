/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// SkPngEncoder implemented with WIC (Windows Imaging Component) rather than libpng
#include "src/utils/win/SkAutoCoInitialize.h"
#include "src/utils/win/SkTScopedComPtr.h"

#include <wincodec.h>

#include "include/core/SkBitmap.h"
#include "include/core/SkColorSpace.h"
#include "include/core/SkData.h"
#include "include/core/SkImage.h"
#include "include/core/SkPixmap.h"
#include "include/core/SkStream.h"
#include "include/encode/SkPngEncoder.h"

namespace SkPngEncoder {

sk_sp<SkData> Encode(const SkPixmap &src, const Options &)
{
    if (src.width() <= 0 || src.height() <= 0) {
        return nullptr;
    }

    // PNG isn't premultiplied. WIC's PNG encoder takes BGRA on every version of Windows
    SkImageInfo info = SkImageInfo::Make(src.dimensions(), kBGRA_8888_SkColorType,
        src.isOpaque() ? kOpaque_SkAlphaType : kUnpremul_SkAlphaType, src.refColorSpace());
    SkBitmap pixels;

    if (!pixels.tryAllocPixels(info) || !src.readPixels(pixels.pixmap())) {
        return nullptr;
    }

    SkAutoCoInitialize com;
    if (!com.succeeded()) {
        return nullptr;
    }

    SkTScopedComPtr<IWICImagingFactory> factory;
    SkTScopedComPtr<IStream> stream;
    SkTScopedComPtr<IWICBitmapEncoder> encoder;
    SkTScopedComPtr<IWICBitmapFrameEncode> frame;

    if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                                IID_PPV_ARGS(&factory)))
        || FAILED(CreateStreamOnHGlobal(nullptr, TRUE, &stream))
        || FAILED(factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder))
        || FAILED(encoder->Initialize(stream.get(), WICBitmapEncoderNoCache))
        || FAILED(encoder->CreateNewFrame(&frame, nullptr))
        || FAILED(frame->Initialize(nullptr))
        || FAILED(frame->SetSize(info.width(), info.height()))) {
        return nullptr;
    }

    WICPixelFormatGUID format = src.isOpaque() ? GUID_WICPixelFormat32bppBGR
                                               : GUID_WICPixelFormat32bppBGRA;
    if (FAILED(frame->SetPixelFormat(&format))
        || FAILED(frame->WritePixels(info.height(), static_cast<UINT>(pixels.rowBytes()),
                                     static_cast<UINT>(pixels.computeByteSize()),
                                     static_cast<BYTE *>(pixels.getPixels())))
        || FAILED(frame->Commit()) || FAILED(encoder->Commit())) {
        return nullptr;
    }

    // The PNG file is in the memory of the stream
    HGLOBAL memory;
    STATSTG stat;
    if (FAILED(GetHGlobalFromStream(stream.get(), &memory))
        || FAILED(stream->Stat(&stat, STATFLAG_NONAME))) {
        return nullptr;
    }

    void *data = GlobalLock(memory);
    if (!data) {
        return nullptr;
    }
    sk_sp<SkData> ret = SkData::MakeWithCopy(data, static_cast<size_t>(stat.cbSize.QuadPart));
    GlobalUnlock(memory);

    return ret;
}

bool Encode(SkWStream *dst, const SkPixmap &src, const Options &options)
{
    sk_sp<SkData> data = Encode(src, options);

    return data && dst->write(data->data(), data->size());
}

sk_sp<SkData> Encode(GrDirectContext *ctx, const SkImage *img, const Options &options)
{
    SkBitmap pixels;

    if (!img || !pixels.tryAllocPixels(img->imageInfo().makeColorType(kRGBA_8888_SkColorType))
        || !img->readPixels(ctx, pixels.pixmap(), 0, 0)) {
        return nullptr;
    }

    return Encode(pixels.pixmap(), options);
}

} // namespace SkPngEncoder
