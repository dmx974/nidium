/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The images of a canvas that WebGPU draws, on Windows.

    Dawn draws with Direct3D 12 and Skia with OpenGL. What they have in
    common is Direct3D 11 : a texture made by a device of ours, on the
    adapter of the device of Dawn, and shared by a handle, is a resource of
    Direct3D 12 for Dawn (its "shared texture memory"), and a texture of
    Direct3D 11 can be one of OpenGL through WGL_NV_DX_interop2. Not the same
    one : Direct3D 12 only opens the handles of NT, and the driver of NVIDIA
    refuses the textures that have one (ERROR_OPEN_FAILED). So what was
    drawn is copied by Direct3D 11 in a second texture, which is the one
    OpenGL has.

    The texture Dawn draws in is the same for every image : what was drawn
    in it is copied in an image of Skia when it's presented (by the GPU,
    while the second texture is locked for OpenGL, as the frames of a video
    are : see VideoFrameImage_win.cpp), and Dawn has it back at once. Without
    the extension, and for the first image of a texture (OpenGL sometimes
    reads it black with the driver of NVIDIA, as for the videos), the texture
    is read by the CPU instead.

    Direct3D 12 and Direct3D 11 have each their queue of commands : when an
    access ends, Dawn gives the fence of its queue and the value it will have
    once what was drawn is done, and present() waits for it.

    Everything runs on the main thread. Presenting only uses Direct3D ; the
    copy is made when the image is asked (image(), by the frame), where
    OpenGL and Skia can be used.
*/
#include "Graphics/GPUSwapChain.h"

#include <windows.h>
#include <d3d11_4.h>
#include <dxgi1_2.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <vector>

#include <SDL3/SDL_video.h>

#include <dawn/native/D3DBackend.h>

#include "Graphics/GLHeader.h"

#include "include/core/SkCanvas.h"
#include "include/core/SkColorSpace.h"
#include "include/core/SkData.h"
#include "include/core/SkPaint.h"
#include "include/core/SkShader.h"
#include "include/core/SkString.h"
#include "include/core/SkSurface.h"
#include "include/effects/SkRuntimeEffect.h"
#include "include/gpu/ganesh/GrBackendSurface.h"
#include "include/gpu/ganesh/GrDirectContext.h"
#include "include/gpu/ganesh/SkImageGanesh.h"
#include "include/gpu/ganesh/SkSurfaceGanesh.h"
#include "include/gpu/ganesh/gl/GrGLBackendSurface.h"
#include "include/gpu/ganesh/gl/GrGLTypes.h"

#include "Core/Utils.h"
#include "Frontend/Context.h"
#include "Graphics/GLContext.h"
#include "Graphics/GLState.h"
#include "Graphics/SkiaContext.h"
#include "Interface/UIInterface.h"

// {{{ WGL_NV_DX_interop2
#define WGL_ACCESS_READ_ONLY_NV 0x0000

typedef HANDLE(WINAPI *PFNWGLDXOPENDEVICENVPROC)(void *dxDevice);
typedef HANDLE(WINAPI *PFNWGLDXREGISTEROBJECTNVPROC)(
    HANDLE hDevice, void *dxObject, GLuint name, GLenum type, GLenum access);
typedef BOOL(WINAPI *PFNWGLDXUNREGISTEROBJECTNVPROC)(HANDLE hDevice, HANDLE hObject);
typedef BOOL(WINAPI *PFNWGLDXLOCKOBJECTSNVPROC)(HANDLE hDevice, GLint count, HANDLE *hObjects);
typedef BOOL(WINAPI *PFNWGLDXUNLOCKOBJECTSNVPROC)(HANDLE hDevice, GLint count, HANDLE *hObjects);
// }}}

namespace Nidium {
namespace Graphics {

namespace {

/* How long present() waits for the GPU to draw what was asked : it takes a frame at most */
const DWORD kDrawTimeoutMS = 500;

#define NIDIUM_D3D_RELEASE(x) \
    if (x) {                  \
        (x)->Release();       \
        (x) = nullptr;        \
    }

/* NIDIUM_WEBGPU_DEBUG=1 : what happens to the images of the canvases */
bool Debug()
{
    static const bool debug = getenv("NIDIUM_WEBGPU_DEBUG") != nullptr;

    return debug;
}

// {{{ Sharing : the Direct3D 11 device of an adapter, and what gives its textures to OpenGL
struct Sharing
{
    LUID m_Adapter         = {};
    ID3D11Device *m_Device = nullptr;
    /* Opens the fences of Direct3D 12. Null before Windows 10 1703 */
    ID3D11Device5 *m_Device5       = nullptr;
    ID3D11DeviceContext *m_Context = nullptr;
    /* What a fence signals */
    HANDLE m_Event = nullptr;

