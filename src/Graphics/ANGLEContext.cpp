/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/ANGLEContext.h"

#ifdef __APPLE__
#include <CoreFoundation/CoreFoundation.h>
#include <CoreVideo/CoreVideo.h>
#include <IOSurface/IOSurfaceRef.h>
#elif defined(__linux__)
#include <unistd.h>

#include <algorithm>
#include <iterator>
#include <vector>
#endif

#include "include/gpu/ganesh/GrBackendSurface.h"
#include "include/gpu/ganesh/GrDirectContext.h"
#include "include/gpu/ganesh/SkImageGanesh.h"

#include "Core/Utils.h"
/* The types and the constants of OpenGL */
#include "Graphics/GLHeader.h"
#include "Graphics/SkiaContext.h"

#ifdef NIDIUM_NO_OPENGL
#include "Graphics/NativeDevice.h"
#elif defined(__APPLE__)
#include <OpenGL/CGLIOSurface.h>
#include <OpenGL/OpenGL.h>

#include "include/gpu/ganesh/gl/GrGLBackendSurface.h"
#include "include/gpu/ganesh/gl/GrGLTypes.h"

#include "Graphics/GLContext.h"
#include "Graphics/GLState.h"
#endif

#include <angle_entry_points.h>

#ifdef _WIN32
#include <d3d11.h>
#include <wrl/client.h>

/* Without its header (eglext_angle.h only names its type) */
extern "C" EGLDeviceEXT EGL_CreateDeviceANGLE(EGLint type, void *device, const EGLAttrib *attributes);
extern "C" EGLBoolean EGL_ReleaseDeviceANGLE(EGLDeviceEXT device);
#endif

namespace Nidium {
namespace Graphics {

/* The context of ANGLE that is current (they are only used by the main thread) */
static ANGLEContext *g_Current = nullptr;

/* Made the first time, and again after a device that was lost */
static EGLDisplay g_Display = EGL_NO_DISPLAY;
static bool g_Tried         = false;
static bool g_Dropped       = false;
/* The ones of the display : ConfigFor() */
static EGLConfig g_Configs[16];
static bool g_ConfigTried[16];
#ifdef _WIN32
static EGLDeviceEXT g_Device = nullptr;
#endif

static EGLDisplay Display()
{
    if (g_Tried || g_Dropped) {
        return g_Display;
    }

    g_Tried = true;

#ifdef NIDIUM_METAL
    /* The device Skia draws with : textures are shared with it */
    uint64_t device = MetalContext::DeviceRegistryID();

    const EGLAttrib displayAttributes[] = {
        EGL_PLATFORM_ANGLE_TYPE_ANGLE, EGL_PLATFORM_ANGLE_TYPE_METAL_ANGLE,
        EGL_PLATFORM_ANGLE_DEVICE_ID_HIGH_ANGLE, static_cast<EGLAttrib>(device >> 32),
        EGL_PLATFORM_ANGLE_DEVICE_ID_LOW_ANGLE, static_cast<EGLAttrib>(device & 0xffffffff),
        EGL_NONE
    };
#elif defined(__APPLE__)
    const EGLAttrib displayAttributes[] = {
        EGL_PLATFORM_ANGLE_TYPE_ANGLE, EGL_PLATFORM_ANGLE_TYPE_METAL_ANGLE,
        EGL_NONE
    };
#elif defined(_WIN32)
    /* The device of Direct3D 11 whose textures Skia has too */
    ID3D11Device *device      = D3D12Context::Device();
    EGLDeviceEXT nativeDevice = device ? EGL_CreateDeviceANGLE(EGL_D3D11_DEVICE_ANGLE, device, nullptr) : nullptr;

    if (!nativeDevice) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't use the device of Direct3D (EGL error 0x%x)", EGL_GetError());
        return EGL_NO_DISPLAY;
    }

    g_Device = nativeDevice;
#else
    /* The OpenGL ES of the system, through its EGL, without a window nor a display server */
    const EGLAttrib displayAttributes[] = {
        EGL_PLATFORM_ANGLE_TYPE_ANGLE, EGL_PLATFORM_ANGLE_TYPE_OPENGLES_ANGLE,
        EGL_PLATFORM_ANGLE_NATIVE_PLATFORM_TYPE_ANGLE, EGL_PLATFORM_SURFACELESS_MESA,
        EGL_NONE
    };
#endif

#ifdef _WIN32
    EGLDisplay dpy = EGL_GetPlatformDisplay(EGL_PLATFORM_DEVICE_EXT, nativeDevice, nullptr);
#else
    EGLDisplay dpy = EGL_GetPlatformDisplay(
        EGL_PLATFORM_ANGLE_ANGLE, reinterpret_cast<void *>(EGL_DEFAULT_DISPLAY),
        displayAttributes);
#endif

