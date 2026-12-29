/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The images of a canvas that WebGPU draws, on Windows when the window is drawn with Direct3D 12 : two textures
    used in turn, that the device of the application and the one of Skia both open. Nothing is copied, and nobody
    waits but the GPU :
      - an access begins once Skia has read the texture (the fence of what Skia sends) ;
      - what Skia sends next waits for the end of the access (the fence of the device of the application).
*/
#include "Graphics/GPUSwapChain.h"

#include <windows.h>

#include "Core/Utils.h"
#include "Graphics/D3D12Context.h"

namespace Nidium {
namespace Graphics {

const WGPUFeatureName GPUSwapChain::kFeatures[2]
    = { WGPUFeatureName_SharedTextureMemoryDXGISharedHandle, WGPUFeatureName_SharedFenceDXGISharedHandle };

bool GPUSwapChain::IsSupportedFormat(WGPUTextureFormat format)
{
    return format == WGPUTextureFormat_BGRA8Unorm || format == WGPUTextureFormat_RGBA8Unorm
           || format == WGPUTextureFormat_RGBA16Float;
}

GPUSwapChain::GPUSwapChain(const Config &config) : m_Config(config)
{
    m_Config.width  = nidium_max(m_Config.width, 1);
    m_Config.height = nidium_max(m_Config.height, 1);

    wgpuDeviceAddRef(m_Config.device);
}

GPUSwapChain::~GPUSwapChain()
{
    if (m_Texture) {
        if (m_Accessed) {
            WGPUSharedTextureMemoryEndAccessState state = WGPU_SHARED_TEXTURE_MEMORY_END_ACCESS_STATE_INIT;

            if (wgpuSharedTextureMemoryEndAccess(m_Buffers[m_Back].memory, m_Texture, &state) == WGPUStatus_Success) {
                wgpuSharedTextureMemoryEndAccessStateFreeMembers(state);
            }
        }

        wgpuTextureDestroy(m_Texture);
        wgpuTextureRelease(m_Texture);
    }

    for (Buffer &buffer : m_Buffers) {
        buffer.image.reset();

        if (buffer.memory) {
            wgpuSharedTextureMemoryRelease(buffer.memory);
        }
    }

    if (m_Read) {
        wgpuSharedFenceRelease(m_Read);
    }

    wgpuDeviceRelease(m_Config.device);
}

/* The texture of a buffer, and what makes it memory of the device */
bool GPUSwapChain::prepare(Buffer &buffer)
{
    SharedImage::Format format = SharedImage::kBGRA8_Format;

    if (buffer.memory) {
        return true;
    }

    if (m_Config.format == WGPUTextureFormat_RGBA8Unorm) {
        format = SharedImage::kRGBA8_Format;
    } else if (m_Config.format == WGPUTextureFormat_RGBA16Float) {
        format = SharedImage::kRGBA16F_Format;
    }

    if (!m_Read && D3D12Context::Fence()) {
        WGPUSharedFenceDXGISharedHandleDescriptor handle = WGPU_SHARED_FENCE_DXGI_SHARED_HANDLE_DESCRIPTOR_INIT;
        WGPUSharedFenceDescriptor descriptor             = WGPU_SHARED_FENCE_DESCRIPTOR_INIT;

        handle.handle          = D3D12Context::Fence();
        descriptor.nextInChain = &handle.chain;
        m_Read                 = wgpuDeviceImportSharedFence(m_Config.device, &descriptor);
    }

    if (!buffer.image.handle()
        && !buffer.image.create(m_Config.width, m_Config.height, format,
                                m_Config.usage & WGPUTextureUsage_StorageBinding ? SharedImage::kStorage_Flag : 0)) {
        return false;
    }

    WGPUSharedTextureMemoryDXGISharedHandleDescriptor texture
        = WGPU_SHARED_TEXTURE_MEMORY_DXGI_SHARED_HANDLE_DESCRIPTOR_INIT;
    WGPUSharedTextureMemoryDescriptor descriptor = WGPU_SHARED_TEXTURE_MEMORY_DESCRIPTOR_INIT;

    if (!(texture.handle = D3D12Context::Share(buffer.image.handle()))) {
        return false;
    }

    descriptor.nextInChain = &texture.chain;

    /* An error object when the device can't (it doesn't have the feature, it's lost, it's another GPU) */
    buffer.memory = wgpuDeviceImportSharedTextureMemory(m_Config.device, &descriptor);
    CloseHandle(texture.handle);

    return buffer.memory != nullptr;
}

WGPUTexture GPUSwapChain::acquire()
{
    if (m_Texture) {
        return m_Texture;
    }

    m_Back = m_Front == 0 ? 1 : 0;

    Buffer &buffer                  = m_Buffers[m_Back];
    WGPUTextureDescriptor descriptor = WGPU_TEXTURE_DESCRIPTOR_INIT;

    descriptor.usage           = m_Config.usage;
    descriptor.dimension       = WGPUTextureDimension_2D;
    descriptor.size            = { static_cast<uint32_t>(m_Config.width), static_cast<uint32_t>(m_Config.height), 1 };
    descriptor.format          = m_Config.format;
    descriptor.viewFormatCount = m_Config.viewFormats.size();
    descriptor.viewFormats     = m_Config.viewFormats.data();

    m_Accessed = false;

    if (!this->prepare(buffer)) {
        /* No memory for it : a texture that is an error, as the device would give */
        descriptor.usage = WGPUTextureUsage_None;
        m_Texture        = wgpuDeviceCreateTexture(m_Config.device, &descriptor);

        return m_Texture;
    }

    if (!(m_Texture = wgpuSharedTextureMemoryCreateTexture(buffer.memory, &descriptor))) {
        return nullptr;
    }

    /* Not initialized : Dawn clears it before its first use, unless that use is a pass that clears it */
    WGPUSharedTextureMemoryBeginAccessDescriptor begin = WGPU_SHARED_TEXTURE_MEMORY_BEGIN_ACCESS_DESCRIPTOR_INIT;
    const uint64_t read                                = D3D12Context::LastSubmission();

    begin.concurrentRead = false;
    begin.initialized    = false;

    if (m_Read && !D3D12Context::IsDone(read)) {
        begin.fenceCount         = 1;
        begin.fences             = &m_Read;
        begin.signaledValueCount = 1;
        begin.signaledValues     = &read;
    }

    m_Accessed = wgpuSharedTextureMemoryBeginAccess(buffer.memory, m_Texture, &begin) == WGPUStatus_Success;

    return m_Texture;
}

bool GPUSwapChain::present()
{
    if (!m_Texture) {
        return false;
    }

    Buffer &buffer = m_Buffers[m_Back];
    bool drawn = false, ended = false;

    if (m_Accessed) {
        WGPUSharedTextureMemoryEndAccessState state = WGPU_SHARED_TEXTURE_MEMORY_END_ACCESS_STATE_INIT;

        /* Submits what uses the texture */
        if (wgpuSharedTextureMemoryEndAccess(buffer.memory, m_Texture, &state) == WGPUStatus_Success) {
            ended = true;
            drawn = state.initialized;

            for (size_t i = 0; drawn && i < state.fenceCount; i++) {
                WGPUSharedFenceDXGISharedHandleExportInfo handle
                    = WGPU_SHARED_FENCE_DXGI_SHARED_HANDLE_EXPORT_INFO_INIT;
                WGPUSharedFenceExportInfo info = WGPU_SHARED_FENCE_EXPORT_INFO_INIT;

                info.nextInChain = &handle.chain;

                /* (the handle stays the one of the fence) */
                wgpuSharedFenceExportInfo(state.fences[i], &info);
                D3D12Context::WaitFor(handle.handle, state.signaledValues[i]);
            }

            wgpuSharedTextureMemoryEndAccessStateFreeMembers(state);
        }
    }

    wgpuTextureDestroy(m_Texture);
    wgpuTextureRelease(m_Texture);

    m_Texture  = nullptr;
    m_Accessed = false;

    if (!ended) {
        /* A device that is lost, a texture that is an error : the image stays what it was */
        return false;
    }

    if (!drawn) {
        /* Transparent black, not what the texture had two images ago */
        buffer.image.clear();
    }

    m_Front = m_Back;
    m_Version++;

    return true;
}

sk_sp<SkImage> GPUSwapChain::image()
{
    /* The first row of a texture of WebGPU is the top one */
    return m_Front < 0 ? nullptr : m_Buffers[m_Front].image.image(false, m_Config.opaque);
}

} // namespace Graphics
} // namespace Nidium
