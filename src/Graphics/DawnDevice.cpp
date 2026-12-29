/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/DawnDevice.h"

#include <stdint.h>
#include <stdlib.h>

#include <vector>

#include "Binding/WebGPUPlatform.h"
#include "Core/Utils.h"

namespace Nidium {
namespace Graphics {

/* Without them nothing works */
static const WGPUFeatureName kNeeded[] = {
    WGPUFeatureName_ImplicitDeviceSynchronization,
#ifdef __APPLE__
    /* The images of the window, and what WebGL and WebGPU draw */
    WGPUFeatureName_SharedTextureMemoryIOSurface,
    WGPUFeatureName_SharedFenceMTLSharedEvent,
#elif defined(_WIN32)
    /* The image of the window, a texture of nidium's, and what ANGLE, Dawn (WebGPU) or a video draw with other devices */
    WGPUFeatureName_SharedTextureMemoryDXGISharedHandle,
#endif
};

/* What Graphite uses when it's there (DawnCaps.cpp), and what nidium gives it */
static const WGPUFeatureName kUsed[] = {
    WGPUFeatureName_DawnLoadResolveTexture,
    WGPUFeatureName_DawnPartialLoadResolveTexture,
    WGPUFeatureName_TransientAttachments,
    WGPUFeatureName_MSAARenderToSingleSampled,
    WGPUFeatureName_DualSourceBlending,
    WGPUFeatureName_ShaderF16,
    WGPUFeatureName_BufferMapExtendedUsages,
    WGPUFeatureName_DawnTexelCopyBufferRowAlignment,
    WGPUFeatureName_DawnAllowUndefinedLoadStoreOp,
    WGPUFeatureName_RenderPassRenderArea,
    /* The picture of a canvas whose alpha is ignored */
    WGPUFeatureName_TextureComponentSwizzle,
    /* The frames of a video, and their planes of 16 bits */
    WGPUFeatureName_DawnMultiPlanarFormats,
    WGPUFeatureName_MultiPlanarFormatP010,
    WGPUFeatureName_Unorm16TextureFormats,
};

static void Log(const char *what, WGPUStringView message)
{
    ndm_logf(NDM_LOG_ERROR, "DawnDevice", "%s : %.*s", what, static_cast<int>(message.length),
             message.data ? message.data : "");
}

/* Waits for |future|, whose callback is then called */
static bool Wait(WGPUInstance instance, WGPUFuture future)
{
    WGPUFutureWaitInfo info = WGPU_FUTURE_WAIT_INFO_INIT;

    info.future = future;

    return wgpuInstanceWaitAny(instance, 1, &info, UINT64_MAX) == WGPUWaitStatus_Success;
}

std::unique_ptr<DawnDevice> DawnDevice::Create(WGPUBackendType backend, WGPUChainedStruct *chain,
                                               void (*lost)())
{
    std::unique_ptr<DawnDevice> self(new DawnDevice());

    /* What it compiles is kept with what WebGPU does */
    if (!(self->m_Instance = Binding::CreateGPUInstance())) {
        ndm_log(NDM_LOG_ERROR, "DawnDevice", "No instance of Dawn");
        return nullptr;
    }

    WGPUAdapter adapter                       = nullptr;
    WGPURequestAdapterOptions options         = WGPU_REQUEST_ADAPTER_OPTIONS_INIT;
    WGPURequestAdapterCallbackInfo onAdapter = WGPU_REQUEST_ADAPTER_CALLBACK_INFO_INIT;

    options.nextInChain = chain;
    options.backendType = backend;
    onAdapter.mode      = WGPUCallbackMode_WaitAnyOnly;
    onAdapter.userdata1 = &adapter;
    onAdapter.callback  = [](WGPURequestAdapterStatus, WGPUAdapter found, WGPUStringView message, void *out, void *) {
        if (!found) {
            Log("No adapter", message);
        }

        *static_cast<WGPUAdapter *>(out) = found;
    };

    if (!Wait(self->m_Instance, wgpuInstanceRequestAdapter(self->m_Instance, &options, onAdapter)) || !adapter) {
        return nullptr;
    }

    std::vector<WGPUFeatureName> features;

    for (WGPUFeatureName feature : kNeeded) {
        /* The device is refused without it, with its name */
        features.push_back(feature);
    }

    for (WGPUFeatureName feature : kUsed) {
        if (wgpuAdapterHasFeature(adapter, feature)) {
            features.push_back(feature);
        }
    }

    /*
        What Skia sends is right, and checking it takes time : not done, unless it's asked for
        (NIDIUM_DAWN_VALIDATION=1, for the tests)
    */
    const char *const unchecked[]     = { "skip_validation", "disable_robustness" };
    WGPUDawnTogglesDescriptor toggles = WGPU_DAWN_TOGGLES_DESCRIPTOR_INIT;
    WGPULimits limits                 = WGPU_LIMITS_INIT;
    WGPUDeviceDescriptor descriptor   = WGPU_DEVICE_DESCRIPTOR_INIT;

    if (!getenv("NIDIUM_DAWN_VALIDATION")) {
        toggles.enabledToggleCount = sizeof(unchecked) / sizeof(unchecked[0]);
        toggles.enabledToggles     = unchecked;
    }

    wgpuAdapterGetLimits(adapter, &limits);

    descriptor.nextInChain          = &toggles.chain;
    descriptor.requiredFeatureCount = features.size();
    descriptor.requiredFeatures     = features.data();
    descriptor.requiredLimits       = &limits;

    descriptor.uncapturedErrorCallbackInfo.callback
        = [](WGPUDevice const *, WGPUErrorType, WGPUStringView message, void *, void *) {
              Log("Error", message);
          };
    descriptor.deviceLostCallbackInfo.mode = WGPUCallbackMode_AllowSpontaneous;
    descriptor.deviceLostCallbackInfo.userdata1 = reinterpret_cast<void *>(lost);
    descriptor.deviceLostCallbackInfo.callback
        = [](WGPUDevice const *, WGPUDeviceLostReason reason, WGPUStringView message, void *tell, void *) {
              if (reason == WGPUDeviceLostReason_Destroyed || reason == WGPUDeviceLostReason_CallbackCancelled) {
                  return;
              }

              if (tell) {
                  reinterpret_cast<void (*)()>(tell)();
              } else {
                  Log("The device is lost", message);
              }
          };

    WGPURequestDeviceCallbackInfo onDevice = WGPU_REQUEST_DEVICE_CALLBACK_INFO_INIT;

    onDevice.mode      = WGPUCallbackMode_WaitAnyOnly;
    onDevice.userdata1 = &self->m_Device;
    onDevice.callback  = [](WGPURequestDeviceStatus, WGPUDevice device, WGPUStringView message, void *out, void *) {
        if (!device) {
            Log("No device", message);
        }

        *static_cast<WGPUDevice *>(out) = device;
    };

    bool ok = Wait(self->m_Instance, wgpuAdapterRequestDevice(adapter, &descriptor, onDevice));

    wgpuAdapterRelease(adapter);

    return ok && self->m_Device ? std::move(self) : nullptr;
}

DawnDevice::~DawnDevice()
{
    if (m_Device) {
        wgpuDeviceRelease(m_Device);
    }

    if (m_Instance) {
        wgpuInstanceRelease(m_Instance);
    }
}

void DawnDevice::destroy()
{
    wgpuDeviceDestroy(m_Device);
    /* Who waits is only told from here */
    wgpuInstanceProcessEvents(m_Instance);
}

bool DawnDevice::has(WGPUFeatureName feature) const
{
    return wgpuDeviceHasFeature(m_Device, feature);
}

WGPUTexture DawnDevice::importTexture(WGPUChainedStruct *from, WGPUTextureUsage usage) const
{
    WGPUSharedTextureMemoryDescriptor descriptor       = WGPU_SHARED_TEXTURE_MEMORY_DESCRIPTOR_INIT;
    WGPUSharedTextureMemoryBeginAccessDescriptor begin = WGPU_SHARED_TEXTURE_MEMORY_BEGIN_ACCESS_DESCRIPTOR_INIT;
    WGPUTextureDescriptor shape                        = WGPU_TEXTURE_DESCRIPTOR_INIT;
    WGPUSharedTextureMemoryProperties properties       = WGPU_SHARED_TEXTURE_MEMORY_PROPERTIES_INIT;

    descriptor.nextInChain = from;
    begin.initialized      = true;

    WGPUSharedTextureMemory memory = wgpuDeviceImportSharedTextureMemory(m_Device, &descriptor);

    if (!memory) {
        return nullptr;
    }

    WGPUTexture texture = nullptr;

    if (wgpuSharedTextureMemoryGetProperties(memory, &properties) == WGPUStatus_Success) {
        shape.usage  = usage;
        shape.size   = properties.size;
        shape.format = properties.format;
        texture      = wgpuSharedTextureMemoryCreateTexture(memory, &shape);

        if (texture && wgpuSharedTextureMemoryBeginAccess(memory, texture, &begin) != WGPUStatus_Success) {
            wgpuTextureRelease(texture);
            texture = nullptr;
        }
    }

    /* The texture keeps what it needs of it */
    wgpuSharedTextureMemoryRelease(memory);

    return texture;
}

} // namespace Graphics
} // namespace Nidium
