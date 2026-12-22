/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/VideoTextures_win.h"

#include <dxgi1_2.h>

#include <stdlib.h>
#include <string.h>

#include <algorithm>

#include <SDL3/SDL_video.h>

#include "Graphics/GLHeader.h"

#include "Core/Utils.h"
#include "Frontend/Context.h"
#include "Graphics/GLContext.h"
#include "Graphics/GLState.h"
#include "Interface/UIInterface.h"

#include "include/gpu/ganesh/GrBackendSurface.h"
#include "include/gpu/ganesh/GrDirectContext.h"
#include "include/gpu/ganesh/SkImageGanesh.h"
#include "include/gpu/ganesh/gl/GrGLBackendSurface.h"
#include "include/gpu/ganesh/gl/GrGLTypes.h"

extern "C" {
#include <libavutil/frame.h>
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_d3d11va.h>
}

namespace Nidium {
namespace Graphics {

/* How long a texture stays without being used */
static const uint64_t kIdleMs = 2000;

struct VideoTextures::Texture
{
    VideoConverter::Target m_Target;
    int m_Width = 0, m_Height = 0;
    GLuint m_Memory = 0, m_Name = 0;
    /* It's the one of an image */
    bool m_Shown = false;
    /* Signaled once OpenGL doesn't read it anymore, for one no image has */
    GLsync m_Read     = nullptr;
    uint64_t m_UsedAt = 0;
};

struct VideoTextures::GL
{
    PFNGLCREATEMEMORYOBJECTSEXTPROC CreateMemoryObjects                 = nullptr;
    PFNGLDELETEMEMORYOBJECTSEXTPROC DeleteMemoryObjects                 = nullptr;
    PFNGLMEMORYOBJECTPARAMETERIVEXTPROC MemoryObjectParameteriv         = nullptr;
    PFNGLTEXSTORAGEMEM2DEXTPROC TexStorageMem2D                         = nullptr;
    PFNGLIMPORTMEMORYWIN32HANDLEEXTPROC ImportMemoryWin32Handle         = nullptr;
    PFNGLGETUNSIGNEDBYTEVEXTPROC GetUnsignedBytev                       = nullptr;
    PFNGLGENSEMAPHORESEXTPROC GenSemaphores                             = nullptr;
    PFNGLDELETESEMAPHORESEXTPROC DeleteSemaphores                       = nullptr;
    PFNGLSEMAPHOREPARAMETERUI64VEXTPROC SemaphoreParameterui64v         = nullptr;
    PFNGLWAITSEMAPHOREEXTPROC WaitSemaphore                             = nullptr;
    PFNGLIMPORTSEMAPHOREWIN32HANDLEEXTPROC ImportSemaphoreWin32Handle   = nullptr;

