/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/* <wincodec.h> uses what NOGDI leaves out of <windows.h> */
#undef NOGDI

#include "Graphics/ImageGenerator_win.h"

#include <windows.h>
#include <objbase.h>
#include <wincodec.h>

#include <climits>

#include "include/codec/SkEncodedOrigin.h"
#include "include/core/SkImageInfo.h"
#include "include/core/SkPixmap.h"
#include "src/codec/SkPixmapUtilsPriv.h"

/*
    The images of nidium on Windows are decoded by the Windows Imaging
    Component (WIC). Until December 2026 through the generator of Skia
    (SkImageGeneratorWIC), which gives the decoders the encoded data through a
    stream of its own (SkIStream) : one that can't seek backwards from where it
    is (a negative distance is read as a huge positive one, and fails). The
    decoders that come with Windows never ask for that, the WebP one of
    Microsoft does : no WebP image was decoded ("Invalid data"), with the codec
    installed. The decoders are given a stream of WIC here, on the memory of
    the data.

    Otherwise as Skia does : the first frame, its orientation (EXIF), pixels
    converted to premultiplied (or not) BGRA of 8 bits when they are asked.
*/

namespace Nidium {
namespace Graphics {

namespace {

template <typename T>
class ComRef
{
public:
    ComRef() = default;
    ComRef(const ComRef &) = delete;
    ComRef &operator=(const ComRef &) = delete;

    ~ComRef()
    {
        if (m_Ptr) {
            m_Ptr->Release();
        }
    }

    T **out()
    {
        return &m_Ptr;
    }

    T *get() const
    {
        return m_Ptr;
    }

    T *operator->() const
    {
        return m_Ptr;
    }

    T *release()
    {
        T *ptr = m_Ptr;

        m_Ptr = nullptr;

        return ptr;
    }

    void take(T *ptr)
    {
        m_Ptr = ptr;
    }

private:
    T *m_Ptr = nullptr;
};

/* The formats that have no alpha : everything else may have some */
bool IsOpaque(const WICPixelFormatGUID &format)
{
    static const WICPixelFormatGUID *const opaque[] = {
        &GUID_WICPixelFormat16bppBGR555,         &GUID_WICPixelFormat16bppBGR565,
        &GUID_WICPixelFormat32bppBGR101010,      &GUID_WICPixelFormatBlackWhite,
        &GUID_WICPixelFormat2bppGray,            &GUID_WICPixelFormat4bppGray,
        &GUID_WICPixelFormat8bppGray,            &GUID_WICPixelFormat16bppGray,
        &GUID_WICPixelFormat16bppGrayFixedPoint, &GUID_WICPixelFormat16bppGrayHalf,
        &GUID_WICPixelFormat32bppGrayFloat,      &GUID_WICPixelFormat32bppGrayFixedPoint,
        &GUID_WICPixelFormat32bppRGBE,           &GUID_WICPixelFormat24bppRGB,
        &GUID_WICPixelFormat24bppBGR,            &GUID_WICPixelFormat32bppBGR,
        &GUID_WICPixelFormat48bppRGB,            &GUID_WICPixelFormat48bppBGR,
        &GUID_WICPixelFormat48bppRGBFixedPoint,  &GUID_WICPixelFormat48bppBGRFixedPoint,
        &GUID_WICPixelFormat48bppRGBHalf,        &GUID_WICPixelFormat64bppRGBFixedPoint,
        &GUID_WICPixelFormat64bppRGBHalf,        &GUID_WICPixelFormat96bppRGBFixedPoint,
        &GUID_WICPixelFormat128bppRGBFloat,      &GUID_WICPixelFormat128bppRGBFixedPoint,
        &GUID_WICPixelFormat32bppRGB,            &GUID_WICPixelFormat64bppRGB,
        &GUID_WICPixelFormat96bppRGBFloat,       &GUID_WICPixelFormat32bppCMYK,
        &GUID_WICPixelFormat64bppCMYK,           &GUID_WICPixelFormat8bppY,
        &GUID_WICPixelFormat8bppCb,              &GUID_WICPixelFormat8bppCr,
        &GUID_WICPixelFormat16bppCbCr
    };

    for (const WICPixelFormatGUID *known : opaque) {
        if (IsEqualGUID(*known, format)) {
            return true;
        }
    }

    return false;
}

class WICImageGenerator : public SkImageGenerator
{
public:
    WICImageGenerator(const SkImageInfo &info, sk_sp<const SkData> data, IWICImagingFactory *factory,
                      IWICBitmapSource *source, SkEncodedOrigin origin)
        : SkImageGenerator(info), m_Data(std::move(data)), m_Origin(origin)
    {
        m_Factory.take(factory);
        m_Source.take(source);
    }

protected:
    sk_sp<const SkData> onRefEncodedData() override
    {
        return m_Data;
    }

