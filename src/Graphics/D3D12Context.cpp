/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/D3D12Context.h"

#include <windows.h>
/* First : it includes the header of Direct3D 12 Dawn wants */
#include <dawn/native/D3D12Backend.h>
#include <d3d11_4.h>
#include <dcomp.h>
#include <dxgi1_6.h>
#include <wrl/client.h>

#include <atomic>
#include <utility>
#include <vector>

#include "include/core/SkCanvas.h"
#include "include/core/SkColorSpace.h"
#include "include/core/SkImageInfo.h"
#include "include/core/SkSurfaceProps.h"
#include "include/gpu/graphite/BackendTexture.h"
#include "include/gpu/graphite/Surface.h"
#include "include/gpu/graphite/dawn/DawnGraphiteTypes.h"

#include "Core/Utils.h"
#include "Graphics/DawnDevice.h"
#include "Graphics/GraphiteContext.h"
#include "Interface/FrameTrace.h"

using Microsoft::WRL::ComPtr;

/* Skia only declares it for itself (DawnGraphiteUtils.h) */
namespace skgpu::graphite::BackendTextures {
WGPUTexture GetDawnTexturePtr(const BackendTexture &);
}

namespace Nidium {
namespace Graphics {

/* One is shown, one waits for the next refresh, one is drawn in */
static const UINT kBuffers = 3;
/* A region of more pieces than this is copied as one : a call each costs more than the pixels */
static const int kMaxPieces = 32;
static const UINT kChainFlags = DXGI_SWAP_CHAIN_FLAG_FRAME_LATENCY_WAITABLE_OBJECT;

/* The device doesn't answer anymore */
static std::atomic<bool> g_Lost{ false };

static bool IsRemoval(HRESULT error)
{
    return error == DXGI_ERROR_DEVICE_REMOVED || error == DXGI_ERROR_DEVICE_RESET || error == DXGI_ERROR_DEVICE_HUNG;
}

static void LogError(const char *what, HRESULT error)
{
    if (IsRemoval(error)) {
        D3D12Context::Lost();
    }

    if (g_Lost.load(std::memory_order_relaxed)) {
        /* Everything fails then, for the same reason : told once */
        return;
    }

    ndm_logf(NDM_LOG_ERROR, "D3D12Context", "%s (0x%08lx)", what, static_cast<unsigned long>(error));
}

// {{{ The devices
namespace {
/* What is of the process : it has one device of Skia, as it has one context */
struct Devices
{
    /* Skia's, the ones Dawn has */
    ComPtr<ID3D12Device> device;
    ComPtr<ID3D12CommandQueue> queue;
    LUID adapter = {};

    /* What was sent to the queue */
    ComPtr<ID3D12Fence> fence;
    HANDLE shared       = nullptr;
    uint64_t submission = 0;
    HANDLE reached      = nullptr;
    /*
        Signaled by the device only when it's lost, what waits for it, and what is called then. (Not |fence| : what
        waits for one that is shared is also woken up when another device closes it)
    */
    ComPtr<ID3D12Fence> life;
    HANDLE removed = nullptr;
    HANDLE watch   = nullptr;
    static void Removed();
    /* What commands that were sent use, until they are done */
    std::vector<std::pair<uint64_t, ComPtr<IUnknown>>> used;

    /* The one of ANGLE */
    ComPtr<ID3D11Device> device11;
    ComPtr<ID3D11DeviceContext4> context11;
    bool tried11 = false;
    /* |fence| for it, and its own, that the queue waits for */
    ComPtr<ID3D11Fence> fence11;
    ComPtr<ID3D11Fence> drawn11;
    ComPtr<ID3D12Fence> drawn;
    uint64_t draws = 0;

    void submitted()
    {
        if (!fence) {
            return;
        }

        queue->Signal(fence.Get(), ++submission);

        const uint64_t done = fence->GetCompletedValue();

        std::erase_if(used, [done](const auto &one) { return one.first <= done; });

        if (context11) {
            context11->Wait(fence11.Get(), submission);
        }
    }

    /* The processor waits : only for what can't be done otherwise (the images of a swap chain that change) */
    void waitUntilDone(uint64_t value)
    {
        if (!fence || fence->GetCompletedValue() >= value) {
            return;
        }

        ResetEvent(reached);

        /* (a device that is lost meanwhile signals it) */
        if (SUCCEEDED(fence->SetEventOnCompletion(value, reached))) {
            WaitForSingleObject(reached, 1000);
        }
    }

