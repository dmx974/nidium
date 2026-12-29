/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    What isn't drawn by Skia, on Windows : a texture of the Direct3D 11 device of nidium, shared by a handle, that
    Skia has as one of Direct3D 12 (D3D12Context).
*/
#include "Graphics/SharedImage.h"

#include <windows.h>
#include <d3d11.h>
#include <wrl/client.h>

#include "Core/Utils.h"
#include "Graphics/D3D12Context.h"
#include "Graphics/SkiaContext.h"

using Microsoft::WRL::ComPtr;

namespace Nidium {
namespace Graphics {

static ID3D11Texture2D *MakeTexture(int width, int height, SharedImage::Format format, int flags)
{
    ID3D11Device *device     = D3D12Context::Device();
    ID3D11Texture2D *texture = nullptr;
    DXGI_FORMAT direct       = DXGI_FORMAT_B8G8R8A8_UNORM;

    if (format == SharedImage::kRGBA8_Format) {
        direct = DXGI_FORMAT_R8G8B8A8_UNORM;
    } else if (format == SharedImage::kRGBA16F_Format) {
        direct = DXGI_FORMAT_R16G16B16A16_FLOAT;
    }

    CD3D11_TEXTURE2D_DESC shape(direct, width, height, 1, 1,
                                D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE, D3D11_USAGE_DEFAULT, 0, 1, 0,
                                D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE);

    if (!device) {
        return nullptr;
    }

    if (flags & SharedImage::kStorage_Flag) {
        /* Refused for the formats the GPU can't write this way : Dawn then refuses the usage */
        shape.BindFlags |= D3D11_BIND_UNORDERED_ACCESS;

        if (SUCCEEDED(device->CreateTexture2D(&shape, nullptr, &texture))) {
            return texture;
        }

        shape.BindFlags &= ~D3D11_BIND_UNORDERED_ACCESS;
    }

    return SUCCEEDED(device->CreateTexture2D(&shape, nullptr, &texture)) ? texture : nullptr;
}

bool SharedImage::create(int width, int height, Format format, int flags)
{
    this->reset();

    m_Width  = nidium_max(width, 1);
    m_Height = nidium_max(height, 1);
    m_Format = format;
    m_Handle = MakeTexture(m_Width, m_Height, m_Format, flags);

    return m_Handle != nullptr;
}

void SharedImage::clear()
{
    ID3D11Device *device = D3D12Context::Device();
    ComPtr<ID3D11RenderTargetView> view;
    ComPtr<ID3D11DeviceContext> context;
    const float nothing[4] = { 0, 0, 0, 0 };

    if (!m_Handle || !device || FAILED(device->CreateRenderTargetView(m_Handle, nullptr, &view))) {
        return;
    }

    device->GetImmediateContext(&context);
    context->ClearRenderTargetView(view.Get(), nothing);
    D3D12Context::Drawn();
}

void SharedImage::reset()
{
    m_Image.reset();

    if (m_Handle) {
        m_Handle->Release();
        m_Handle = nullptr;
    }
}

sk_sp<SkImage> SharedImage::image(bool bottomUp, bool opaque, bool straight)
{
    if (m_Image) {
        return m_Image;
    }

    SkiaGPU *gpu = SkiaContext::GetGrContext();
    SkiaTexture texture;

    if (!gpu || !m_Handle || !D3D12Context::WrapTexture(gpu, m_Handle, &texture)) {
        return nullptr;
    }

    /* Unknown : Skia reads its alpha as one */
    SkAlphaType alpha  = opaque ? kUnknown_SkAlphaType : (straight ? kUnpremul_SkAlphaType : kPremul_SkAlphaType);
    SkColorType colors = kBGRA_8888_SkColorType;

    if (m_Format == kRGBA8_Format) {
        colors = kRGBA_8888_SkColorType;
    } else if (m_Format == kRGBA16F_Format) {
        colors = kRGBA_F16_SkColorType;
    }

    m_Image = WrapGPUTexture(gpu, texture, bottomUp, colors, alpha);
    /* The image has its reference */
    D3D12Context::ReleaseTexture(texture);

    return m_Image;
}

} // namespace Graphics
} // namespace Nidium