    if (dpy == EGL_NO_DISPLAY || !EGL_Initialize(dpy, nullptr, nullptr)) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't create a display (EGL error 0x%x)",
                 EGL_GetError());
        return EGL_NO_DISPLAY;
    }

    g_Display = dpy;

    return g_Display;
}

void ANGLEContext::DropDevice()
{
    if (g_Display != EGL_NO_DISPLAY) {
        EGL_MakeCurrent(g_Display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        EGL_Terminate(g_Display);
    }

#ifdef _WIN32
    if (g_Device) {
        EGL_ReleaseDeviceANGLE(g_Device);
        g_Device = nullptr;
    }
#endif

    std::fill(std::begin(g_Configs), std::end(g_Configs), nullptr);
    std::fill(std::begin(g_ConfigTried), std::end(g_ConfigTried), false);

    g_Display = EGL_NO_DISPLAY;
    g_Current = nullptr;
    g_Tried   = false;
    g_Dropped = true;
}

void ANGLEContext::DeviceRestored()
{
    g_Dropped = false;
}

bool ANGLEContext::IsDropped()
{
    return g_Dropped;
}

/*
    The config that has what the attributes ask for, and nothing more : ANGLE
    has the eight of them (a depth buffer of 24 bits or none, a stencil buffer
    of 8 bits or none, 4 samples or one), all with 8 bits of alpha (a surface
    without alpha is a format of its IOSurface, see createSurface()). On
    Linux they are the ones of the EGL of the system, and a surface without
    alpha has a config without, when there is one.
*/
static EGLConfig ConfigFor(EGLDisplay display, const ANGLEContext::Attributes &attributes)
{
#ifndef __linux__
    const bool alpha = true;
#else
    const bool alpha = attributes.alpha;
#endif
    int index = (attributes.depth ? 1 : 0) | (attributes.stencil ? 2 : 0) | (attributes.antialias ? 4 : 0)
                | (alpha ? 8 : 0);

    if (g_ConfigTried[index]) {
        return g_Configs[index];
    }

    g_ConfigTried[index] = true;

    const EGLint depth = attributes.depth ? 24 : 0, stencil = attributes.stencil ? 8 : 0,
                 samples = attributes.antialias ? 4 : 0;
    const EGLint wanted[] = {
        EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_ALPHA_SIZE, alpha ? 8 : 0,
        EGL_DEPTH_SIZE, depth, EGL_STENCIL_SIZE, stencil,
        EGL_SAMPLE_BUFFERS, samples ? 1 : 0, EGL_SAMPLES, samples,
        EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
        EGL_SURFACE_TYPE, EGL_PBUFFER_BIT,
        EGL_NONE
    };

    /* These are minimums : the ones that have more come too */
    EGLConfig found[64];
    EGLint count = 0;

    if (!EGL_ChooseConfig(display, wanted, found, 64, &count) || count < 1) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "No EGL config (EGL error 0x%x)", EGL_GetError());
        return nullptr;
    }

    g_Configs[index] = found[0];

    /*
        The one that has what is asked and nothing more. On Linux there can
        be none : Mesa has no stencil buffer without a depth buffer (they are
        one buffer), the context then has a depth buffer nobody asked for.
        Then the one that has the least more.
    */
    int least = -1;

    for (EGLint i = 0; i < count; i++) {
        EGLint hasDepth = 0, hasStencil = 0, hasSamples = 0, hasAlpha = 0, red = 0;

        EGL_GetConfigAttrib(display, found[i], EGL_RED_SIZE, &red);
        EGL_GetConfigAttrib(display, found[i], EGL_ALPHA_SIZE, &hasAlpha);
        EGL_GetConfigAttrib(display, found[i], EGL_DEPTH_SIZE, &hasDepth);
        EGL_GetConfigAttrib(display, found[i], EGL_STENCIL_SIZE, &hasStencil);
        EGL_GetConfigAttrib(display, found[i], EGL_SAMPLES, &hasSamples);

        if (red != 8 || (hasAlpha > 0) != alpha || (hasSamples > 1) != (samples > 1)) {
            continue;
        }

        int more = ((hasDepth > 0) != (depth > 0) ? 1 : 0) + ((hasStencil > 0) != (stencil > 0) ? 1 : 0);

        if (least == -1 || more < least) {
            least          = more;
            g_Configs[index] = found[i];
        }
    }

    for (EGLint i = 0; i < count && least != 0; i++) {
        EGLint hasDepth = 0, hasStencil = 0, hasSamples = 0, hasAlpha = 0, red = 0;

        EGL_GetConfigAttrib(display, found[i], EGL_RED_SIZE, &red);
        EGL_GetConfigAttrib(display, found[i], EGL_ALPHA_SIZE, &hasAlpha);
        EGL_GetConfigAttrib(display, found[i], EGL_DEPTH_SIZE, &hasDepth);
        EGL_GetConfigAttrib(display, found[i], EGL_STENCIL_SIZE, &hasStencil);
        EGL_GetConfigAttrib(display, found[i], EGL_SAMPLES, &hasSamples);

        /* 8 bits per color : the EGL of the system has deeper ones too, and gives them first */
        if (red == 8 && (hasAlpha > 0) == alpha && (hasDepth > 0) == (depth > 0)
            && (hasStencil > 0) == (stencil > 0) && (hasSamples > 1) == (samples > 1)) {
            g_Configs[index] = found[i];
            break;
        }
    }

    return g_Configs[index];
}

