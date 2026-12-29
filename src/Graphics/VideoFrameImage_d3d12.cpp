/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The frames decoded by D3D11VA, when the window is drawn with Direct3D 12 : the video processor of D3D11 converts
    each one to RGBA (VideoConverter) in a texture Skia opens too. Nothing is copied, and nobody waits : D3D11
    signals a fence once a frame is converted, and it's the queue of Skia that waits for it.

    A texture is the one of its image until nobody has it, then another frame's, of any video of this size, once the
    GPU did what Skia asked meanwhile. Everything runs on the main thread ; the immediate context of the D3D11 device
    is the one of the decoding threads too, under the lock of FFmpeg.
*/
#include <windows.h>
#include <d3d11_4.h>
#include <dxgi1_2.h>

#include <algorithm>
#include <atomic>
#include <memory>
#include <vector>

#include "Core/Utils.h"
#include "Graphics/D3D12Context.h"
#include "Graphics/VideoConverter_win.h"
#include "Graphics/VideoFrameImage.h"

extern "C" {
#include <libavutil/frame.h>
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_d3d11va.h>
}

namespace Nidium {
namespace Graphics {

namespace {

/* How long a texture stays without being used */
const uint64_t kIdleMs = 2000;

struct Texture
{
    VideoConverter::Target target;
    /* The same memory for Skia, to give back */
    SkiaTexture shared;
    int width = 0, height = 0;
    /* What was made of it last, until nobody else has it */
    sk_sp<SkImage> image;
    /* The submission of Skia after which it isn't read */
    uint64_t read   = 0;
    uint64_t usedAt = 0;

    ~Texture()
    {
        image.reset();
        D3D12Context::ReleaseTexture(shared);
        target.release();
    }

    /* Nobody has its image anymore, and the GPU doesn't read it */
    bool isFree()
    {
        if (image) {
            if (!image->unique()) {
                return false;
            }

            /* What Skia recorded with it can still wait to be sent */
            image.reset();
            read = D3D12Context::LastSubmission() + 1;
        }

        return D3D12Context::IsDone(read);
    }
};

struct Frames
{
    std::unique_ptr<VideoConverter> converter;
    ID3D11DeviceContext4 *context = nullptr;
    ID3D11Fence *fence            = nullptr;
    HANDLE handle                 = nullptr;
    uint64_t value                = 0;
    std::vector<std::unique_ptr<Texture>> textures;

    ~Frames()
    {
        textures.clear();
        ReleaseCOM(fence);
        ReleaseCOM(context);

        if (handle) {
            CloseHandle(handle);
        }
    }