    bool start(WGPUDevice dawn);
    bool start11();
    /* Everything goes : the device was lost */
    void stop();
};
} // namespace

static Devices &Get()
{
    /* Never destroyed : the process ends without running destructors */
    static Devices *devices = new Devices();

    return *devices;
}

void Devices::Removed()
{
    if (Get().life->GetCompletedValue() == UINT64_MAX) {
        D3D12Context::Lost();
    }
}

bool Devices::start(WGPUDevice dawn)
{
    device  = dawn::native::d3d12::GetD3D12Device(dawn);
    queue   = dawn::native::d3d12::GetD3D12CommandQueue(dawn);
    reached = CreateEventW(nullptr, TRUE, FALSE, nullptr);

    if (!device || !queue || !reached) {
        return false;
    }

    adapter = device->GetAdapterLuid();

    HRESULT result = device->CreateFence(0, D3D12_FENCE_FLAG_SHARED, IID_PPV_ARGS(&fence));

    if (SUCCEEDED(result)) {
        result = device->CreateSharedHandle(fence.Get(), nullptr, GENERIC_ALL, nullptr, &shared);
    }

    if (FAILED(result)) {
        LogError("No fence", result);
        fence.Reset();
        return false;
    }

    /* A device that is lost signals all its fences with this value */
    removed = CreateEventW(nullptr, TRUE, FALSE, nullptr);

    if (!removed || FAILED(device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&life)))
        || FAILED(life->SetEventOnCompletion(UINT64_MAX, removed))
        || !RegisterWaitForSingleObject(&watch, removed, [](void *, BOOLEAN) { Devices::Removed(); }, nullptr,
                                        INFINITE, WT_EXECUTEONLYONCE)) {
        ndm_log(NDM_LOG_ERROR, "D3D12Context", "A device that is lost will only be seen when something is drawn");
    }

    return true;
}

void Devices::stop()
{
    if (watch) {
        /* Once what it calls returned */
        UnregisterWaitEx(watch, INVALID_HANDLE_VALUE);
        watch = nullptr;
    }

    for (HANDLE *handle : { &removed, &reached, &shared }) {
        if (*handle) {
            CloseHandle(*handle);
            *handle = nullptr;
        }
    }

    used.clear();

    if (context11) {
        /* It keeps what it was given until it's flushed */
        context11->ClearState();
        context11->Flush();
    }

    drawn.Reset();
    drawn11.Reset();
    fence11.Reset();
    context11.Reset();
    device11.Reset();
    tried11 = false;
    life.Reset();
    fence.Reset();
    queue.Reset();
    submission = draws = 0;

    if (device) {
        const ULONG left = device.Detach()->Release();

        if (left) {
            ndm_logf(NDM_LOG_ERROR, "D3D12Context",
                     "The device that was lost still has %lu references : no other one can be made before they go",
                     left);
        }
    }
}

bool Devices::start11()
{
    if (tried11 || !fence) {
        return device11 != nullptr;
    }

    tried11 = true;

    const D3D_FEATURE_LEVEL levels[] = { D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0 };
    ComPtr<IDXGIFactory4> factory;
    ComPtr<IDXGIAdapter> dxgi;
    ComPtr<ID3D11Device> made;
    ComPtr<ID3D11Device5> made5;
    ComPtr<ID3D11DeviceContext> context;
    HANDLE handle  = nullptr;
    HRESULT result = CreateDXGIFactory1(IID_PPV_ARGS(&factory));

    if (SUCCEEDED(result)) {
        result = factory->EnumAdapterByLuid(adapter, IID_PPV_ARGS(&dxgi));
    }

    if (SUCCEEDED(result)) {
        result = D3D11CreateDevice(dxgi.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                                   levels, 2, D3D11_SDK_VERSION, &made, nullptr, &context);
    }

    if (SUCCEEDED(result)) {
        result = made.As(&made5);
    }

    if (SUCCEEDED(result)) {
        result = context.As(&context11);
    }

    if (SUCCEEDED(result)) {
        result = made5->OpenSharedFence(shared, IID_PPV_ARGS(&fence11));
    }

    if (SUCCEEDED(result)) {
        result = made5->CreateFence(0, D3D11_FENCE_FLAG_SHARED, IID_PPV_ARGS(&drawn11));
    }

    if (SUCCEEDED(result)) {
        result = drawn11->CreateSharedHandle(nullptr, GENERIC_ALL, nullptr, &handle);
    }

    if (SUCCEEDED(result)) {
        result = device->OpenSharedHandle(handle, IID_PPV_ARGS(&drawn));
        CloseHandle(handle);
    }

    if (FAILED(result)) {
        LogError("No Direct3D 11 device : no WebGL nor shaders on the canvases", result);
        context11.Reset();
        return false;
    }

    device11 = std::move(made);
    context11->Wait(fence11.Get(), submission);

    return true;
}