bool ANGLEContext::Antialiases()
{
#if defined(__APPLE__) && TARGET_OS_SIMULATOR
    return false;
#else
    return true;
#endif
}

int ANGLEContext::MaxSize()
{
#if defined(__APPLE__) && TARGET_OS_SIMULATOR
    /* A texture of the Metal of the simulator, which ends the process when it's asked for a larger one */
    return 8192;
#elif !defined(__linux__)
    /* A texture of Metal, or of Direct3D 11 */
    return 16384;
#else
    static int size = 0;

    if (size == 0) {
        EGLDisplay display    = Display();
        VulkanContext *vulkan = VulkanContext::Get();
        EGLConfig config      = display != EGL_NO_DISPLAY ? ConfigFor(display, Attributes()) : nullptr;
        EGLint width = 4096, height = 4096;

        if (config) {
            EGL_GetConfigAttrib(display, config, EGL_MAX_PBUFFER_WIDTH, &width);
            EGL_GetConfigAttrib(display, config, EGL_MAX_PBUFFER_HEIGHT, &height);
        }

        int image = vulkan ? vulkan->maxImageSize() : 4096;
        int side  = nidium_min(width, height);

        size = nidium_max(nidium_min(side, image), 64);
    }

    return size;
#endif
}

ANGLEContext *ANGLEContext::Create(int width, int height, bool plain)
{
    Attributes attributes;

    if (plain) {
        attributes.depth     = false;
        attributes.stencil   = false;
        attributes.antialias = false;
        attributes.webgl     = false;
    }

    return Create(width, height, attributes);
}

ANGLEContext *ANGLEContext::Create(int width, int height, const Attributes &asked)
{
    Attributes attributes = asked;

    if (!Antialiases()) {
        attributes.antialias = false;
    }

    EGLDisplay display = Display();

    if (display == EGL_NO_DISPLAY) {
        return nullptr;
    }

    EGLConfig config = ConfigFor(display, attributes);

    if (!config) {
        return nullptr;
    }

    const EGLint contextAttributes[] = {
        EGL_CONTEXT_CLIENT_VERSION, attributes.version,
        /* The validation and the behaviors of WebGL */
        EGL_CONTEXT_WEBGL_COMPATIBILITY_ANGLE, EGL_TRUE,
        EGL_CONTEXT_BIND_GENERATES_RESOURCE_CHROMIUM, EGL_FALSE,
        /* Buffers and textures start filled with zeros */
        EGL_ROBUST_RESOURCE_INITIALIZATION_ANGLE, EGL_TRUE,
        /* WebGL enables the extensions that getExtension() is asked for ; a shader layer has what the GPU has */
        EGL_EXTENSIONS_ENABLED_ANGLE, attributes.webgl ? EGL_FALSE : EGL_TRUE,
        EGL_NONE
    };

    EGLContext context = EGL_CreateContext(display, config, EGL_NO_CONTEXT, contextAttributes);

    if (context == EGL_NO_CONTEXT) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't create a context (EGL error 0x%x)",
                 EGL_GetError());
        return nullptr;
    }

    ANGLEContext *ctx = new ANGLEContext();

    ctx->m_Context    = context;
    ctx->m_Config     = config;
    ctx->m_Attributes = attributes;

    if (!ctx->createSurface(width, height)) {
        delete ctx;
        return nullptr;
    }

    return ctx;
}

