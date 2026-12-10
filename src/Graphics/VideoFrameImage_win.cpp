/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    The frames decoded by D3D11VA, drawn without leaving the GPU.

    A frame is a slice of a texture array of the decoder (NV12, or P010 for
    10 bits), which OpenGL can't read : the video processor of D3D11 converts
    it to RGBA (with the matrix and the range of the frame) in a texture
    shared with OpenGL by WGL_NV_DX_interop2, and Skia draws that texture.
    The textures are locked for OpenGL from the time the image is made until
    Skia releases it, then reused for another frame.

    Everything runs on the main thread, with the main OpenGL context. The
    immediate context of the D3D11 device is shared with the decoding
    threads, under the lock of FFmpeg.
*/
#include <windows.h>
#include <d3d11_1.h>

#include <vector>

#include <SDL3/SDL_video.h>

#include "Graphics/GLHeader.h"

#include "Graphics/VideoFrameImage.h"

#include "include/core/SkColorSpace.h"
#include "include/core/SkImage.h"
#include "include/gpu/ganesh/GrBackendSurface.h"
#include "include/gpu/ganesh/GrDirectContext.h"
#include "include/gpu/ganesh/GrRecordingContext.h"
#include "include/gpu/ganesh/SkImageGanesh.h"
#include "include/gpu/ganesh/gl/GrGLBackendSurface.h"
#include "include/gpu/ganesh/gl/GrGLTypes.h"

extern "C" {
#include <libavutil/frame.h>
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_d3d11va.h>
#include <libavutil/pixfmt.h>
}

#include <atomic>

#include "Frontend/Context.h"
#include "Graphics/GLContext.h"
#include "Graphics/GLState.h"
#include "Interface/UIInterface.h"

// {{{ WGL_NV_DX_interop2
#define WGL_ACCESS_READ_ONLY_NV 0x0000

typedef HANDLE(WINAPI *PFNWGLDXOPENDEVICENVPROC)(void *dxDevice);
typedef BOOL(WINAPI *PFNWGLDXCLOSEDEVICENVPROC)(HANDLE hDevice);
typedef HANDLE(WINAPI *PFNWGLDXREGISTEROBJECTNVPROC)(
    HANDLE hDevice, void *dxObject, GLuint name, GLenum type, GLenum access);
typedef BOOL(WINAPI *PFNWGLDXUNREGISTEROBJECTNVPROC)(HANDLE hDevice,
                                                     HANDLE hObject);
typedef BOOL(WINAPI *PFNWGLDXLOCKOBJECTSNVPROC)(HANDLE hDevice,
                                                GLint count,
                                                HANDLE *hObjects);
typedef BOOL(WINAPI *PFNWGLDXUNLOCKOBJECTSNVPROC)(HANDLE hDevice,
                                                  GLint count,
                                                  HANDLE *hObjects);
// }}}

namespace Nidium {
namespace Graphics {

namespace {

/* Unknown (1) until the first frame : the others are copied to memory once it's 0 */
std::atomic<int> g_Drawable{ 1 };

struct Interop;

/* A RGBA texture of D3D11, which is also a texture of OpenGL */
struct Target
{
    Interop *m_Interop                     = nullptr;
    ID3D11Texture2D *m_Texture             = nullptr;
    ID3D11VideoProcessorOutputView *m_View = nullptr;
    GLuint m_GLTexture                     = 0;
    HANDLE m_Object                        = nullptr;
    int m_Width = 0, m_Height = 0;
    /* Locked for OpenGL, Skia has an image of it */
    bool m_Busy = false;
};

struct Interop
{
    PFNWGLDXOPENDEVICENVPROC OpenDevice           = nullptr;
    PFNWGLDXCLOSEDEVICENVPROC CloseDevice         = nullptr;
    PFNWGLDXREGISTEROBJECTNVPROC RegisterObject   = nullptr;
    PFNWGLDXUNREGISTEROBJECTNVPROC UnregisterObject = nullptr;
    PFNWGLDXLOCKOBJECTSNVPROC LockObjects         = nullptr;
    PFNWGLDXUNLOCKOBJECTSNVPROC UnlockObjects     = nullptr;