    bool onGetPixels(const SkImageInfo &info, void *pixels, size_t rowBytes, const Options &) override
    {
        if (info.colorType() != kN32_SkColorType) {
            return false;
        }

        ComRef<IWICFormatConverter> converter;

        if (FAILED(m_Factory->CreateFormatConverter(converter.out()))) {
            return false;
        }

        const GUID format = info.alphaType() == kUnpremul_SkAlphaType ? GUID_WICPixelFormat32bppBGRA
                                                                      : GUID_WICPixelFormat32bppPBGRA;

        if (FAILED(converter->Initialize(m_Source.get(), format, WICBitmapDitherTypeNone, nullptr, 0.0,
                                         WICBitmapPaletteTypeCustom))) {
            return false;
        }

        IWICBitmapSource *converted = converter.get();
        auto decode                 = [converted](const SkPixmap &pixmap) {
            const UINT stride = static_cast<UINT>(pixmap.rowBytes());

            return SUCCEEDED(converted->CopyPixels(nullptr, stride, stride * pixmap.height(),
                                                   static_cast<BYTE *>(pixmap.writable_addr())));
        };

        return SkPixmapUtils::Orient(SkPixmap(info, pixels, rowBytes), m_Origin, decode);
    }

private:
    /* The decoder reads it when the pixels are asked : released after what reads it */
    sk_sp<const SkData> m_Data;
    ComRef<IWICImagingFactory> m_Factory;
    ComRef<IWICBitmapSource> m_Source;
    SkEncodedOrigin m_Origin;
};

} // namespace

std::unique_ptr<SkImageGenerator> MakeWICImageGenerator(sk_sp<const SkData> data)
{
    if (!data || data->size() == 0 || data->size() > MAXDWORD) {
        return nullptr;
    }

    ComRef<IWICImagingFactory> factory;

    if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                                IID_PPV_ARGS(factory.out())))) {
        return nullptr;
    }

    /* A stream of WIC on the memory of the data, which the generator keeps : nothing is copied */
    ComRef<IWICStream> stream;

    if (FAILED(factory->CreateStream(stream.out()))
        || FAILED(stream->InitializeFromMemory(static_cast<BYTE *>(const_cast<void *>(data->data())),
                                               static_cast<DWORD>(data->size())))) {
        return nullptr;
    }

    ComRef<IWICBitmapDecoder> decoder;

    if (FAILED(factory->CreateDecoderFromStream(stream.get(), nullptr, WICDecodeMetadataCacheOnDemand,
                                                decoder.out()))) {
        return nullptr;
    }

    ComRef<IWICBitmapFrameDecode> frame;

    if (FAILED(decoder->GetFrame(0, frame.out()))) {
        return nullptr;
    }

    /* The orientation of a JPEG. BMP and ICO have no metadata : not an error */
    SkEncodedOrigin origin = kDefault_SkEncodedOrigin;
    ComRef<IWICMetadataQueryReader> metadata;

    if (SUCCEEDED(frame->GetMetadataQueryReader(metadata.out()))) {
        PROPVARIANT value;

        PropVariantInit(&value);

        if (SUCCEEDED(metadata->GetMetadataByName(L"/app1/ifd/{ushort=274}", &value)) && value.vt == VT_UI2
            && value.uiVal >= kTopLeft_SkEncodedOrigin && value.uiVal <= kLast_SkEncodedOrigin) {
            origin = static_cast<SkEncodedOrigin>(value.uiVal);
        }

        PropVariantClear(&value);
    }

    ComRef<IWICBitmapSource> source;
    UINT width = 0, height = 0;
    WICPixelFormatGUID format;

    if (FAILED(frame->QueryInterface(IID_PPV_ARGS(source.out()))) || FAILED(source->GetSize(&width, &height))
        || FAILED(source->GetPixelFormat(&format)) || width == 0 || height == 0 || width > INT_MAX
        || height > INT_MAX) {
        return nullptr;
    }

    SkImageInfo info = SkImageInfo::MakeS32(static_cast<int>(width), static_cast<int>(height),
                                            IsOpaque(format) ? kOpaque_SkAlphaType : kPremul_SkAlphaType);

    if (SkEncodedOriginSwapsWidthHeight(origin)) {
        info = SkPixmapUtils::SwapWidthHeight(info);
    }

    return std::unique_ptr<SkImageGenerator>(
        new WICImageGenerator(info, std::move(data), factory.release(), source.release(), origin));
}

} // namespace Graphics
} // namespace Nidium