ANGLEContext::~ANGLEContext()
{
    EGLDisplay display = Display();

#ifdef NIDIUM_NO_OPENGL
    for (int slot = 0; slot < 2; slot++) {
        if (m_WrappedImage[slot] && this->makeCurrent()) {
            GL_DeleteTextures(1, &m_WrappedTexture[slot]);
            EGL_DestroyImage(display, static_cast<EGLImage>(m_WrappedImage[slot]));
        }
    }
#endif

    this->destroySurface();

    if (m_Context) {
        EGL_DestroyContext(display, static_cast<EGLContext>(m_Context));
    }
}

#ifdef _WIN32
/* 4 samples per pixel, for ANGLE to draw in. Null when it can't be made */
static ID3D11Texture2D *MakeSamples(int width, int height)
{
    ID3D11Device *device     = D3D12Context::Device();
    ID3D11Texture2D *texture = nullptr;
    CD3D11_TEXTURE2D_DESC shape(DXGI_FORMAT_B8G8R8A8_UNORM, width, height, 1, 1,
                                D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE, D3D11_USAGE_DEFAULT, 0, 4);

    return device && SUCCEEDED(device->CreateTexture2D(&shape, nullptr, &texture)) ? texture : nullptr;
}

void ANGLEContext::resolve()
{
    Microsoft::WRL::ComPtr<ID3D11DeviceContext> context;

    if (m_Samples && m_Images[0].handle()) {
        D3D12Context::Device()->GetImmediateContext(&context);
        context->ResolveSubresource(m_Images[0].handle(), 0, m_Samples, 0, DXGI_FORMAT_B8G8R8A8_UNORM);
    }
}

bool ANGLEContext::createSurface(int width, int height)
{
    EGLDisplay display = Display();
    EGLConfig config   = static_cast<EGLConfig>(m_Config);
    /* What has samples is copied to what is shown : it's the other buffer */
    const int count = m_Attributes.preserve || m_Attributes.antialias ? 1 : 2;
    /* The rest is the one of the texture. GL_RGB : its alpha is one and stays so, ANGLE never writes it */
    const EGLint surfaceAttributes[] = {
        EGL_TEXTURE_INTERNAL_FORMAT_ANGLE, m_Attributes.alpha ? 0x80E1 /* GL_BGRA_EXT */ : 0x1907 /* GL_RGB */,
        EGL_NONE
    };

    width  = nidium_max(width, 1);
    height = nidium_max(height, 1);

    if (m_Attributes.antialias && !(m_Samples = MakeSamples(width, height))) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't create a texture of %dx%d with 4 samples", width, height);
        return false;
    }

    for (int i = 0; i < count; i++) {
        if (!m_Images[i].create(width, height, SharedImage::kBGRA8_Format)) {
            ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't create a shared image of %dx%d", width, height);
            this->destroySurface();

            return false;
        }

        m_Surfaces[i] = EGL_CreatePbufferFromClientBuffer(display, EGL_D3D_TEXTURE_ANGLE,
                                                          m_Samples ? m_Samples : m_Images[i].handle(), config,
                                                          surfaceAttributes);

        if (m_Surfaces[i] == EGL_NO_SURFACE) {
            ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't create a surface of %dx%d (EGL error 0x%x)", width, height,
                     EGL_GetError());
            m_Surfaces[i] = nullptr;
            this->destroySurface();

            return false;
        }
    }

    m_Back   = 0;
    m_Front  = 0;
    m_Width  = width;
    m_Height = height;

    return true;
}
#endif