    /* What tells that the device did what it was asked : a fence of its own, or a query before 1703 */
    ID3D11DeviceContext4 *m_Context4 = nullptr;
    ID3D11Fence *m_Fence             = nullptr;
    uint64_t m_FenceValue            = 0;
    ID3D11Query *m_Done              = nullptr;

    /* WGL_NV_DX_interop2 : asked once, when the first image is copied */
    bool m_GLTried                                  = false;
    HANDLE m_GLDevice                               = nullptr;
    PFNWGLDXREGISTEROBJECTNVPROC RegisterObject     = nullptr;
    PFNWGLDXUNREGISTEROBJECTNVPROC UnregisterObject = nullptr;
    PFNWGLDXLOCKOBJECTSNVPROC LockObjects           = nullptr;
    PFNWGLDXUNLOCKOBJECTSNVPROC UnlockObjects       = nullptr;

    bool openGL();
    bool finish();
};

/* One per adapter : they stay for as long as the process */
std::vector<Sharing *> g_Sharings;

bool MainContextIsThere()
{
    Interface::UIInterface *ui = Interface::__NidiumUI;

    return ui && ui->getNidiumContext() && ui->getNidiumContext()->getGLState()
           && ui->getNidiumContext()->getGLState()->getNidiumGLContext();
}

void MakeMainCurrent()
{
    NIDIUM_GL_MAIN_IFACE->makeCurrent();
}

/* The device the textures of the canvases of |device| are made with */
Sharing *GetSharing(WGPUDevice device)
{
    WGPUAdapter adapter  = wgpuDeviceGetAdapter(device);
    WGPUAdapterInfo info = WGPU_ADAPTER_INFO_INIT;
    Microsoft::WRL::ComPtr<IDXGIAdapter> dxgi;

    if (!adapter) {
        return nullptr;
    }

    /* The adapter of Direct3D behind the one of Dawn : a shared texture stays on its adapter */
    if (wgpuAdapterGetInfo(adapter, &info) == WGPUStatus_Success) {
        if (info.backendType == WGPUBackendType_D3D12 || info.backendType == WGPUBackendType_D3D11) {
            dxgi = dawn::native::d3d::GetDXGIAdapter(adapter);
        }

        wgpuAdapterInfoFreeMembers(info);
    }

    wgpuAdapterRelease(adapter);

    DXGI_ADAPTER_DESC desc = {};

    if (!dxgi || FAILED(dxgi->GetDesc(&desc))) {
        return nullptr;
    }

    for (Sharing *sharing : g_Sharings) {
        if (sharing->m_Adapter.LowPart == desc.AdapterLuid.LowPart
            && sharing->m_Adapter.HighPart == desc.AdapterLuid.HighPart) {
            return sharing;
        }
    }

    static const D3D_FEATURE_LEVEL levels[] = { D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0 };
    ID3D11Device *d3d                       = nullptr;
    ID3D11DeviceContext *context            = nullptr;

    HRESULT hr = D3D11CreateDevice(dxgi.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr,
                                   D3D11_CREATE_DEVICE_BGRA_SUPPORT, levels, 2, D3D11_SDK_VERSION,
                                   &d3d, nullptr, &context);

    if (hr == E_INVALIDARG) {
        /* A system that doesn't know 11.1 refuses the whole list */
        hr = D3D11CreateDevice(dxgi.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr,
                               D3D11_CREATE_DEVICE_BGRA_SUPPORT, levels + 1, 1, D3D11_SDK_VERSION,
                               &d3d, nullptr, &context);
    }

    if (FAILED(hr) || !d3d || !context) {
        ndm_logf(NDM_LOG_ERROR, "WebGPU",
                 "No Direct3D 11 device for the canvases (0x%08lx) : they show nothing",
                 static_cast<unsigned long>(hr));
        NIDIUM_D3D_RELEASE(context);
        NIDIUM_D3D_RELEASE(d3d);

        return nullptr;
    }

    Sharing *sharing = new Sharing();

    sharing->m_Adapter = desc.AdapterLuid;
    sharing->m_Device  = d3d;
    sharing->m_Context = context;
    sharing->m_Event   = CreateEventW(nullptr, TRUE, FALSE, nullptr);

    d3d->QueryInterface(__uuidof(ID3D11Device5), reinterpret_cast<void **>(&sharing->m_Device5));
    context->QueryInterface(__uuidof(ID3D11DeviceContext4),
                            reinterpret_cast<void **>(&sharing->m_Context4));

    if (sharing->m_Device5 && sharing->m_Context4) {
        sharing->m_Device5->CreateFence(0, D3D11_FENCE_FLAG_NONE, __uuidof(ID3D11Fence),
                                        reinterpret_cast<void **>(&sharing->m_Fence));
    }

    if (!sharing->m_Fence) {
        D3D11_QUERY_DESC query = { D3D11_QUERY_EVENT, 0 };

        d3d->CreateQuery(&query, &sharing->m_Done);
    }

    g_Sharings.push_back(sharing);

    return sharing;
}

/* What gives the textures of the device to OpenGL, false without it. Needs the main context */
bool Sharing::openGL()
{
    if (m_GLTried) {
        return m_GLDevice != nullptr;
    }

    m_GLTried = true;

    if (getenv("NIDIUM_NO_DX_INTEROP")) {
        return false;
    }

    MakeMainCurrent();

    /* wglGetProcAddress() (<wingdi.h> isn't included : NOGDI) */
    PFNWGLDXOPENDEVICENVPROC OpenDevice
        = reinterpret_cast<PFNWGLDXOPENDEVICENVPROC>(SDL_GL_GetProcAddress("wglDXOpenDeviceNV"));

    RegisterObject = reinterpret_cast<PFNWGLDXREGISTEROBJECTNVPROC>(
        SDL_GL_GetProcAddress("wglDXRegisterObjectNV"));
    UnregisterObject = reinterpret_cast<PFNWGLDXUNREGISTEROBJECTNVPROC>(
        SDL_GL_GetProcAddress("wglDXUnregisterObjectNV"));
    LockObjects
        = reinterpret_cast<PFNWGLDXLOCKOBJECTSNVPROC>(SDL_GL_GetProcAddress("wglDXLockObjectsNV"));
    UnlockObjects = reinterpret_cast<PFNWGLDXUNLOCKOBJECTSNVPROC>(
        SDL_GL_GetProcAddress("wglDXUnlockObjectsNV"));

    if (OpenDevice && RegisterObject && UnregisterObject && LockObjects && UnlockObjects) {
        m_GLDevice = OpenDevice(m_Device);
    }

    if (!m_GLDevice) {
        ndm_log(NDM_LOG_INFO, "WebGPU",
                "WGL_NV_DX_interop2 isn't available : what the canvases draw is copied to memory");
    }

    return m_GLDevice != nullptr;
}

/*
    Until the GPU did what the device was asked. wglDXLockObjectsNV() doesn't
    wait for it (see the frames of the videos) : what OpenGL reads then is
    what the texture had before.
*/
bool Sharing::finish()
{
    if (m_Fence && m_Event) {
        m_FenceValue++;

        if (SUCCEEDED(m_Context4->Signal(m_Fence, m_FenceValue))) {
            m_Context->Flush();

            if (m_Fence->GetCompletedValue() >= m_FenceValue) {
                return true;
            }

            ResetEvent(m_Event);

            return SUCCEEDED(m_Fence->SetEventOnCompletion(m_FenceValue, m_Event))
                   && WaitForSingleObject(m_Event, kDrawTimeoutMS) == WAIT_OBJECT_0;
        }
    }

    if (!m_Done) {
        m_Context->Flush();

        return true;
    }

    m_Context->End(m_Done);
    m_Context->Flush();

    /* A copy takes a fraction of a millisecond : the timers of the system are coarser */
    ULONGLONG start = GetTickCount64();
    BOOL done       = FALSE;

    for (;;) {
        HRESULT hr = m_Context->GetData(m_Done, &done, sizeof(done), 0);

        if (FAILED(hr) || (hr == S_OK && done)) {
            return true;
        }

        if (GetTickCount64() - start > kDrawTimeoutMS) {
            return false;
        }

        SwitchToThread();
    }
}
// }}}

// {{{ Formats
DXGI_FORMAT TextureFormat(WGPUTextureFormat format)
{
    switch (format) {
        case WGPUTextureFormat_RGBA8Unorm:
            return DXGI_FORMAT_R8G8B8A8_UNORM;
        case WGPUTextureFormat_RGBA16Float:
            return DXGI_FORMAT_R16G16B16A16_FLOAT;
        default:
            return DXGI_FORMAT_B8G8R8A8_UNORM;
    }
}

/* The pixels as the texture has them, for Skia */
SkColorType MemoryColorType(WGPUTextureFormat format)
{
    switch (format) {
        case WGPUTextureFormat_RGBA8Unorm:
            return kRGBA_8888_SkColorType;
        case WGPUTextureFormat_RGBA16Float:
            return kRGBA_F16_SkColorType;
        default:
            return kBGRA_8888_SkColorType;
    }
}

/* What samples |image| with an alpha of one : the alpha of an opaque canvas is ignored */
sk_sp<SkShader> OpaqueShader(const sk_sp<SkImage> &image)
{
    static sk_sp<SkRuntimeEffect> effect
        = SkRuntimeEffect::MakeForShader(
              SkString("uniform shader image;"
                       "half4 main(float2 at) { return half4(image.eval(at).rgb, 1); }"))
              .effect;

    if (!effect) {
        return nullptr;
    }

    sk_sp<SkShader> children[] = { image->makeShader(SkSamplingOptions()) };

    return effect->makeShader(nullptr, children, 1);
}

void WorkDone(WGPUQueueWorkDoneStatus, WGPUStringView, void *, void *)
{
}
// }}}

} // namespace

const WGPUFeatureName GPUSwapChain::kFeatures[2] = { WGPUFeatureName_SharedTextureMemoryDXGISharedHandle,
                                                     WGPUFeatureName_SharedFenceDXGISharedHandle };

bool GPUSwapChain::IsSupportedFormat(WGPUTextureFormat format)
{
    return format == WGPUTextureFormat_BGRA8Unorm || format == WGPUTextureFormat_RGBA8Unorm
           || format == WGPUTextureFormat_RGBA16Float;
}

// {{{ Shared
struct GPUSwapChain::Shared
{
    enum Pending {
        kNothing_Pending,
        /* The texture has an image that wasn't copied yet */
        kDrawn_Pending,
        /* Presented without anything drawn : a transparent image */
        kBlank_Pending
    };