bool D3D12Context::IsLost()
{
    return g_Lost.load(std::memory_order_relaxed);
}

bool D3D12Context::CheckLost()
{
    if (!IsLost() && Get().device && FAILED(Get().device->GetDeviceRemovedReason())) {
        Lost();
    }

    return IsLost();
}

void D3D12Context::Lost()
{
    if (g_Lost.exchange(true)) {
        return;
    }

    /* (the device is only replaced by the main thread once nothing says it's lost anymore) */
    const HRESULT reason = Get().device ? Get().device->GetDeviceRemovedReason() : DXGI_ERROR_DEVICE_REMOVED;

    ndm_logf(NDM_LOG_ERROR, "D3D12Context", "The device is lost (0x%08lx)", static_cast<unsigned long>(reason));
}

ID3D11Device *D3D12Context::Device()
{
    return Get().start11() ? Get().device11.Get() : nullptr;
}

void D3D12Context::Drawn()
{
    Devices &devices = Get();

    if (!devices.context11) {
        return;
    }

    if (SUCCEEDED(devices.context11->Signal(devices.drawn11.Get(), ++devices.draws))) {
        /* The queue would wait for what stays in the context otherwise */
        devices.context11->Flush();
        devices.queue->Wait(devices.drawn.Get(), devices.draws);
    }
}

uint64_t D3D12Context::DrawnValue()
{
    Drawn();

    return Get().draws;
}

bool D3D12Context::IsDrawn(uint64_t value)
{
    Devices &devices = Get();

    return !devices.drawn || devices.drawn->GetCompletedValue() >= value;
}

bool D3D12Context::AdapterID(_LUID *id)
{
    if (!Get().device) {
        return false;
    }

    *id = Get().adapter;

    return true;
}

void *D3D12Context::Share(ID3D11Texture2D *texture)
{
    ComPtr<IDXGIResource1> resource;
    HANDLE handle  = nullptr;
    HRESULT result = texture ? texture->QueryInterface(IID_PPV_ARGS(&resource)) : E_POINTER;

    if (SUCCEEDED(result)) {
        result = resource->CreateSharedHandle(nullptr, DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE, nullptr,
                                              &handle);
    }

    if (FAILED(result)) {
        LogError("Can't share a texture", result);
        return nullptr;
    }

    return handle;
}

void D3D12Context::Submitted()
{
    Get().submitted();
}

void *D3D12Context::Fence()
{
    return Get().shared;
}

uint64_t D3D12Context::LastSubmission()
{
    return Get().submission;
}

bool D3D12Context::IsDone(uint64_t submission)
{
    return !Get().fence || Get().fence->GetCompletedValue() >= submission;
}

bool D3D12Context::WaitUntilDone()
{
    const uint64_t submission = Get().submission;

    while (!IsLost() && !IsDone(submission)) {
        Get().waitUntilDone(submission);
    }

    return !IsLost();
}

bool D3D12Context::WaitFor(void *handle, uint64_t value)
{
    Devices &devices = Get();
    ComPtr<ID3D12Fence> fence;
    HRESULT result = devices.device && handle ? devices.device->OpenSharedHandle(handle, IID_PPV_ARGS(&fence)) : E_FAIL;

    if (SUCCEEDED(result)) {
        result = devices.queue->Wait(fence.Get(), value);
    }

    if (FAILED(result)) {
        LogError("Can't wait for another device", result);
        return false;
    }

    /* Until the queue is past it */
    devices.used.emplace_back(devices.submission + 1, std::move(fence));

    return true;
}
// }}}