#ifdef __APPLE__
bool ANGLEContext::createSurface(int width, int height)
{
    EGLDisplay display = Display();
    int count          = m_Attributes.preserve ? 1 : 2;

    width  = nidium_max(width, 1);
    height = nidium_max(height, 1);

    EGLConfig config = static_cast<EGLConfig>(m_Config);
    EGLint target    = EGL_TEXTURE_2D;
    EGL_GetConfigAttrib(display, config, EGL_BIND_TO_TEXTURE_TARGET_ANGLE, &target);

    const EGLint surfaceAttributes[] = {
        EGL_WIDTH, width,
        EGL_HEIGHT, height,
        EGL_IOSURFACE_PLANE_ANGLE, 0,
        EGL_TEXTURE_TARGET, target,
        /*
            GL_RGB : a surface whose alpha is one and stays so, whatever is
            drawn (ANGLE never writes it). Its memory is the same.
        */
        EGL_TEXTURE_INTERNAL_FORMAT_ANGLE, m_Attributes.alpha ? 0x80E1 /* GL_BGRA_EXT */ : 0x1907 /* GL_RGB */,
        EGL_TEXTURE_FORMAT, EGL_TEXTURE_RGBA,
        EGL_TEXTURE_TYPE_ANGLE, 0x1401 /* GL_UNSIGNED_BYTE */,
        EGL_NONE
    };

    for (int i = 0; i < count; i++) {
        m_IOSurfaces[i] = IOSurfaceImage::CreateSurface(width, height, IOSurfaceImage::kBGRA8_Format);

        if (!m_IOSurfaces[i]) {
            ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't create an IOSurface of %dx%d", width, height);
            this->destroySurface();

            return false;
        }

        m_Surfaces[i] = EGL_CreatePbufferFromClientBuffer(display, EGL_IOSURFACE_ANGLE, m_IOSurfaces[i], config,
                                                          surfaceAttributes);

        if (m_Surfaces[i] == EGL_NO_SURFACE) {
            ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't create a surface of %dx%d (EGL error 0x%x)",
                     width, height, EGL_GetError());
            m_Surfaces[i] = nullptr;
            this->destroySurface();

            return false;
        }
    }

    m_Back   = 0;
    m_Front  = 0;
    m_Width  = width;
    m_Height = height;

    return true;
}
#endif

#ifndef __linux__
void ANGLEContext::destroySurface()
{
    EGLDisplay display = Display();

    if (g_Current == this) {
        EGL_MakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        g_Current = nullptr;
    }

    for (int i = 0; i < 2; i++) {
#ifdef __APPLE__
        m_Images[i].reset();
#endif

        if (m_Surfaces[i]) {
            EGL_DestroySurface(display, static_cast<EGLSurface>(m_Surfaces[i]));
            m_Surfaces[i] = nullptr;
        }

#ifdef __APPLE__
        if (m_IOSurfaces[i]) {
            CFRelease(m_IOSurfaces[i]);
            m_IOSurfaces[i] = nullptr;
        }
#else
        m_Images[i].reset();
#endif
    }

#ifdef _WIN32
    if (m_Samples) {
        m_Samples->Release();
        m_Samples = nullptr;
    }
#endif
}

bool ANGLEContext::makeCurrent()
{
    if (g_Current == this) {
        return true;
    }

    EGLSurface surface = static_cast<EGLSurface>(m_Surfaces[m_Back]);

    if (!surface || !EGL_MakeCurrent(Display(), surface, surface, static_cast<EGLContext>(m_Context))) {
        return false;
    }

    g_Current = this;

    return true;
}

bool ANGLEContext::setSize(int width, int height)
{
    this->destroySurface();

    return this->createSurface(width, height) && this->makeCurrent();
}

void ANGLEContext::flush()
{
    if (!this->makeCurrent()) {
        return;
    }

#ifdef _WIN32
    if (m_Attributes.preserve) {
        this->resolve();
    }

    /* (a sync object or a query of the application is never done without it) */
    GL_Flush();
    /* What Skia draws next waits for it, on the GPU */
    D3D12Context::Drawn();
#else
    GL_Flush();
    EGL_WaitUntilWorkScheduledANGLE(Display());
#endif
}

bool ANGLEContext::present()
{
#ifdef _WIN32
    if (m_Samples && !m_Attributes.preserve && this->makeCurrent()) {
        GL_Flush();
        this->resolve();
        this->flush();

        return true;
    }
#endif

    if (!m_Surfaces[1]) {
        return false;
    }

    /* What was drawn is on its way before the surface is somebody else's to read */
    this->flush();

    m_Front = m_Back;
    m_Back  = 1 - m_Back;

    if (g_Current == this) {
        g_Current = nullptr;
    }

    return this->makeCurrent();
}

sk_sp<SkImage> ANGLEContext::image()
{
    /* The first row of the surface is the bottom of what GL drew */
#ifdef _WIN32
    return m_Images[m_Front].image(true, !m_Attributes.alpha,
                                   m_Attributes.alpha && !m_Attributes.premultipliedAlpha);
#else
    return m_Images[m_Front].get(m_IOSurfaces[m_Front], m_Width, m_Height, IOSurfaceImage::kBGRA8_Format, true,
                                 false, 0, m_Attributes.alpha && !m_Attributes.premultipliedAlpha);
#endif
}