    bool load();
};

bool VideoTextures::GL::load()
{
    if (!SDL_GL_ExtensionSupported("GL_EXT_memory_object_win32")
        || !SDL_GL_ExtensionSupported("GL_EXT_semaphore_win32")) {
        return false;
    }

    bool all = true;

#define NIDIUM_GL_LOAD(name)                                                        \
    name = reinterpret_cast<decltype(name)>(SDL_GL_GetProcAddress("gl" #name "EXT")); \
    all  = all && name;

    NIDIUM_GL_LOAD(CreateMemoryObjects);
    NIDIUM_GL_LOAD(DeleteMemoryObjects);
    NIDIUM_GL_LOAD(MemoryObjectParameteriv);
    NIDIUM_GL_LOAD(TexStorageMem2D);
    NIDIUM_GL_LOAD(ImportMemoryWin32Handle);
    NIDIUM_GL_LOAD(GetUnsignedBytev);
    NIDIUM_GL_LOAD(GenSemaphores);
    NIDIUM_GL_LOAD(DeleteSemaphores);
    NIDIUM_GL_LOAD(SemaphoreParameterui64v);
    NIDIUM_GL_LOAD(WaitSemaphore);
    NIDIUM_GL_LOAD(ImportSemaphoreWin32Handle);
#undef NIDIUM_GL_LOAD

    return all;
}

static void ClearGLErrors()
{
    /* Never without end : a context that is lost gives errors forever */
    for (int i = 0; i < 16 && glGetError() != GL_NO_ERROR; i++) {
    }
}

/* OpenGL and D3D11 have to be on the same GPU */
static bool SameAdapter(ID3D11Device *device, const unsigned char *luid)
{
    IDXGIDevice *dxgi     = nullptr;
    IDXGIAdapter *adapter = nullptr;
    DXGI_ADAPTER_DESC desc;

    bool same = SUCCEEDED(device->QueryInterface(__uuidof(IDXGIDevice), (void **)&dxgi))
                && SUCCEEDED(dxgi->GetAdapter(&adapter)) && SUCCEEDED(adapter->GetDesc(&desc))
                && memcmp(&desc.AdapterLuid, luid, GL_LUID_SIZE_EXT) == 0;

    ReleaseCOM(adapter);
    ReleaseCOM(dxgi);

    return same;
}

std::unique_ptr<VideoTextures> VideoTextures::Create(VideoConverter *converter)
{
    if (getenv("NIDIUM_NO_GL_MEMORY_OBJECT")) {
        return nullptr;
    }

    NIDIUM_GL_MAIN_IFACE->makeCurrent();

    std::unique_ptr<VideoTextures> textures(new VideoTextures(converter));
    unsigned char luid[GL_LUID_SIZE_EXT] = {};

    textures->m_GL.reset(new GL());

    if (!textures->m_GL->load()) {
        return nullptr;
    }

    ClearGLErrors();
    textures->m_GL->GetUnsignedBytev(GL_DEVICE_LUID_EXT, luid);

    if (glGetError() != GL_NO_ERROR || !SameAdapter(converter->getDevice(), luid)
        || !textures->openFence()) {
        return nullptr;
    }

    return textures;
}

VideoTextures::VideoTextures(VideoConverter *converter) : m_Converter(converter)
{
}

/* As long as the process : what's shown can be read until its end */
VideoTextures::~VideoTextures() = default;

/* What D3D11 signals and OpenGL waits for */
bool VideoTextures::openFence()
{
    ID3D11Device5 *device          = nullptr;
    ID3D11DeviceContext *immediate = nullptr;
    HANDLE handle                  = nullptr;

    m_Converter->getDevice()->GetImmediateContext(&immediate);

    bool ok = SUCCEEDED(m_Converter->getDevice()->QueryInterface(__uuidof(ID3D11Device5),
                                                                 (void **)&device))
              && SUCCEEDED(immediate->QueryInterface(__uuidof(ID3D11DeviceContext4),
                                                     (void **)&m_Context))
              && SUCCEEDED(device->CreateFence(0, D3D11_FENCE_FLAG_SHARED, __uuidof(ID3D11Fence),
                                               (void **)&m_Fence))
              && SUCCEEDED(m_Fence->CreateSharedHandle(nullptr, GENERIC_ALL, nullptr, &handle));

    if (ok) {
        m_GL->GenSemaphores(1, &m_Semaphore);
        m_GL->ImportSemaphoreWin32Handle(m_Semaphore, GL_HANDLE_TYPE_D3D12_FENCE_EXT, handle);
        /* Asked first : the driver of NVIDIA imports the handle later, from a thread of its own */
        ok = glGetError() == GL_NO_ERROR;
        CloseHandle(handle);
    }

    if (!ok) {
        if (m_Semaphore) {
            m_GL->DeleteSemaphores(1, &m_Semaphore);
            m_Semaphore = 0;
        }
        ReleaseCOM(m_Fence);
        ReleaseCOM(m_Context);
    }

    ReleaseCOM(immediate);
    ReleaseCOM(device);

    return ok;
}

VideoTextures::Texture *VideoTextures::make(int width, int height)
{
    Texture *texture   = new Texture();
    texture->m_Width   = width;
    texture->m_Height  = height;

    D3D11_TEXTURE2D_DESC desc = {};
    desc.Width                = width;
    desc.Height               = height;
    desc.MipLevels            = 1;
    desc.ArraySize            = 1;
    desc.Format               = DXGI_FORMAT_R8G8B8A8_UNORM;
    desc.SampleDesc.Count     = 1;
    desc.Usage                = D3D11_USAGE_DEFAULT;
    desc.BindFlags            = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
    desc.MiscFlags = D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE;

    IDXGIResource1 *resource = nullptr;
    HANDLE handle            = nullptr;

    bool ok = SUCCEEDED(m_Converter->getDevice()->CreateTexture2D(&desc, nullptr,
                                                                  &texture->m_Target.m_Texture))
              && SUCCEEDED(texture->m_Target.m_Texture->QueryInterface(__uuidof(IDXGIResource1),
                                                                       (void **)&resource))
              && SUCCEEDED(resource->CreateSharedHandle(
                  nullptr, DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE, nullptr,
                  &handle));

    ReleaseCOM(resource);

    if (ok) {
        GLint dedicated = GL_TRUE;

        ClearGLErrors();

        m_GL->CreateMemoryObjects(1, &texture->m_Memory);
        m_GL->MemoryObjectParameteriv(texture->m_Memory, GL_DEDICATED_MEMORY_OBJECT_EXT,
                                      &dedicated);
        /* The size isn't read for an image of D3D11, which knows its own */
        m_GL->ImportMemoryWin32Handle(texture->m_Memory, (GLuint64)width * height * 4 * 2,
                                      GL_HANDLE_TYPE_D3D11_IMAGE_EXT, handle);

        glGenTextures(1, &texture->m_Name);
        glBindTexture(GL_TEXTURE_2D, texture->m_Name);
        m_GL->TexStorageMem2D(GL_TEXTURE_2D, 1, GL_RGBA8, width, height, texture->m_Memory, 0);
        glBindTexture(GL_TEXTURE_2D, 0);

        /* Before the handle is closed, as for the fence */
        ok = glGetError() == GL_NO_ERROR;
        CloseHandle(handle);
    }

    if (!ok) {
        this->destroy(texture);
        return nullptr;
    }

    m_Textures.push_back(texture);

    return texture;
}

/* One that is in m_Textures is taken out of it by the caller */
void VideoTextures::destroy(Texture *texture)
{
    if (texture->m_Read) {
        glDeleteSync(texture->m_Read);
    }
    if (texture->m_Name) {
        glDeleteTextures(1, &texture->m_Name);
    }
    if (texture->m_Memory) {
        m_GL->DeleteMemoryObjects(1, &texture->m_Memory);
    }

    texture->m_Target.release();

    delete texture;
}

/* A texture nobody reads anymore : the one that waits for the longest time */
VideoTextures::Texture *VideoTextures::take(int width, int height)
{
    for (size_t i = 0; i < m_Textures.size(); i++) {
        Texture *texture = m_Textures[i];

        if (texture->m_Shown || texture->m_Width != width || texture->m_Height != height) {
            continue;
        }

        if (texture->m_Read) {
            GLenum status = glClientWaitSync(texture->m_Read, 0, 0);

            if (status == GL_TIMEOUT_EXPIRED) {
                continue;
            }

            glDeleteSync(texture->m_Read);
            texture->m_Read = nullptr;
        }

        std::rotate(m_Textures.begin() + i, m_Textures.begin() + i + 1, m_Textures.end());

        return texture;
    }

    return this->make(width, height);
}

/* Skia dropped the image, once it gave OpenGL everything that reads it */
void VideoTextures::Released(void *custom)
{
    Texture *texture = static_cast<Texture *>(custom);

    NIDIUM_GL_MAIN_IFACE->makeCurrent();

    texture->m_Read   = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
    texture->m_UsedAt = Core::Utils::GetTick(true);
    texture->m_Shown  = false;
}

void VideoTextures::sweep(uint64_t nowMs)
{
    bool current = false;

    for (size_t i = m_Textures.size(); i-- > 0;) {
        Texture *texture = m_Textures[i];

        if (!texture->m_Shown && nowMs - texture->m_UsedAt > kIdleMs) {
            if (!current) {
                NIDIUM_GL_MAIN_IFACE->makeCurrent();
                current = true;
            }

            m_Textures.erase(m_Textures.begin() + i);
            this->destroy(texture);
        }
    }
}

sk_sp<SkImage> VideoTextures::image(GrDirectContext *context, const AVFrame *frame)
{
    AVHWFramesContext *frames = (AVHWFramesContext *)frame->hw_frames_ctx->data;
    AVD3D11VADeviceContext *device = (AVD3D11VADeviceContext *)frames->device_ctx->hwctx;

    NIDIUM_GL_MAIN_IFACE->makeCurrent();

    Texture *texture = this->take(frame->width, frame->height);

    /* Skia tracks what is bound */
    context->resetContext(kTextureBinding_GrGLBackendState);

    if (!texture) {
        return nullptr;
    }

    texture->m_UsedAt = Core::Utils::GetTick(true);

    device->lock(device->lock_ctx);

    bool ok = m_Converter->convert(frame, &texture->m_Target)
              && SUCCEEDED(m_Context->Signal(m_Fence, ++m_FenceValue));

    /* The GPU gets it now : OpenGL would wait for what was never asked otherwise */
    m_Context->Flush();

    device->unlock(device->lock_ctx);

    if (!ok) {
        return nullptr;
    }

    GLuint64 value = m_FenceValue;
    GLenum layout  = GL_LAYOUT_SHADER_READ_ONLY_EXT;

    m_GL->SemaphoreParameterui64v(m_Semaphore, GL_D3D12_FENCE_VALUE_EXT, &value);
    m_GL->WaitSemaphore(m_Semaphore, 0, nullptr, 1, &texture->m_Name, &layout);

    GrGLTextureInfo info;
    info.fTarget = GL_TEXTURE_2D;
    info.fID     = texture->m_Name;
    info.fFormat = GL_RGBA8;

    GrBackendTexture backend = GrBackendTextures::MakeGL(frame->width, frame->height,
                                                         skgpu::Mipmapped::kNo, info);

    /* Released() is called when it fails too */
    texture->m_Shown = true;

    return SkImages::BorrowTextureFrom(context, backend, kTopLeft_GrSurfaceOrigin,
                                       kRGBA_8888_SkColorType, kOpaque_SkAlphaType, nullptr,
                                       VideoTextures::Released, texture);
}

} // namespace Graphics
} // namespace Nidium