// {{{ D3D12Context
struct D3D12Context::Window
{
    HWND handle = nullptr;
    ComPtr<IDXGISwapChain3> chain;
    bool transparent = false;
    int width = 0, height = 0;
    /* Signaled when the swap chain takes another image */
    HANDLE ready = nullptr;
    /* It was, and no image was given since */
    bool isReady = false;

    ComPtr<IDCompositionDevice> composition;
    ComPtr<IDCompositionTarget> target;
    ComPtr<IDCompositionVisual> visual;

    /* What Skia draws in */
    ComPtr<ID3D12Resource> texture;
    int textureWidth = 0, textureHeight = 0;

    /* The copies : what was sent with each allocator */
    ComPtr<ID3D12CommandAllocator> allocators[kBuffers];
    uint64_t copies[kBuffers] = {};
    int copy                  = 0;
    ComPtr<ID3D12GraphicsCommandList> commands;

    /* What each image of the swap chain doesn't have yet, and what the window doesn't show yet */
    SkRegion missing[kBuffers];
    SkRegion unseen;

    ~Window()
    {
        if (ready) {
            CloseHandle(ready);
        }
    }

    void changed(const SkRegion &region)
    {
        for (SkRegion &buffer : missing) {
            buffer.op(region, SkRegion::kUnion_Op);
        }

        unseen.op(region, SkRegion::kUnion_Op);
    }
};

/* The pieces of |region|, or the smallest rectangle that has it when there are too many */
static std::vector<RECT> Pieces(const SkRegion &region)
{
    std::vector<RECT> pieces;

    if (region.computeRegionComplexity() > kMaxPieces) {
        const SkIRect &all = region.getBounds();

        pieces.push_back({ all.fLeft, all.fTop, all.fRight, all.fBottom });

        return pieces;
    }

    for (SkRegion::Iterator it(region); !it.done(); it.next()) {
        const SkIRect &rect = it.rect();

        pieces.push_back({ rect.fLeft, rect.fTop, rect.fRight, rect.fBottom });
    }

    return pieces;
}

/* A surface of Skia that draws in |imported|, whose reference it takes. |release| gets |arg| when it's done with it */
static sk_sp<SkSurface> MakeSurface(SkiaGPU *gpu, WGPUTexture imported, void (*release)(void *) = nullptr,
                                    void *arg = nullptr)
{
    if (!imported) {
        if (release) {
            release(arg);
        }

        return nullptr;
    }

    SkSurfaceProps props = TextSurfaceProps();
    sk_sp<SkSurface> surface
        = SkSurfaces::WrapBackendTexture(gpu->recorder(), skgpu::graphite::BackendTextures::MakeDawn(imported),
                                         kBGRA_8888_SkColorType, nullptr, &props, release, arg);

    /* The surface has its own */
    wgpuTextureRelease(imported);

    return surface;
}

D3D12Context::D3D12Context() : m_Window(std::make_unique<Window>())
{
}

D3D12Context::~D3D12Context() = default;

D3D12Context *D3D12Context::Create(void *window, bool transparent)
{
    if (!window) {
        return nullptr;
    }

    /* The swap chain needs the queue of Skia : it's made with the first image */
    D3D12Context *self = new D3D12Context();

    self->m_Window->handle = static_cast<HWND>(window);
    self->m_Transparent    = transparent;

    return self;
}

/*
    The library, which stays loaded : Dawn lets it go with its instance, and it crashes when it's loaded a second time
    in a process
*/
static HMODULE KeepDirect3D()
{
    static const HMODULE library = LoadLibraryExW(L"d3d12.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);

    return library;
}

/*
    The device of |adapter|, that every one who asks for one then gets : null as long as something refers to one
    that was lost. Dawn would give another GPU, or the processor, in its place.
*/
static ComPtr<ID3D12Device> MakeDevice(IDXGIAdapter1 *adapter)
{
    const auto create
        = reinterpret_cast<PFN_D3D12_CREATE_DEVICE>(GetProcAddress(KeepDirect3D(), "D3D12CreateDevice"));
    ComPtr<ID3D12Device> device;

    if (!create || FAILED(create(adapter, D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&device)))) {
        return nullptr;
    }

    return device;
}