#else
/* DRM_FORMAT_ABGR8888 and DRM_FORMAT_XBGR8888 : the bytes are R, G, B, then A or nothing */
static const EGLint kFourCCWithAlpha = 0x34324241, kFourCCWithoutAlpha = 0x34324258;

bool ANGLEContext::createSurface(int width, int height)
{
    EGLDisplay display     = Display();
    EGLConfig config       = static_cast<EGLConfig>(m_Config);
    VulkanContext *vulkan  = VulkanContext::Get();
    SkiaGPU *skia  = SkiaContext::GetGrContext();

    width  = nidium_max(width, 1);
    height = nidium_max(height, 1);

    if (!vulkan || !vulkan->hasSharedImages() || !skia) {
        ndm_log(NDM_LOG_ERROR, "ANGLE", "The device of the window can't share an image");
        return false;
    }

    /* What is drawn in : the framebuffer 0 of the context */
    const EGLint surfaceAttributes[] = { EGL_WIDTH, width, EGL_HEIGHT, height, EGL_NONE };

    m_Surfaces[0] = EGL_CreatePbufferSurface(display, config, surfaceAttributes);

    if (m_Surfaces[0] == EGL_NO_SURFACE) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't create a surface of %dx%d (EGL error 0x%x)", width, height,
                 EGL_GetError());
        m_Surfaces[0] = nullptr;
        return false;
    }

    m_Back   = 0;
    m_Front  = 0;
    m_Width  = width;
    m_Height = height;

    g_Current = nullptr;

    if (!this->makeCurrent()) {
        this->destroySurface();
        return false;
    }

    if (!m_Prepared) {
        /* A context of WebGL starts without extensions : the ones resolve() uses, which WebGL doesn't have */
        GL_RequestExtensionANGLE("GL_OES_EGL_image");
        GL_RequestExtensionANGLE("GL_ANGLE_framebuffer_blit");

        m_Prepared = true;
    }

    /* What is shown : an image of Vulkan, in a layout of memory the OpenGL ES of the system can draw in */
    EGLint alpha = 0, count = 0;

    EGL_GetConfigAttrib(display, config, EGL_ALPHA_SIZE, &alpha);

    const EGLint fourcc = alpha > 0 ? kFourCCWithAlpha : kFourCCWithoutAlpha;

    /* ANGLE only knows the formats once it was asked for them, and answers for those */
    static bool formats = false;

    if (!formats) {
        EGLint ignored = 0;

        EGL_QueryDmaBufFormatsEXT(display, 0, nullptr, &ignored);
        formats = true;
    }

    EGL_QueryDmaBufModifiersEXT(display, fourcc, 0, nullptr, nullptr, &count);

    std::vector<EGLuint64KHR> modifiers(nidium_max(count, 1));
    std::vector<EGLBoolean> external(nidium_max(count, 1));
    std::vector<uint64_t> usable;

    if (count > 0 && EGL_QueryDmaBufModifiersEXT(display, fourcc, count, modifiers.data(), external.data(), &count)) {
        for (EGLint i = 0; i < count; i++) {
            /* The others are only read, as an external texture */
            if (!external[i]) {
                usable.push_back(modifiers[i]);
            }
        }
    }

    if (!vulkan->createSharedImage(width, height, usable, &m_Shared)) {
        this->destroySurface();
        return false;
    }

    const EGLAttrib imageAttributes[] = {
        EGL_WIDTH, width,
        EGL_HEIGHT, height,
        EGL_LINUX_DRM_FOURCC_EXT, fourcc,
        EGL_DMA_BUF_PLANE0_FD_EXT, m_Shared.m_Fd,
        EGL_DMA_BUF_PLANE0_OFFSET_EXT, static_cast<EGLAttrib>(m_Shared.m_Offset),
        EGL_DMA_BUF_PLANE0_PITCH_EXT, static_cast<EGLAttrib>(m_Shared.m_Pitch),
        EGL_DMA_BUF_PLANE0_MODIFIER_LO_EXT, static_cast<EGLAttrib>(m_Shared.m_Modifier & 0xffffffff),
        EGL_DMA_BUF_PLANE0_MODIFIER_HI_EXT, static_cast<EGLAttrib>(m_Shared.m_Modifier >> 32),
        EGL_NONE
    };

    EGLImage image = EGL_CreateImage(display, EGL_NO_CONTEXT, EGL_LINUX_DMA_BUF_EXT, nullptr, imageAttributes);

    /* EGL has its own descriptor of it */
    close(m_Shared.m_Fd);
    m_Shared.m_Fd = -1;

    if (image == EGL_NO_IMAGE) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't use a shared image of %dx%d (EGL error 0x%x)", width, height,
                 EGL_GetError());
        this->destroySurface();
        return false;
    }

    m_SharedImage = image;

    /* The state belongs to the application : what is bound is bound again */
    GLint texture = 0, draw = 0, read = 0;

    GL_GetIntegerv(GL_TEXTURE_BINDING_2D, &texture);
    GL_GetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &draw);
    GL_GetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &read);

    GL_GenTextures(1, &m_Texture);
    GL_BindTexture(GL_TEXTURE_2D, m_Texture);
    GL_EGLImageTargetTexture2DOES(GL_TEXTURE_2D, image);
    GL_BindTexture(GL_TEXTURE_2D, static_cast<GLuint>(texture));

    GL_GenFramebuffers(1, &m_Framebuffer);
    GL_BindFramebuffer(GL_FRAMEBUFFER, m_Framebuffer);
    GL_FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, m_Texture, 0);

    bool complete = GL_CheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE;

    GL_BindFramebuffer(GL_DRAW_FRAMEBUFFER, static_cast<GLuint>(draw));
    GL_BindFramebuffer(GL_READ_FRAMEBUFFER, static_cast<GLuint>(read));

    if (!complete) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't draw in a shared image of %dx%d", width, height);
        this->destroySurface();
        return false;
    }

    return true;
}