    bool start(ID3D11Device *device);
    Texture *take(SkiaGPU *gpu, int width, int height);
};

std::atomic<bool> g_Drawable{ true };
/* As long as the process, or the device : what's shown can be read until its end */
Frames *g_Frames = nullptr;

bool Frames::start(ID3D11Device *device)
{
    ID3D11Device5 *device5         = nullptr;
    ID3D11DeviceContext *immediate = nullptr;
    IDXGIDevice *dxgi              = nullptr;
    IDXGIAdapter *adapter          = nullptr;
    DXGI_ADAPTER_DESC desc         = {};
    LUID skia                      = {};

    /* A texture is only shared on its GPU */
    bool ok = D3D12Context::AdapterID(&skia) && SUCCEEDED(device->QueryInterface(IID_PPV_ARGS(&dxgi)))
              && SUCCEEDED(dxgi->GetAdapter(&adapter)) && SUCCEEDED(adapter->GetDesc(&desc))
              && desc.AdapterLuid.LowPart == skia.LowPart && desc.AdapterLuid.HighPart == skia.HighPart;

    device->GetImmediateContext(&immediate);

    ok = ok && SUCCEEDED(device->QueryInterface(IID_PPV_ARGS(&device5)))
         && SUCCEEDED(immediate->QueryInterface(IID_PPV_ARGS(&context)))
         && SUCCEEDED(device5->CreateFence(0, D3D11_FENCE_FLAG_SHARED, IID_PPV_ARGS(&fence)))
         && SUCCEEDED(fence->CreateSharedHandle(nullptr, GENERIC_ALL, nullptr, &handle))
         && (converter = VideoConverter::Create(device));

    ReleaseCOM(adapter);
    ReleaseCOM(dxgi);
    ReleaseCOM(immediate);
    ReleaseCOM(device5);

    return ok;
}

/* The one that waits for the longest time */
Texture *Frames::take(SkiaGPU *gpu, int width, int height)
{
    for (size_t i = 0; i < textures.size(); i++) {
        Texture *texture = textures[i].get();

        if (texture->width == width && texture->height == height && texture->isFree()) {
            std::rotate(textures.begin() + i, textures.begin() + i + 1, textures.end());

            return texture;
        }
    }

    std::unique_ptr<Texture> texture = std::make_unique<Texture>();
    CD3D11_TEXTURE2D_DESC shape(DXGI_FORMAT_R8G8B8A8_UNORM, width, height, 1, 1,
                                D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE, D3D11_USAGE_DEFAULT, 0, 1, 0,
                                D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE);

    texture->width  = width;
    texture->height = height;

    if (FAILED(converter->getDevice()->CreateTexture2D(&shape, nullptr, &texture->target.m_Texture))
        || !D3D12Context::WrapTexture(gpu, texture->target.m_Texture, &texture->shared)) {
        return nullptr;
    }

    textures.push_back(std::move(texture));

    return textures.back().get();
}

} // namespace

bool D3D11FramesDrawable()
{
    return g_Drawable;
}

void D3D11SweepFrames(uint64_t nowMs)
{
    if (g_Frames) {
        std::erase_if(g_Frames->textures, [nowMs](const std::unique_ptr<Texture> &texture) {
            return nowMs - texture->usedAt > kIdleMs && texture->isFree();
        });
    }
}

void D3D11DropFrames()
{
    delete g_Frames;
    g_Frames   = nullptr;
    g_Drawable = true;
}

sk_sp<SkImage> D3D11FrameImage(SkiaGPU *gpu, const AVFrame *frame)
{
    if (!gpu || !frame->hw_frames_ctx || !frame->data[0] || !g_Drawable) {
        return nullptr;
    }

    AVHWFramesContext *frames      = (AVHWFramesContext *)frame->hw_frames_ctx->data;
    AVD3D11VADeviceContext *device = (AVD3D11VADeviceContext *)frames->device_ctx->hwctx;

    if (!g_Frames) {
        g_Frames = new Frames();

        if (!g_Frames->start(device->device)) {
            ndm_log(NDM_LOG_INFO, "Video", "The frames of the decoder can't be drawn by the GPU : copied to memory");
            g_Drawable = false;
        }
    }

    if (!g_Drawable || g_Frames->converter->getDevice() != device->device) {
        return nullptr;
    }

    Texture *texture = g_Frames->take(gpu, frame->width, frame->height);

    if (!texture) {
        return nullptr;
    }

    texture->usedAt = Core::Utils::GetTick(true);

    device->lock(device->lock_ctx);

    const bool ok = g_Frames->converter->convert(frame, &texture->target)
                    && SUCCEEDED(g_Frames->context->Signal(g_Frames->fence, ++g_Frames->value));

    /* The GPU gets it now : Skia would wait for what was never asked otherwise */
    g_Frames->context->Flush();
    device->unlock(device->lock_ctx);

    if (!ok || !D3D12Context::WaitFor(g_Frames->handle, g_Frames->value)) {
        return nullptr;
    }

    /* Another image each time : it has other pixels */
    texture->image = WrapGPUTexture(gpu, texture->shared, false, kRGBA_8888_SkColorType, kOpaque_SkAlphaType);

    return texture->image;
}

} // namespace Graphics
} // namespace Nidium