void D3D12Context::dropDevice()
{
    Window *window = m_Window.get();

    m_Surface.reset();
    m_Presented = m_Submitted = true;
    m_Pending                 = false;

    if (window->visual) {
        /* It has the swap chain, which has the queue */
        window->visual->SetContent(nullptr);
        window->composition->Commit();
    }

    window->chain.Reset();
    window->texture.Reset();
    window->commands.Reset();
    window->textureWidth = window->textureHeight = 0;

    for (UINT i = 0; i < kBuffers; i++) {
        window->allocators[i].Reset();
        window->copies[i] = 0;
    }

    if (window->ready) {
        CloseHandle(window->ready);
        window->ready = nullptr;
    }

    window->isReady = false;
}

sk_sp<SkiaGPU> D3D12Context::createGrContext(const GrContextOptions &)
{
    dawn::native::d3d::RequestAdapterOptionsLUID options;
    /* In the place of one that was lost : on a GPU, or later */
    const bool again = IsLost();
    ComPtr<ID3D12Device> made;
    ComPtr<IDXGIFactory1> factory;
    ComPtr<IDXGIAdapter1> adapter;
    DXGI_ADAPTER_DESC1 description = {};

    KeepDirect3D();

    if (again) {
        Get().stop();
    }

    /* The GPU of the main display (looked up again : its driver was maybe updated), then whatever Dawn finds */
    const bool found = SUCCEEDED(CreateDXGIFactory1(IID_PPV_ARGS(&factory)))
                       && SUCCEEDED(factory->EnumAdapters1(0, &adapter)) && SUCCEEDED(adapter->GetDesc1(&description));

    options.adapterLUID = description.AdapterLuid;

    if (again && (!found || (description.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) || !(made = MakeDevice(adapter.Get())))) {
        return nullptr;
    }

    std::unique_ptr<DawnDevice> dawn
        = DawnDevice::Create(WGPUBackendType_D3D12, found ? reinterpret_cast<WGPUChainedStruct *>(&options) : nullptr,
                             D3D12Context::Lost);

    if (!dawn || !Get().start(dawn->device())) {
        return nullptr;
    }

    ndm_logf(NDM_LOG_INFO, "D3D12Context", "Direct3D 12 : %ls", description.Description);
    /* It's this one that can be from here on */
    g_Lost = false;

    sk_sp<SkiaGPU> context = GraphiteContext::CreateDawn(std::move(dawn));

    if (!context && again) {
        /* To try again */
        g_Lost = true;
    }

    return context;
}

void D3D12Context::setTransparent(bool transparent)
{
    m_Transparent = transparent;
}

bool D3D12Context::createSwapChain(int width, int height)
{
    Devices &devices = Get();
    Window *window   = m_Window.get();
    ComPtr<IDXGIFactory4> factory;
    ComPtr<IDXGISwapChain1> chain;
    HRESULT result = devices.queue ? CreateDXGIFactory1(IID_PPV_ARGS(&factory)) : E_FAIL;

    if (window->chain) {
        devices.waitUntilDone(devices.submission);
        window->chain.Reset();
        CloseHandle(window->ready);
        window->ready   = nullptr;
        window->isReady = false;
    }

    if (SUCCEEDED(result)) {
        DXGI_SWAP_CHAIN_DESC1 shape = {};

        shape.Width            = width;
        shape.Height           = height;
        shape.Format           = DXGI_FORMAT_B8G8R8A8_UNORM;
        shape.SampleDesc.Count = 1;
        shape.BufferUsage      = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        shape.BufferCount      = kBuffers;
        /* The only one there is for a visual, which shows the image at its size : nothing is stretched */
        shape.Scaling = DXGI_SCALING_STRETCH;
        /* An image keeps what it had the last time : only what changed since is copied */
        shape.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
        shape.AlphaMode  = m_Transparent ? DXGI_ALPHA_MODE_PREMULTIPLIED : DXGI_ALPHA_MODE_IGNORE;
        shape.Flags      = kChainFlags;

        result = factory->CreateSwapChainForComposition(devices.queue.Get(), &shape, nullptr, &chain);
    }

    if (SUCCEEDED(result)) {
        result = chain.As(&window->chain);
    }

    if (SUCCEEDED(result) && !window->visual) {
        result = DCompositionCreateDevice(nullptr, IID_PPV_ARGS(&window->composition));

        if (SUCCEEDED(result)) {
            result = window->composition->CreateTargetForHwnd(window->handle, TRUE, &window->target);
        }

        if (SUCCEEDED(result)) {
            result = window->composition->CreateVisual(&window->visual);
        }

        if (SUCCEEDED(result)) {
            result = window->target->SetRoot(window->visual.Get());
        }
    }

    if (SUCCEEDED(result)) {
        result = window->visual->SetContent(window->chain.Get());
    }

    if (SUCCEEDED(result)) {
        result = window->composition->Commit();
    }

    if (FAILED(result)) {
        LogError("Can't create the swap chain of the window", result);
        window->chain.Reset();
        return false;
    }

    window->chain->SetMaximumFrameLatency(1);
    window->ready       = window->chain->GetFrameLatencyWaitableObject();
    window->transparent = m_Transparent;
    window->width       = width;
    window->height      = height;
    window->changed(SkRegion(SkIRect::MakeWH(width, height)));

    return true;
}