void ANGLEContext::destroySurface()
{
    EGLDisplay display = Display();

    if ((m_Texture || m_Framebuffer) && this->makeCurrent()) {
        GL_DeleteFramebuffers(1, &m_Framebuffer);
        GL_DeleteTextures(1, &m_Texture);
    }

    m_Framebuffer = 0;
    m_Texture     = 0;

    if (g_Current == this) {
        EGL_MakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        g_Current = nullptr;
    }

    if (m_SharedImage) {
        EGL_DestroyImage(display, static_cast<EGLImage>(m_SharedImage));
        m_SharedImage = nullptr;
    }

    if (m_Surfaces[0]) {
        EGL_DestroySurface(display, static_cast<EGLSurface>(m_Surfaces[0]));
        m_Surfaces[0] = nullptr;
    }

    /* Skia releases the image it was given, once what it draws with it is done */
    m_Image.reset();

    if (m_Shared.m_Image != VK_NULL_HANDLE) {
        if (VulkanContext *vulkan = VulkanContext::Get()) {
            vulkan->destroySharedImage(&m_Shared);
        }

        m_Shared = VulkanContext::SharedImage();
    }
}

bool ANGLEContext::makeCurrent()
{
    if (g_Current == this) {
        return true;
    }

    EGLSurface surface = static_cast<EGLSurface>(m_Surfaces[0]);

    if (!surface || !EGL_MakeCurrent(Display(), surface, surface, static_cast<EGLContext>(m_Context))) {
        return false;
    }

    g_Current = this;

    return true;
}

bool ANGLEContext::setSize(int width, int height)
{
    this->destroySurface();

    return this->createSurface(width, height) && this->makeCurrent();
}

void ANGLEContext::resolve()
{
    if (!m_Framebuffer) {
        return;
    }

    /* What a copy depends on : the two framebuffers and the scissor, which belong to the application */
    GLint draw = 0, read = 0;
    GLboolean scissor = GL_IsEnabled(GL_SCISSOR_TEST);

    GL_GetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &draw);
    GL_GetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &read);

    GL_BindFramebuffer(GL_READ_FRAMEBUFFER, 0);
    GL_BindFramebuffer(GL_DRAW_FRAMEBUFFER, m_Framebuffer);

    if (scissor) {
        GL_Disable(GL_SCISSOR_TEST);
    }

    /* The same rows : the first one of the image is the bottom of the picture, as OpenGL has it */
    GL_BlitFramebufferANGLE(0, 0, m_Width, m_Height, 0, 0, m_Width, m_Height, GL_COLOR_BUFFER_BIT, GL_NEAREST);

    if (scissor) {
        GL_Enable(GL_SCISSOR_TEST);
    }

    GL_BindFramebuffer(GL_DRAW_FRAMEBUFFER, static_cast<GLuint>(draw));
    GL_BindFramebuffer(GL_READ_FRAMEBUFFER, static_cast<GLuint>(read));
}