    /* The device of the decoders (see Video_D3D11Device()) */
    ID3D11Device *m_Device                       = nullptr;
    HANDLE m_GLDevice                            = nullptr;
    ID3D11VideoDevice *m_VideoDevice             = nullptr;
    ID3D11VideoContext *m_VideoContext           = nullptr;
    ID3D11VideoContext1 *m_VideoContext1         = nullptr;
    ID3D11VideoProcessorEnumerator *m_Enumerator = nullptr;
    ID3D11VideoProcessor *m_Processor            = nullptr;
    /* What m_Processor was made for : the size of the decoder's textures, and of the frames */
    UINT m_InWidth = 0, m_InHeight = 0, m_OutWidth = 0, m_OutHeight = 0;

    std::vector<Target *> m_Targets;
};

Interop *g_Interop = nullptr;

#define NIDIUM_D3D_RELEASE(x) \
    if (x) {                  \
        (x)->Release();       \
        (x) = nullptr;        \
    }

void MakeMainCurrent()
{
    NIDIUM_GL_MAIN_IFACE->makeCurrent();
}

/* What the OpenGL context and the device of the frames need, once */
Interop *GetInterop(ID3D11Device *device)
{
    if (g_Interop) {
        /* One device for all the videos : another one isn't expected */
        return g_Interop->m_Device == device ? g_Interop : nullptr;
    }

    MakeMainCurrent();

    Interop *interop = new Interop();

    /* wglGetProcAddress() (<wingdi.h> isn't included : NOGDI) */
#define NIDIUM_WGL_LOAD(name, field)                              \
    interop->field = reinterpret_cast<decltype(interop->field)>( \
        SDL_GL_GetProcAddress(name));

    NIDIUM_WGL_LOAD("wglDXOpenDeviceNV", OpenDevice);
    NIDIUM_WGL_LOAD("wglDXCloseDeviceNV", CloseDevice);
    NIDIUM_WGL_LOAD("wglDXRegisterObjectNV", RegisterObject);
    NIDIUM_WGL_LOAD("wglDXUnregisterObjectNV", UnregisterObject);
    NIDIUM_WGL_LOAD("wglDXLockObjectsNV", LockObjects);
    NIDIUM_WGL_LOAD("wglDXUnlockObjectsNV", UnlockObjects);
#undef NIDIUM_WGL_LOAD

    bool ok = interop->OpenDevice && interop->CloseDevice && interop->RegisterObject
              && interop->UnregisterObject && interop->LockObjects
              && interop->UnlockObjects;

    if (!ok) {
        ndm_log(NDM_LOG_INFO, "Video",
                "WGL_NV_DX_interop2 isn't available : the frames decoded by "
                "the GPU are copied to memory");
    }

    if (ok) {
        interop->m_Device = device;
        device->AddRef();

        ok = SUCCEEDED(device->QueryInterface(__uuidof(ID3D11VideoDevice),
                                              (void **)&interop->m_VideoDevice));
    }

    if (ok) {
        ID3D11DeviceContext *immediate = nullptr;

        device->GetImmediateContext(&immediate);
        ok = immediate
             && SUCCEEDED(immediate->QueryInterface(
                 __uuidof(ID3D11VideoContext), (void **)&interop->m_VideoContext));
        if (ok) {
            /* Optional : BT.2020 */
            immediate->QueryInterface(__uuidof(ID3D11VideoContext1),
                                      (void **)&interop->m_VideoContext1);
        }
        NIDIUM_D3D_RELEASE(immediate);
    }

    if (ok) {
        interop->m_GLDevice = interop->OpenDevice(device);
        ok                  = interop->m_GLDevice != nullptr;
        if (!ok) {
            ndm_logf(NDM_LOG_INFO, "Video",
                     "wglDXOpenDeviceNV() failed (%lu) : the frames decoded by "
                     "the GPU are copied to memory",
                     GetLastError());
        }
    }

    if (!ok) {
        NIDIUM_D3D_RELEASE(interop->m_VideoContext1);
        NIDIUM_D3D_RELEASE(interop->m_VideoContext);
        NIDIUM_D3D_RELEASE(interop->m_VideoDevice);
        NIDIUM_D3D_RELEASE(interop->m_Device);
        delete interop;
        g_Drawable = 0;

        return nullptr;
    }

    g_Interop = interop;

    return interop;
}

/* The video processor converting frames of |frameWidth| x |frameHeight| from textures of |desc| */
bool PrepareProcessor(Interop *interop,
                      const D3D11_TEXTURE2D_DESC &desc,
                      int frameWidth,
                      int frameHeight)
{
    if (interop->m_Processor && interop->m_InWidth == desc.Width
        && interop->m_InHeight == desc.Height
        && interop->m_OutWidth == (UINT)frameWidth
        && interop->m_OutHeight == (UINT)frameHeight) {
        return true;
    }

    NIDIUM_D3D_RELEASE(interop->m_Processor);
    NIDIUM_D3D_RELEASE(interop->m_Enumerator);

    D3D11_VIDEO_PROCESSOR_CONTENT_DESC content = {};
    content.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
    content.InputWidth       = desc.Width;
    content.InputHeight      = desc.Height;
    content.OutputWidth      = frameWidth;
    content.OutputHeight     = frameHeight;
    content.Usage            = D3D11_VIDEO_USAGE_PLAYBACK_NORMAL;

    if (FAILED(interop->m_VideoDevice->CreateVideoProcessorEnumerator(
            &content, &interop->m_Enumerator))) {
        return false;
    }

    UINT support = 0;
    if (FAILED(interop->m_Enumerator->CheckVideoProcessorFormat(desc.Format, &support))
        || !(support & D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_INPUT)
        || FAILED(interop->m_Enumerator->CheckVideoProcessorFormat(
            DXGI_FORMAT_R8G8B8A8_UNORM, &support))
        || !(support & D3D11_VIDEO_PROCESSOR_FORMAT_SUPPORT_OUTPUT)) {
        NIDIUM_D3D_RELEASE(interop->m_Enumerator);
        return false;
    }

    if (FAILED(interop->m_VideoDevice->CreateVideoProcessor(
            interop->m_Enumerator, 0, &interop->m_Processor))) {
        NIDIUM_D3D_RELEASE(interop->m_Enumerator);
        return false;
    }

    interop->m_InWidth   = desc.Width;
    interop->m_InHeight  = desc.Height;
    interop->m_OutWidth  = frameWidth;
    interop->m_OutHeight = frameHeight;

    /* The views of the targets were made for the previous enumerator */
    for (Target *target : interop->m_Targets) {
        NIDIUM_D3D_RELEASE(target->m_View);
    }

    return true;
}

void DestroyTarget(Target *target)
{
    Interop *interop = target->m_Interop;

    if (target->m_Object) {
        MakeMainCurrent();
        interop->UnregisterObject(interop->m_GLDevice, target->m_Object);
    }
    if (target->m_GLTexture) {
        NIDIUM_GL_CALL_MAIN(DeleteTextures(1, &target->m_GLTexture));
    }
    NIDIUM_D3D_RELEASE(target->m_View);
    NIDIUM_D3D_RELEASE(target->m_Texture);

    delete target;
}

/* A free texture of this size (the others are dropped : the size changed) */
Target *GetTarget(Interop *interop, GrDirectContext *direct, int width, int height)
{
    Target *found = nullptr;

    for (size_t i = 0; i < interop->m_Targets.size();) {
        Target *target = interop->m_Targets[i];

        if (target->m_Width != width || target->m_Height != height) {
            if (!target->m_Busy) {
                interop->m_Targets.erase(interop->m_Targets.begin() + i);
                DestroyTarget(target);
                continue;
            }
        } else if (!target->m_Busy && !found) {
            found = target;
        }
        i++;
    }

    /* Each image of a frame keeps its target until Skia drew it : a few are enough */
    if (!found && interop->m_Targets.size() < 6) {
        D3D11_TEXTURE2D_DESC desc = {};
        desc.Width                = width;
        desc.Height               = height;
        desc.MipLevels            = 1;
        desc.ArraySize            = 1;
        desc.Format               = DXGI_FORMAT_R8G8B8A8_UNORM;
        desc.SampleDesc.Count     = 1;
        desc.Usage                = D3D11_USAGE_DEFAULT;
        desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;

        Target *target    = new Target();
        target->m_Interop = interop;
        target->m_Width   = width;
        target->m_Height  = height;

        bool ok = SUCCEEDED(
            interop->m_Device->CreateTexture2D(&desc, nullptr, &target->m_Texture));

        if (ok) {
            NIDIUM_GL_CALL_MAIN(GenTextures(1, &target->m_GLTexture));
            target->m_Object = interop->RegisterObject(
                interop->m_GLDevice, target->m_Texture, target->m_GLTexture,
                GL_TEXTURE_2D, WGL_ACCESS_READ_ONLY_NV);
            ok = target->m_Object != nullptr;
            /* Skia tracks what is bound */
            direct->resetContext(kTextureBinding_GrGLBackendState);
        }

        if (!ok) {
            DestroyTarget(target);
            return nullptr;
        }

        interop->m_Targets.push_back(target);
        found = target;
    }

    if (found && !found->m_View) {
        D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC viewDesc = {};
        viewDesc.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2D;

        if (FAILED(interop->m_VideoDevice->CreateVideoProcessorOutputView(
                found->m_Texture, interop->m_Enumerator, &viewDesc, &found->m_View))) {
            return nullptr;
        }
    }

    return found;
}

/* Called by Skia once the GPU doesn't use the texture anymore */
void ReleaseTarget(void *arg)
{
    Target *target = static_cast<Target *>(arg);

    MakeMainCurrent();
    target->m_Interop->UnlockObjects(target->m_Interop->m_GLDevice, 1,
                                     &target->m_Object);
    target->m_Busy = false;
}

/* The color space of the frame, as the video processor takes it */
void SetColorSpaces(Interop *interop, const AVFrame *frame)
{
    bool full    = frame->color_range == AVCOL_RANGE_JPEG;
    bool bt709   = frame->colorspace == AVCOL_SPC_BT709
                 || (frame->colorspace == AVCOL_SPC_UNSPECIFIED && frame->height > 576);
    bool bt2020  = frame->colorspace == AVCOL_SPC_BT2020_NCL
                  || frame->colorspace == AVCOL_SPC_BT2020_CL;

    if (interop->m_VideoContext1) {
        DXGI_COLOR_SPACE_TYPE input;

        if (bt2020) {
            input = full ? DXGI_COLOR_SPACE_YCBCR_FULL_G22_LEFT_P2020
                         : DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P2020;
        } else if (bt709) {
            input = full ? DXGI_COLOR_SPACE_YCBCR_FULL_G22_LEFT_P709
                         : DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709;
        } else {
            input = full ? DXGI_COLOR_SPACE_YCBCR_FULL_G22_LEFT_P601
                         : DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P601;
        }

        interop->m_VideoContext1->VideoProcessorSetStreamColorSpace1(
            interop->m_Processor, 0, input);
        interop->m_VideoContext1->VideoProcessorSetOutputColorSpace1(
            interop->m_Processor, DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709);

        return;
    }

    D3D11_VIDEO_PROCESSOR_COLOR_SPACE input = {};
    input.YCbCr_Matrix  = bt709 || bt2020 ? 1 : 0;
    input.Nominal_Range = full ? D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_0_255
                               : D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_16_235;

    D3D11_VIDEO_PROCESSOR_COLOR_SPACE output = {};
    output.Nominal_Range = D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_0_255;

    interop->m_VideoContext->VideoProcessorSetStreamColorSpace(
        interop->m_Processor, 0, &input);
    interop->m_VideoContext->VideoProcessorSetOutputColorSpace(
        interop->m_Processor, &output);
}

} // namespace

bool D3D11FramesDrawable()
{
    return g_Drawable != 0;
}

sk_sp<SkImage> D3D11FrameImage(GrRecordingContext *context, const AVFrame *frame)
{
    GrDirectContext *direct = context ? context->asDirectContext() : nullptr;

    if (!direct || !frame->hw_frames_ctx || !frame->data[0] || !g_Drawable) {
        return nullptr;
    }

    AVHWFramesContext *frames = (AVHWFramesContext *)frame->hw_frames_ctx->data;
    AVD3D11VADeviceContext *hwctx
        = (AVD3D11VADeviceContext *)frames->device_ctx->hwctx;

    Interop *interop = GetInterop(hwctx->device);
    if (!interop) {
        return nullptr;
    }

    ID3D11Texture2D *texture = reinterpret_cast<ID3D11Texture2D *>(frame->data[0]);
    UINT slice               = (UINT)(intptr_t)frame->data[1];
    D3D11_TEXTURE2D_DESC desc;

    texture->GetDesc(&desc);

    Target *target = nullptr;
    bool ok;

    /* The immediate context is the one of the decoders too */
    hwctx->lock(hwctx->lock_ctx);

    ok = PrepareProcessor(interop, desc, frame->width, frame->height)
         && (target = GetTarget(interop, direct, frame->width, frame->height));

    ID3D11VideoProcessorInputView *input = nullptr;

    if (ok) {
        D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC inputDesc = {};
        inputDesc.ViewDimension        = D3D11_VPIV_DIMENSION_TEXTURE2D;
        inputDesc.Texture2D.ArraySlice = slice;

        ok = SUCCEEDED(interop->m_VideoDevice->CreateVideoProcessorInputView(
            texture, interop->m_Enumerator, &inputDesc, &input));
    }

    if (ok) {
        RECT rect = { 0, 0, frame->width, frame->height };

        interop->m_VideoContext->VideoProcessorSetStreamFrameFormat(
            interop->m_Processor, 0, D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE);
        interop->m_VideoContext->VideoProcessorSetStreamSourceRect(
            interop->m_Processor, 0, TRUE, &rect);
        interop->m_VideoContext->VideoProcessorSetStreamDestRect(
            interop->m_Processor, 0, TRUE, &rect);
        interop->m_VideoContext->VideoProcessorSetOutputTargetRect(
            interop->m_Processor, TRUE, &rect);
        /* No automatic processing (denoise, edges...) of the driver */
        interop->m_VideoContext->VideoProcessorSetStreamAutoProcessingMode(
            interop->m_Processor, 0, FALSE);
        SetColorSpaces(interop, frame);

        D3D11_VIDEO_PROCESSOR_STREAM stream = {};
        stream.Enable                       = TRUE;
        stream.pInputSurface                = input;

        ok = SUCCEEDED(interop->m_VideoContext->VideoProcessorBlt(
            interop->m_Processor, target->m_View, 0, 1, &stream));
    }

    NIDIUM_D3D_RELEASE(input);

    hwctx->unlock(hwctx->lock_ctx);

    if (ok) {
        /* Waits for the D3D11 commands that wrote it */
        MakeMainCurrent();
        ok = interop->LockObjects(interop->m_GLDevice, 1, &target->m_Object);
    }

    if (!ok) {
        return nullptr;
    }

    target->m_Busy = true;

    GrGLTextureInfo info;
    info.fTarget = GL_TEXTURE_2D;
    info.fID     = target->m_GLTexture;
    info.fFormat = GL_RGBA8;

    GrBackendTexture backend = GrBackendTextures::MakeGL(
        frame->width, frame->height, skgpu::Mipmapped::kNo, info);

    /* Calls ReleaseTarget() in every case */
    return SkImages::BorrowTextureFrom(context, backend, kTopLeft_GrSurfaceOrigin,
                                       kRGBA_8888_SkColorType, kOpaque_SkAlphaType,
                                       nullptr, ReleaseTarget, target);
}

} // namespace Graphics
} // namespace Nidium