bool D3D12Context::resizeSwapChain(int width, int height)
{
    Window *window = m_Window.get();

    /* Nothing may use the images it has */
    Get().waitUntilDone(Get().submission);

    HRESULT result = window->chain->ResizeBuffers(0, width, height, DXGI_FORMAT_UNKNOWN, kChainFlags);

    if (FAILED(result)) {
        LogError("Can't resize the images of the window", result);
        return false;
    }

    window->width  = width;
    window->height = height;
    window->changed(SkRegion(SkIRect::MakeWH(width, height)));

    return true;
}

void D3D12Context::addDamage(const SkRegion &damage)
{
    m_Damage.add(damage);
}

void D3D12Context::damageAll()
{
    m_Damage.addAll();
}

sk_sp<SkSurface> D3D12Context::nextSurface(SkiaGPU *gr, SkRegion *dirty)
{
    Devices &devices = Get();

    if (!gr || !devices.device || IsLost()) {
        return nullptr;
    }

    Window *window = m_Window.get();
    RECT size      = {};

    GetClientRect(window->handle, &size);

    int width  = static_cast<int>(size.right);
    int height = static_cast<int>(size.bottom);

    /* A window in the task bar has no size : it keeps the one it had */
    if ((width < 1 || height < 1) && m_Surface) {
        width  = window->textureWidth;
        height = window->textureHeight;
    }

    width  = nidium_max(width, 1);
    height = nidium_max(height, 1);

    if (!m_Surface || width != window->textureWidth || height != window->textureHeight) {
        WGPUSharedTextureMemoryDXGISharedHandleDescriptor memory
            = WGPU_SHARED_TEXTURE_MEMORY_DXGI_SHARED_HANDLE_DESCRIPTOR_INIT;
        HANDLE handle                    = nullptr;
        const D3D12_HEAP_PROPERTIES heap = { D3D12_HEAP_TYPE_DEFAULT };
        ComPtr<ID3D12Resource> texture;
        D3D12_RESOURCE_DESC shape = {};

        shape.Dimension        = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
        shape.Width            = width;
        shape.Height           = height;
        shape.DepthOrArraySize = 1;
        shape.MipLevels        = 1;
        shape.Format           = DXGI_FORMAT_B8G8R8A8_UNORM;
        shape.SampleDesc.Count = 1;
        /* The second one is what Dawn asks of a texture that isn't its own */
        shape.Flags = D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET | D3D12_RESOURCE_FLAG_ALLOW_SIMULTANEOUS_ACCESS;

        HRESULT result
            = devices.device->CreateCommittedResource(&heap, D3D12_HEAP_FLAG_SHARED, &shape,
                                                      D3D12_RESOURCE_STATE_COMMON, nullptr, IID_PPV_ARGS(&texture));

        if (SUCCEEDED(result)) {
            /* Given by a handle : Dawn only takes a resource as it is with its unsafe functions */
            result = devices.device->CreateSharedHandle(texture.Get(), nullptr, GENERIC_ALL, nullptr, &handle);
        }

        if (FAILED(result)) {
            LogError("Can't create the texture of the window", result);
            return nullptr;
        }

        memory.handle = handle;

        sk_sp<SkSurface> surface
            = MakeSurface(gr, gr->dawn()->importTexture(&memory.chain, DawnDevice::kDrawnUsage));

        CloseHandle(handle);

        if (!surface) {
            return nullptr;
        }

        if (window->texture) {
            /* A copy can still read it */
            devices.used.emplace_back(devices.submission, window->texture);
        }

        m_Surface             = std::move(surface);
        window->texture       = std::move(texture);
        window->textureWidth  = width;
        window->textureHeight = height;
        this->damageAll();
    }

    if (!dirty) {
        /* The caller can draw anything */
        this->damageAll();
    }

    const SkRegion changed = m_Damage.get(width, height);

    if (dirty) {
        *dirty = changed;
        m_Damage.clear();
    }

    window->changed(changed);
    m_Presented = m_Submitted = false;

    return m_Surface;
}