void ANGLEContext::flush()
{
    if (!this->makeCurrent()) {
        return;
    }

    /* A drawing buffer that is preserved is shown as it is, whenever it's asked */
    if (m_Attributes.preserve) {
        this->resolve();
    }

    /* Whoever reads the image after that sees it : the kernel makes them wait for what draws in its memory */
    GL_Flush();
}

bool ANGLEContext::present()
{
    if (m_Attributes.preserve || !this->makeCurrent()) {
        return false;
    }

    /* What was drawn is what is shown : the caller clears the buffer, which is still the one that is drawn in */
    this->resolve();
    GL_Flush();

    return true;
}

sk_sp<SkImage> ANGLEContext::image()
{
    if (!m_Image && m_Shared.m_Image != VK_NULL_HANDLE) {
        VulkanContext *vulkan = VulkanContext::Get();
        SkiaGPU *skia = SkiaContext::GetGrContext();

        if (vulkan && skia) {
            /* It's Skia's from now on, whether it took it or not */
            m_Image = vulkan->wrapSharedImage(skia, m_Shared, true, !m_Attributes.alpha,
                                              m_Attributes.alpha && !m_Attributes.premultipliedAlpha);
            m_Shared = VulkanContext::SharedImage();
        }
    }

    return m_Image;
}

#endif

#ifdef NIDIUM_NO_OPENGL
uint32_t ANGLEContext::wrapTexture(void *texture, int slot)
{
    EGLDisplay display = Display();

    slot = slot ? 1 : 0;

    if (texture == m_Wrapped[slot] && m_WrappedTexture[slot]) {
        return m_WrappedTexture[slot];
    }

    if (m_WrappedImage[slot]) {
        GL_DeleteTextures(1, &m_WrappedTexture[slot]);
        EGL_DestroyImage(display, static_cast<EGLImage>(m_WrappedImage[slot]));

        m_WrappedImage[slot]   = nullptr;
        m_WrappedTexture[slot] = 0;
        m_Wrapped[slot]        = nullptr;
    }

    if (!texture) {
        return 0;
    }

#ifdef _WIN32
    const EGLenum kind = EGL_D3D11_TEXTURE_ANGLE;
#else
    const EGLenum kind = EGL_METAL_TEXTURE_ANGLE;
#endif
    EGLImage image = EGL_CreateImage(display, EGL_NO_CONTEXT, kind, static_cast<EGLClientBuffer>(texture), nullptr);

    if (image == EGL_NO_IMAGE) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't use a texture of the device (EGL error 0x%x)",
                 EGL_GetError());
        return 0;
    }

    GL_GenTextures(1, &m_WrappedTexture[slot]);
    GL_BindTexture(GL_TEXTURE_2D, m_WrappedTexture[slot]);
    GL_EGLImageTargetTexture2DOES(GL_TEXTURE_2D, image);

    m_WrappedImage[slot] = image;
    m_Wrapped[slot]      = texture;

    return m_WrappedTexture[slot];
}

void ANGLEContext::waitEvent(void *event, uint64_t value)
{
#ifndef _WIN32
    EGLDisplay display = Display();

    const EGLAttrib attributes[] = {
        EGL_SYNC_METAL_SHARED_EVENT_OBJECT_ANGLE, reinterpret_cast<EGLAttrib>(event),
        EGL_SYNC_METAL_SHARED_EVENT_SIGNAL_VALUE_HI_ANGLE, static_cast<EGLAttrib>(value >> 32),
        EGL_SYNC_METAL_SHARED_EVENT_SIGNAL_VALUE_LO_ANGLE,
        static_cast<EGLAttrib>(value & 0xffffffff),
        /* Nothing to signal : the event is the one of Skia */
        EGL_SYNC_CONDITION, EGL_SYNC_METAL_SHARED_EVENT_SIGNALED_ANGLE,
        EGL_NONE
    };

    EGLSync sync = EGL_CreateSync(display, EGL_SYNC_METAL_SHARED_EVENT_ANGLE, attributes);

    if (sync == EGL_NO_SYNC) {
        ndm_logf(NDM_LOG_ERROR, "ANGLE", "Can't wait for an event (EGL error 0x%x)",
                 EGL_GetError());
        return;
    }

    /* Encoded in the commands of the context : the CPU doesn't wait */
    EGL_WaitSync(display, sync, 0);
    EGL_DestroySync(display, sync);
#endif
}
#endif

} // namespace Graphics
} // namespace Nidium
