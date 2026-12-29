/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_gpuswapchain_h__
#define graphics_gpuswapchain_h__

#include <stdint.h>

#include <vector>

#include <dawn/webgpu.h>

#ifdef __APPLE__
#include "Graphics/IOSurfaceImage.h"
#elif defined(NIDIUM_D3D12)
#include "Graphics/SharedImage.h"
#else
#include "include/core/SkImage.h"
#include "include/core/SkRefCnt.h"
#endif

namespace Nidium {
namespace Graphics {

/*
    The images of a canvas that WebGPU draws : memory that a device of Dawn
    has as a texture (its "shared texture memory") and Skia as an image. The
    application draws in the texture (acquire()), then present() makes what
    was drawn the image of the canvas, and the texture can't be used
    anymore : the next one is cleared.

    macOS (GPUSwapChain.cpp) : IOSurfaces, two used in turn, the one that is
    displayed and the one that is drawn in. Dawn and Skia have each their
    queue of commands. What orders them is what orders any two users of an
    IOSurface : the commands of who reads are scheduled after the ones of
    who wrote, so present() waits until Dawn's are (it doesn't wait until
    they are executed).

    Windows (GPUSwapChain_win.cpp) : a texture of Direct3D 11 that Dawn has
    as a resource of Direct3D 12 and OpenGL as a texture, copied by the GPU
    in an image of Skia each time something is presented.

    Windows, when the window is drawn with Direct3D 12 (GPUSwapChain_d3d12.cpp) :
    two textures used in turn as on macOS, that Skia has too. Fences order the
    queues : present() waits for nothing.
*/
class GPUSwapChain
{
public:
    struct Config
    {
        WGPUInstance instance = nullptr;
        WGPUDevice device     = nullptr;
        /* bgra8unorm, rgba8unorm or rgba16float */
        WGPUTextureFormat format = WGPUTextureFormat_BGRA8Unorm;
        WGPUTextureUsage usage   = WGPUTextureUsage_RenderAttachment;
        std::vector<WGPUTextureFormat> viewFormats;
        /* The alpha of what is drawn is ignored */
        bool opaque = true;
        int width   = 1;
        int height  = 1;
    };

    /* What a device needs to have for this, when its adapter does */
    static const WGPUFeatureName kFeatures[2];
    static bool IsSupportedFormat(WGPUTextureFormat format);

    /* Takes a reference of the device */
    explicit GPUSwapChain(const Config &config);
    ~GPUSwapChain();

    const Config &config() const
    {
        return m_Config;
    }

    /*
        The texture to draw the next image in, the same one until present().
        It belongs to the swap chain (take a reference to keep it). An error
        texture of Dawn when it can't be made (a device that is lost, a size
        or a usage it refuses) : what is done with it is an error of the device.
    */
    WGPUTexture acquire();

    /* The texture acquire() gave, if any */
    WGPUTexture current() const
    {
        return m_Texture;
    }

    /*
        What was drawn in the texture becomes the image, and the texture is
        destroyed. False when there is nothing new to show.
    */
    bool present();

    /* What was presented last, null before */
    sk_sp<SkImage> image();

    /* Changes with each image */
    uint64_t version() const
    {
        return m_Version;
    }

private:
    Config m_Config;
#ifdef __APPLE__
    struct Buffer
    {
        IOSurfaceRef surface           = nullptr;
        WGPUSharedTextureMemory memory = nullptr;
        IOSurfaceImage image;
    };

    bool prepare(Buffer &buffer);
    void drop(Buffer &buffer);
    IOSurfaceImage::Format surfaceFormat() const;

    Buffer m_Buffers[2];
    /* The one that is displayed, -1 : none */
    int m_Front = -1;
    /* The one the texture is of */
    int m_Back = 0;
#elif defined(NIDIUM_D3D12)
    struct Buffer
    {
        SharedImage image;
        WGPUSharedTextureMemory memory = nullptr;
    };

    bool prepare(Buffer &buffer);

    Buffer m_Buffers[2];
    /* The one that is displayed, -1 : none, and the one the texture is of */
    int m_Front = -1;
    int m_Back  = 0;
    /* What Skia read, for the device */
    WGPUSharedFence m_Read = nullptr;
#else
    /* The texture that is shared, and what was presented of it */
    struct Shared;
    Shared *m_Shared = nullptr;
#endif
    WGPUTexture m_Texture = nullptr;
    /* Its access was given */
    bool m_Accessed    = false;
    uint64_t m_Version = 0;
};

} // namespace Graphics
} // namespace Nidium

#endif