bool D3D12Context::presentPending() const
{
    return m_Pending;
}

/* What the next image of the swap chain doesn't have */
bool D3D12Context::copyToImage()
{
    Devices &devices  = Get();
    Window *window    = m_Window.get();
    const int slot    = window->copy;
    const SkIRect all = SkIRect::MakeWH(window->textureWidth, window->textureHeight);
    ComPtr<ID3D12Resource> image;
    const UINT index = window->chain->GetCurrentBackBufferIndex();
    HRESULT result   = window->chain->GetBuffer(index, IID_PPV_ARGS(&image));

    if (FAILED(result)) {
        LogError("No image of the window", result);
        return false;
    }

    /* (one frame waits at most, SetMaximumFrameLatency() : its commands were executed long ago) */
    devices.waitUntilDone(window->copies[slot]);

    ComPtr<ID3D12CommandAllocator> &allocator = window->allocators[slot];

    result = allocator ? allocator->Reset()
                       : devices.device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&allocator));

    if (SUCCEEDED(result)) {
        result = window->commands
                     ? window->commands->Reset(allocator.Get(), nullptr)
                     : devices.device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, allocator.Get(), nullptr,
                                                         IID_PPV_ARGS(&window->commands));
    }

    if (FAILED(result)) {
        LogError("Can't copy to the window", result);
        return false;
    }

    SkRegion &missing = window->missing[index % kBuffers];

    missing.op(all, SkRegion::kIntersect_Op);

    D3D12_RESOURCE_BARRIER barrier   = {};
    D3D12_TEXTURE_COPY_LOCATION from = {}, to = {};

    barrier.Type                   = D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
    barrier.Transition.pResource   = image.Get();
    barrier.Transition.Subresource = D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES;
    barrier.Transition.StateBefore = D3D12_RESOURCE_STATE_PRESENT;
    barrier.Transition.StateAfter  = D3D12_RESOURCE_STATE_COPY_DEST;
    from.pResource                 = window->texture.Get();
    from.Type                      = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    to.pResource                   = image.Get();
    to.Type                        = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;

    /* The texture needs none : one that several users have goes from what each does to the next by itself */
    window->commands->ResourceBarrier(1, &barrier);

    for (const RECT &piece : Pieces(missing)) {
        const D3D12_BOX box = { static_cast<UINT>(piece.left),  static_cast<UINT>(piece.top),    0,
                                static_cast<UINT>(piece.right), static_cast<UINT>(piece.bottom), 1 };

        window->commands->CopyTextureRegion(&to, box.left, box.top, 0, &from, &box);
    }

    std::swap(barrier.Transition.StateBefore, barrier.Transition.StateAfter);
    window->commands->ResourceBarrier(1, &barrier);

    if (FAILED(result = window->commands->Close())) {
        LogError("Can't copy to the window", result);
        return false;
    }

    ID3D12CommandList *lists[] = { window->commands.Get() };

    devices.queue->ExecuteCommandLists(1, lists);
    devices.submitted();
    window->copies[slot] = devices.submission;
    window->copy         = (slot + 1) % kBuffers;
    missing.setEmpty();

    return true;
}

bool D3D12Context::loseDevice()
{
    ComPtr<ID3D12Device5> device;

    if (!Get().device || FAILED(Get().device.As(&device))) {
        return false;
    }

    device->RemoveDevice();

    return true;
}