    Sharing *m_Sharing = nullptr;
    bool m_Tried       = false;
    /* What Dawn draws in : a texture of ours, and the memory of Dawn it is */
    ID3D11Texture2D *m_Texture       = nullptr;
    WGPUSharedTextureMemory m_Memory = nullptr;

    /* Where the texture is copied to be read by the CPU */
    ID3D11Texture2D *m_Staging = nullptr;

    /* The texture OpenGL has : what was drawn is copied in it */
    ID3D11Texture2D *m_GLSource = nullptr;
    GLuint m_GLTexture          = 0;
    HANDLE m_GLObject           = nullptr;
    bool m_GLFailed             = false;
    /* Images OpenGL could have copied */
    int m_GLUses = 0;

    /* The fence of the queue of Dawn, and the same one for Direct3D 11 */
    WGPUSharedFence m_Fence = nullptr;
    ID3D11Fence *m_D3DFence = nullptr;

    Pending m_Pending = kNothing_Pending;
    sk_sp<SkImage> m_Image;
    sk_sp<SkImage> m_Blank;

    bool prepare(const Config &config);
    bool waitFor(WGPUSharedFence fence, uint64_t value);
    void waitForQueue(const Config &config);
    void resolve(const Config &config, bool withOpenGL);
    sk_sp<SkImage> copy(const Config &config);
    sk_sp<SkImage> read(const Config &config);
    sk_sp<SkImage> blank(const Config &config);
    void release();
};

/* The texture, and what makes it memory of the device of Dawn */
bool GPUSwapChain::Shared::prepare(const Config &config)
{
    if (m_Memory) {
        return true;
    }

    if (m_Tried) {
        return false;
    }

    m_Tried   = true;
    m_Sharing = GetSharing(config.device);

    if (!m_Sharing) {
        return false;
    }

    D3D11_TEXTURE2D_DESC desc = {};

    desc.Width            = config.width;
    desc.Height           = config.height;
    desc.MipLevels        = 1;
    desc.ArraySize        = 1;
    desc.Format           = TextureFormat(config.format);
    desc.SampleDesc.Count = 1;
    desc.Usage            = D3D11_USAGE_DEFAULT;
    desc.BindFlags        = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
    /* A handle of NT is what Direct3D 12 opens ; no keyed mutex : fences order who uses it */
    desc.MiscFlags = D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE;

    HRESULT hr = E_FAIL;

    if (config.usage & WGPUTextureUsage_StorageBinding) {
        /* Refused for the formats the adapter can't write this way : Dawn then refuses the usage */
        desc.BindFlags |= D3D11_BIND_UNORDERED_ACCESS;
        hr = m_Sharing->m_Device->CreateTexture2D(&desc, nullptr, &m_Texture);
        desc.BindFlags &= ~D3D11_BIND_UNORDERED_ACCESS;
    }

    if (FAILED(hr)) {
        hr = m_Sharing->m_Device->CreateTexture2D(&desc, nullptr, &m_Texture);
    }

    IDXGIResource1 *resource = nullptr;
    HANDLE handle            = nullptr;

    if (SUCCEEDED(hr)) {
        hr = m_Texture->QueryInterface(__uuidof(IDXGIResource1), reinterpret_cast<void **>(&resource));
    }

    if (SUCCEEDED(hr)) {
        hr = resource->CreateSharedHandle(
            nullptr, DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE, nullptr, &handle);
    }

    NIDIUM_D3D_RELEASE(resource);

    if (FAILED(hr) || !handle) {
        ndm_logf(NDM_LOG_ERROR, "WebGPU",
                 "No shared texture of %dx%d for a canvas (0x%08lx)", config.width, config.height,
                 static_cast<unsigned long>(hr));
        NIDIUM_D3D_RELEASE(m_Texture);

        return false;
    }

    WGPUSharedTextureMemoryDXGISharedHandleDescriptor shared
        = WGPU_SHARED_TEXTURE_MEMORY_DXGI_SHARED_HANDLE_DESCRIPTOR_INIT;
    WGPUSharedTextureMemoryDescriptor descriptor = WGPU_SHARED_TEXTURE_MEMORY_DESCRIPTOR_INIT;

    shared.handle          = handle;
    shared.useKeyedMutex   = false;
    descriptor.nextInChain = &shared.chain;

    /* An error object when the device can't (it doesn't have the feature, it's lost) */
    m_Memory = wgpuDeviceImportSharedTextureMemory(config.device, &descriptor);

    /* Dawn opened the resource : it doesn't keep the handle */
    CloseHandle(handle);

    return m_Memory != nullptr;
}

/* Until the queue of Dawn did what |fence| has |value| for */
bool GPUSwapChain::Shared::waitFor(WGPUSharedFence fence, uint64_t value)
{
    if (fence != m_Fence) {
        /* One fence per queue : it's opened once */
        NIDIUM_D3D_RELEASE(m_D3DFence);

        if (m_Fence) {
            wgpuSharedFenceRelease(m_Fence);
        }

        m_Fence = fence;
        wgpuSharedFenceAddRef(m_Fence);

        WGPUSharedFenceExportInfo info = WGPU_SHARED_FENCE_EXPORT_INFO_INIT;
        WGPUSharedFenceDXGISharedHandleExportInfo dxgi
            = WGPU_SHARED_FENCE_DXGI_SHARED_HANDLE_EXPORT_INFO_INIT;

        info.nextInChain = &dxgi.chain;
        wgpuSharedFenceExportInfo(m_Fence, &info);

        if (info.type == WGPUSharedFenceType_DXGISharedHandle && dxgi.handle && m_Sharing->m_Device5) {
            /* The handle belongs to the fence of Dawn, which is kept */
            m_Sharing->m_Device5->OpenSharedFence(static_cast<HANDLE>(dxgi.handle),
                                                  __uuidof(ID3D11Fence),
                                                  reinterpret_cast<void **>(&m_D3DFence));
        }
    }

    if (!m_D3DFence || !m_Sharing->m_Event) {
        return false;
    }

    if (m_D3DFence->GetCompletedValue() >= value) {
        return true;
    }

    ResetEvent(m_Sharing->m_Event);

    if (FAILED(m_D3DFence->SetEventOnCompletion(value, m_Sharing->m_Event))) {
        return false;
    }

    return WaitForSingleObject(m_Sharing->m_Event, kDrawTimeoutMS) == WAIT_OBJECT_0;
}

/* Until the queue of Dawn did everything it was given : when it gives no fence to wait for */
void GPUSwapChain::Shared::waitForQueue(const Config &config)
{
    WGPUQueue queue                    = wgpuDeviceGetQueue(config.device);
    WGPUQueueWorkDoneCallbackInfo done = WGPU_QUEUE_WORK_DONE_CALLBACK_INFO_INIT;
    WGPUFutureWaitInfo wait            = WGPU_FUTURE_WAIT_INFO_INIT;

    done.mode     = WGPUCallbackMode_WaitAnyOnly;
    done.callback = WorkDone;

    wait.future = wgpuQueueOnSubmittedWorkDone(queue, done);
    wgpuInstanceWaitAny(config.instance, 1, &wait, kDrawTimeoutMS * 1000000ull);

    wgpuQueueRelease(queue);
}

/*
    The texture as an image of Skia, copied by the GPU. Null when OpenGL
    can't have the texture, and for the first image it could have.
*/
sk_sp<SkImage> GPUSwapChain::Shared::copy(const Config &config)
{
    GrDirectContext *direct = SkiaContext::GetGrContext();

    if (!direct || m_GLFailed || !MainContextIsThere() || !m_Sharing->openGL()) {
        if (Debug()) {
            fprintf(stderr, "[webgpu] no copy by the GPU : %s\n",
                    !direct ? "no context of Skia"
                            : m_GLFailed ? "the texture was refused"
                                         : !MainContextIsThere() ? "no OpenGL context" : "no interop");
        }

        return nullptr;
    }

    Sharing *sharing = m_Sharing;

    MakeMainCurrent();

    if (!m_GLObject) {
        D3D11_TEXTURE2D_DESC desc = {};

        m_Texture->GetDesc(&desc);

        /* The same one, without what shares it */
        desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
        desc.MiscFlags = 0;

        bool ok = SUCCEEDED(sharing->m_Device->CreateTexture2D(&desc, nullptr, &m_GLSource));

        if (ok) {
            NIDIUM_GL_CALL_MAIN(GenTextures(1, &m_GLTexture));

            m_GLObject = sharing->RegisterObject(sharing->m_GLDevice, m_GLSource, m_GLTexture,
                                                 GL_TEXTURE_2D, WGL_ACCESS_READ_ONLY_NV);

            /* Locked once before Direct3D writes it : see the frames of the videos */
            ok = m_GLObject != nullptr && sharing->LockObjects(sharing->m_GLDevice, 1, &m_GLObject)
                 && sharing->UnlockObjects(sharing->m_GLDevice, 1, &m_GLObject);
        }

        /* Skia tracks what is bound */
        direct->resetContext();

        if (!ok) {
            DWORD error = GetLastError();

            ndm_logf(NDM_LOG_INFO, "WebGPU",
                     "OpenGL can't have the texture of a canvas (%lu) : it's copied to memory", error);
            if (Debug()) {
                fprintf(stderr, "[webgpu] the texture is refused by OpenGL : %s, error 0x%lx\n",
                        m_GLObject ? "locking it failed" : "registering it failed", error);
            }
            m_GLFailed = true;

            return nullptr;
        }
    }

    sharing->m_Context->CopyResource(m_GLSource, m_Texture);

    if (!sharing->finish() || m_GLUses++ == 0) {
        /* The first image of a texture is the one OpenGL sometimes reads black */
        return nullptr;
    }

    if (!sharing->LockObjects(sharing->m_GLDevice, 1, &m_GLObject)) {
        direct->resetContext();

        return nullptr;
    }

    /* The interop changes the state of OpenGL Skia keeps track of */
    direct->resetContext();

    bool floats      = config.format == WGPUTextureFormat_RGBA16Float;
    SkColorType type = floats ? kRGBA_F16_SkColorType : kRGBA_8888_SkColorType;
    GrGLTextureInfo info;

    info.fTarget = GL_TEXTURE_2D;
    info.fID     = m_GLTexture;
    /* The channels are the ones of OpenGL, whatever order Direct3D has them in */
    info.fFormat = floats ? GL_RGBA16F : GL_RGBA8;

    GrBackendTexture backend
        = GrBackendTextures::MakeGL(config.width, config.height, skgpu::Mipmapped::kNo, info);

    /* The first row of a texture of WebGPU is the top one */
    sk_sp<SkImage> image;
    sk_sp<SkImage> shared = SkImages::BorrowTextureFrom(direct, backend, kTopLeft_GrSurfaceOrigin, type,
                                                        kPremul_SkAlphaType, nullptr);
    sk_sp<SkSurface> surface = SkSurfaces::RenderTarget(
        direct, skgpu::Budgeted::kYes,
        SkImageInfo::Make(config.width, config.height, type,
                          config.opaque ? kOpaque_SkAlphaType : kPremul_SkAlphaType));

    if (shared && surface) {
        SkPaint paint;
        sk_sp<SkShader> opaque = config.opaque ? OpaqueShader(shared) : nullptr;

        paint.setBlendMode(SkBlendMode::kSrc);

        if (opaque) {
            paint.setShader(opaque);
            surface->getCanvas()->drawPaint(paint);
        } else {
            surface->getCanvas()->drawImage(shared, 0, 0, SkSamplingOptions(), &paint);
        }

        opaque.reset();
        shared.reset();
        /* The commands that read the texture are given to OpenGL before it's unlocked */
        direct->flushAndSubmit(surface.get());
        image = surface->makeImageSnapshot();
    }

    MakeMainCurrent();
    sharing->UnlockObjects(sharing->m_GLDevice, 1, &m_GLObject);
    direct->resetContext();

    return image;
}

/* The texture as an image of Skia, read by the CPU */
sk_sp<SkImage> GPUSwapChain::Shared::read(const Config &config)
{
    ID3D11DeviceContext *context = m_Sharing->m_Context;

    if (!m_Staging) {
        D3D11_TEXTURE2D_DESC desc = {};

        m_Texture->GetDesc(&desc);

        desc.Usage          = D3D11_USAGE_STAGING;
        desc.BindFlags      = 0;
        desc.MiscFlags      = 0;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;

        if (FAILED(m_Sharing->m_Device->CreateTexture2D(&desc, nullptr, &m_Staging))) {
            return nullptr;
        }
    }

    D3D11_MAPPED_SUBRESOURCE mapped = {};

    context->CopyResource(m_Staging, m_Texture);

    /* Waits until the copy is made */
    if (FAILED(context->Map(m_Staging, 0, D3D11_MAP_READ, 0, &mapped)) || !mapped.pData) {
        return nullptr;
    }

    SkImageInfo info = SkImageInfo::Make(config.width, config.height, MemoryColorType(config.format),
                                         config.opaque ? kOpaque_SkAlphaType : kPremul_SkAlphaType);
    size_t rowBytes    = info.minRowBytes();
    sk_sp<SkData> data = SkData::MakeUninitialized(rowBytes * config.height);
    uint8_t *pixels    = static_cast<uint8_t *>(data->writable_data());
    bool floats        = config.format == WGPUTextureFormat_RGBA16Float;

    for (int y = 0; y < config.height; y++) {
        uint8_t *row = pixels + y * rowBytes;

        memcpy(row, static_cast<const uint8_t *>(mapped.pData) + y * mapped.RowPitch, rowBytes);

        if (!config.opaque) {
            continue;
        }

        /* The alpha of an opaque canvas is one, whatever was drawn */
        if (floats) {
            uint16_t *halves = reinterpret_cast<uint16_t *>(row);

            for (int x = 0; x < config.width; x++) {
                halves[x * 4 + 3] = 0x3C00;
            }
        } else {
            for (int x = 0; x < config.width; x++) {
                row[x * 4 + 3] = 0xFF;
            }
        }
    }

    context->Unmap(m_Staging, 0);

    return SkImages::RasterFromData(info, data, rowBytes);
}

/* What a canvas nothing was drawn in shows : transparent black (black, when it's opaque) */
sk_sp<SkImage> GPUSwapChain::Shared::blank(const Config &config)
{
    if (!m_Blank) {
        SkImageInfo info
            = SkImageInfo::Make(config.width, config.height, kRGBA_8888_SkColorType,
                                config.opaque ? kOpaque_SkAlphaType : kPremul_SkAlphaType);
        size_t rowBytes    = info.minRowBytes();
        sk_sp<SkData> data = SkData::MakeZeroInitialized(rowBytes * config.height);

        if (config.opaque) {
            uint8_t *pixels = static_cast<uint8_t *>(data->writable_data());

            for (size_t i = 3; i < data->size(); i += 4) {
                pixels[i] = 0xFF;
            }
        }

        m_Blank = SkImages::RasterFromData(info, data, rowBytes);
    }

    return m_Blank;
}

/* Makes the image of what was presented, if it wasn't made yet */
void GPUSwapChain::Shared::resolve(const Config &config, bool withOpenGL)
{
    if (m_Pending == kNothing_Pending) {
        return;
    }

    sk_sp<SkImage> image;
    const char *how = "blank";

    if (m_Pending == kBlank_Pending) {
        image = this->blank(config);
    } else {
        if (withOpenGL && (image = this->copy(config))) {
            how = "copied by the GPU";
        } else {
            image = this->read(config);
            how   = "read by the CPU";
        }
    }

    m_Pending = kNothing_Pending;

    if (Debug()) {
        fprintf(stderr, "[webgpu] image %dx%d : %s%s\n", config.width, config.height, how,
                image ? "" : " (failed)");
    }

    if (image) {
        /* Otherwise the image stays what it was */
        m_Image = image;
    }
}

void GPUSwapChain::Shared::release()
{
    m_Image.reset();
    m_Blank.reset();

    if ((m_GLObject || m_GLTexture) && MainContextIsThere()) {
        MakeMainCurrent();

        if (m_GLObject) {
            m_Sharing->UnregisterObject(m_Sharing->m_GLDevice, m_GLObject);
        }

        if (m_GLTexture) {
            NIDIUM_GL_CALL_MAIN(DeleteTextures(1, &m_GLTexture));
        }

        /* This runs at any time (the collector) : Skia is told what it tracks changed */
        if (GrDirectContext *direct = SkiaContext::GetGrContext()) {
            direct->resetContext();
        }
    }

    m_GLObject  = nullptr;
    m_GLTexture = 0;

    NIDIUM_D3D_RELEASE(m_D3DFence);

    if (m_Fence) {
        wgpuSharedFenceRelease(m_Fence);
        m_Fence = nullptr;
    }

    if (m_Memory) {
        wgpuSharedTextureMemoryRelease(m_Memory);
        m_Memory = nullptr;
    }

    NIDIUM_D3D_RELEASE(m_GLSource);
    NIDIUM_D3D_RELEASE(m_Staging);
    NIDIUM_D3D_RELEASE(m_Texture);
}
// }}}

GPUSwapChain::GPUSwapChain(const Config &config) : m_Config(config)
{
    m_Config.width  = nidium_max(m_Config.width, 1);
    m_Config.height = nidium_max(m_Config.height, 1);
    m_Shared        = new Shared();

    wgpuDeviceAddRef(m_Config.device);
}

GPUSwapChain::~GPUSwapChain()
{
    if (m_Texture) {
        if (m_Accessed) {
            WGPUSharedTextureMemoryEndAccessState state = WGPU_SHARED_TEXTURE_MEMORY_END_ACCESS_STATE_INIT;

            if (wgpuSharedTextureMemoryEndAccess(m_Shared->m_Memory, m_Texture, &state)
                == WGPUStatus_Success) {
                wgpuSharedTextureMemoryEndAccessStateFreeMembers(state);
            }
        }

        wgpuTextureDestroy(m_Texture);
        wgpuTextureRelease(m_Texture);
    }

    m_Shared->release();
    delete m_Shared;

    wgpuDeviceRelease(m_Config.device);
}

WGPUTexture GPUSwapChain::acquire()
{
    if (m_Texture) {
        return m_Texture;
    }

    /* What was presented and never asked for : read before it's drawn over */
    m_Shared->resolve(m_Config, false);

    WGPUTextureDescriptor descriptor = WGPU_TEXTURE_DESCRIPTOR_INIT;

    descriptor.usage           = m_Config.usage;
    descriptor.dimension       = WGPUTextureDimension_2D;
    descriptor.size            = { static_cast<uint32_t>(m_Config.width),
                                   static_cast<uint32_t>(m_Config.height), 1 };
    descriptor.format          = m_Config.format;
    descriptor.viewFormatCount = m_Config.viewFormats.size();
    descriptor.viewFormats     = m_Config.viewFormats.data();

    m_Accessed = false;

    if (!m_Shared->prepare(m_Config)) {
        /* No memory for it : a texture that is an error, as the device would give */
        descriptor.usage = WGPUTextureUsage_None;
        m_Texture        = wgpuDeviceCreateTexture(m_Config.device, &descriptor);

        return m_Texture;
    }

    m_Texture = wgpuSharedTextureMemoryCreateTexture(m_Shared->m_Memory, &descriptor);

    if (!m_Texture) {
        return nullptr;
    }

    /*
        Not initialized : Dawn clears it before its first use, unless that
        use is a pass that clears it. Nothing to wait for : what read the
        texture last (OpenGL, while it had it locked, or the CPU) is done.
    */
    WGPUSharedTextureMemoryBeginAccessDescriptor begin
        = WGPU_SHARED_TEXTURE_MEMORY_BEGIN_ACCESS_DESCRIPTOR_INIT;

    begin.concurrentRead = false;
    begin.initialized    = false;

    m_Accessed = wgpuSharedTextureMemoryBeginAccess(m_Shared->m_Memory, m_Texture, &begin)
                 == WGPUStatus_Success;

    return m_Texture;
}

bool GPUSwapChain::present()
{
    if (!m_Texture) {
        return false;
    }

    bool drawn = false, ended = false;

    if (m_Accessed) {
        WGPUSharedTextureMemoryEndAccessState state = WGPU_SHARED_TEXTURE_MEMORY_END_ACCESS_STATE_INIT;

        /* Submits what uses the texture */
        if (wgpuSharedTextureMemoryEndAccess(m_Shared->m_Memory, m_Texture, &state)
            == WGPUStatus_Success) {
            ended = true;
            drawn = state.initialized;

            if (drawn) {
                bool waited = state.fenceCount > 0;

                for (size_t i = 0; i < state.fenceCount; i++) {
                    if (!m_Shared->waitFor(state.fences[i], state.signaledValues[i])) {
                        waited = false;
                    }
                }

                if (!waited) {
                    m_Shared->waitForQueue(m_Config);
                }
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

    /* The image is made when it's asked for : this can run where OpenGL can't be used */
    m_Shared->m_Pending = drawn ? Shared::kDrawn_Pending : Shared::kBlank_Pending;
    m_Version++;

    return true;
}

sk_sp<SkImage> GPUSwapChain::image()
{
    m_Shared->resolve(m_Config, true);

    return m_Shared->m_Image;
}

} // namespace Graphics
} // namespace Nidium