void D3D12Context::present(SkiaGPU *gr)
{
    Window *window = m_Window.get();

    if (!m_Surface || m_Presented || !gr || IsLost()) {
        return;
    }

    /* (once, however long the window takes) */
    if (!m_Submitted) {
        m_Submitted = true;
        gr->submit();
    }

    if ((!window->chain || window->transparent != m_Transparent)
        && !this->createSwapChain(window->textureWidth, window->textureHeight)) {
        m_Presented = true;
        return;
    }

    /* Never waited for : an image that doesn't go now goes at the next tick (presentPending()) */
    if (!window->isReady && WaitForSingleObject(window->ready, 0) != WAIT_OBJECT_0) {
        m_Pending = true;
        return;
    }

    window->isReady = true;
    m_Pending       = false;
    m_Presented     = true;

    if ((window->width != window->textureWidth || window->height != window->textureHeight)
        && !this->resizeSwapChain(window->textureWidth, window->textureHeight)) {
        return;
    }

    if (!this->copyToImage()) {
        return;
    }

    window->unseen.op(SkIRect::MakeWH(window->width, window->height), SkRegion::kIntersect_Op);

    std::vector<RECT> pieces           = Pieces(window->unseen);
    DXGI_PRESENT_PARAMETERS parameters = {};

    /* None : all of it */
    parameters.DirtyRectsCount = static_cast<UINT>(pieces.size());
    parameters.pDirtyRects     = pieces.empty() ? nullptr : pieces.data();

    HRESULT result = window->chain->Present1(1, 0, &parameters);

    window->unseen.setEmpty();
    window->isReady = false;

    if (FAILED(result)) {
        LogError("Can't show an image", result);
        return;
    }

    Interface::FrameTrace::Count(Interface::FrameTrace::Presents);
}

bool D3D12Context::readPixels(SkiaGPU *gr, uint8_t *pixels, int width, int height)
{
    if (!m_Surface || !gr || width <= 0 || height <= 0 || IsLost()) {
        return false;
    }

    return ReadGPUPixels(gr, m_Surface.get(),
                         SkImageInfo::Make(width, height, kRGBA_8888_SkColorType, kPremul_SkAlphaType), pixels,
                         static_cast<size_t>(width) * 4, 0, 0);
}
// }}}

// {{{ Textures
/* |texture|, made to be shared, as one of Dawn (to release), null when it can't be */
static WGPUTexture Import(SkiaGPU *gpu, ID3D11Texture2D *texture, WGPUTextureUsage usage)
{
    WGPUSharedTextureMemoryDXGISharedHandleDescriptor memory = WGPU_SHARED_TEXTURE_MEMORY_DXGI_SHARED_HANDLE_DESCRIPTOR_INIT;

    if (!(memory.handle = D3D12Context::Share(texture))) {
        return nullptr;
    }

    WGPUTexture imported = gpu->dawn()->importTexture(&memory.chain, usage);

    /* Dawn opened the texture : it doesn't keep the handle */
    CloseHandle(memory.handle);

    return imported;
}

bool D3D12Context::WrapTexture(SkiaGPU *gpu, ID3D11Texture2D *texture, SkiaTexture *out)
{
    if (!gpu || !texture) {
        return false;
    }

    WGPUTexture imported = Import(gpu, texture, WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc);

    if (!imported) {
        return false;
    }

    *out = skgpu::graphite::BackendTextures::MakeDawn(imported);

    return out->isValid();
}

void D3D12Context::ReleaseTexture(const SkiaTexture &texture)
{
    if (texture.isValid()) {
        wgpuTextureRelease(skgpu::graphite::BackendTextures::GetDawnTexturePtr(texture));
    }
}

sk_sp<SkSurface> D3D12Context::MakeSharedSurface(SkiaGPU *gpu, int width, int height, void **out)
{
    ID3D11Device *device     = Device();
    ID3D11Texture2D *texture = nullptr;
    CD3D11_TEXTURE2D_DESC shape(DXGI_FORMAT_B8G8R8A8_UNORM, width, height, 1, 1,
                                D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE, D3D11_USAGE_DEFAULT, 0, 1, 0,
                                D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE);
    HRESULT result = device ? device->CreateTexture2D(&shape, nullptr, &texture) : E_FAIL;

    *out = nullptr;

    if (FAILED(result)) {
        LogError("Can't create a texture", result);
        return nullptr;
    }

    sk_sp<SkSurface> surface = MakeSurface(gpu, Import(gpu, texture, DawnDevice::kDrawnUsage), [](void *one) {
        static_cast<ID3D11Texture2D *>(one)->Release();
    }, texture);

    if (surface) {
        *out = texture;
    }

    return surface;
}

uint64_t D3D12Context::SignalWhenDrawn(SkiaGPU *gpu, SkSurface *)
{
    if (gpu) {
        gpu->submit();
    }

    return 0;
}
// }}}

} // namespace Graphics
} // namespace Nidium
