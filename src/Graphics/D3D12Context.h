/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_d3d12context_h__
#define graphics_d3d12context_h__

#include <stdint.h>

#include <memory>

#include "Graphics/Damage.h"
#include "Graphics/WindowRenderer.h"

struct _LUID;
struct ID3D11Device;
struct ID3D11Texture2D;

namespace Nidium {
namespace Graphics {

/*
    The WindowRenderer of a build with NIDIUM_D3D12 (Windows) : Graphite draws with Direct3D 12, through a device
    of Dawn, and this is the swap chain of the window.

    Skia draws in one texture, which always has the whole window : only what changed is drawn in it. What changed
    is then copied to the next image of the swap chain, which the compositor of Windows shows as it is (flip
    model). Dawn never sees the images of the swap chain : they can be resized while it has commands that wait, and
    what the window shows can be read back. The swap chain is the content of a visual of DirectComposition, for the
    windows that let see what is behind them (setTransparent()) : the one of a window has no alpha.

    What isn't Skia has other devices : ANGLE (WebGL, the shaders of the 2D canvases) one of Direct3D 11, that is
    here (Device()), WebGPU one of Dawn, the decoder of the videos one of Direct3D 11. All are on the same GPU. They
    share textures with Skia through handles, and fences order the queues : the GPU waits, never the processor.
      - what Skia sent so far : a fence that each submission advances (Fence(), LastSubmission()). Device() waits
        for it by itself, the others when they take back a texture Skia read ;
      - what the others drew : Skia's next submission waits for it (Drawn() for Device(), WaitFor() for the others).

    Everything is for the main thread.
*/
class D3D12Context : public WindowRenderer
{
public:
    /* |window| : a HWND */
    static D3D12Context *Create(void *window, bool transparent);
    ~D3D12Context() override;

    /* See WindowRenderer */
    sk_sp<SkiaGPU> createGrContext(const GrContextOptions &options) override;
    sk_sp<SkSurface> nextSurface(SkiaGPU *gr, SkRegion *dirty = nullptr) override;
    void addDamage(const SkRegion &damage) override;
    void damageAll() override;
    void present(SkiaGPU *gr) override;
    bool presentPending() const override;
    bool readPixels(SkiaGPU *gr, uint8_t *pixels, int width, int height) override;
    /*
        Direct3D 12 has one device per GPU in a process : the ones of WebGPU on this GPU are lost with the one of
        Skia. The devices of Direct3D 11 (Device(), the decoder's) stay, nothing can remove one : a real loss
        takes them too.
    */
    bool loseDevice() override;
    bool isLost() const override
    {
        return IsLost();
    }
    void dropDevice() override;

    /* The alpha of what is drawn is the one of the window. From the next image on */
    void setTransparent(bool transparent);

    // {{{ A device that is lost
    /*
        Direct3D tells it by a fence, that a device that goes signals : at once, also while nothing is drawn, and
        nothing has to be asked. Whoever finds it otherwise (an error of Direct3D, Dawn) says so too, the first one
        only writes it on the log. These two are for any thread.

        The process has one device of Direct3D 12 per GPU, whoever asks for it : another one can't be made as long as
        anything refers to the one that was lost (a texture, a fence, the instance of Dawn). createGrContext() then
        gives null, and is asked again (UIInterface::recoverDevice()). So nothing of the old one is ever used with
        the new one.
    */
    static bool IsLost();
    static void Lost();
    /* Asks the device itself : for who had an error that can be about something else */
    static bool CheckLost();
    // }}}

    // {{{ The device of what isn't Skia
    /* A device of Direct3D 11 on the GPU of Skia, made the first time. Null when there is none */
    static ID3D11Device *Device();
    /* What Device() was asked to draw until now is drawn before what Skia sends next */
    static void Drawn();
    /* A number for what Device() was asked to draw until now, which is sent to the GPU ; true once it's drawn */
    static uint64_t DrawnValue();
    static bool IsDrawn(uint64_t value);

    /* The GPU Skia draws with. False before the window */
    static bool AdapterID(_LUID *id);

    /* What another device opens to have |texture|, made to be shared : a HANDLE, for CloseHandle() */
    static void *Share(ID3D11Texture2D *texture);

    /* Called at each submission of Skia (GraphiteContext::submit()) */
    static void Submitted();
    /* The fence of what Skia sends, a HANDLE that stays the property of this class, null without it */
    static void *Fence();
    /* What the fence reaches once the GPU did everything Skia sent until now */
    static uint64_t LastSubmission();
    static bool IsDone(uint64_t submission);
    /* The processor waits for it : false when the device was lost, before or meanwhile */
    static bool WaitUntilDone();

    /*
        What Skia sends from now on is executed once |fence|, a HANDLE of the one of another device, has reached
        |value|
    */
    static bool WaitFor(void *fence, uint64_t value);
    // }}}

    // {{{ Textures
    /*
        |texture|, made to be shared, as one of Skia : the same memory, nothing is copied. To give to
        ReleaseTexture() once an image was made of it.
    */
    static bool WrapTexture(SkiaGPU *gpu, ID3D11Texture2D *texture, SkiaTexture *out);
    static void ReleaseTexture(const SkiaTexture &texture);

    /*
        A surface of Skia whose texture is known, for who isn't Skia (ANGLE). |texture|, an ID3D11Texture2D of
        Device(), lives as long as the surface.
    */
    static sk_sp<SkSurface> MakeSharedSurface(SkiaGPU *gpu, int width, int height, void **texture);

    /*
        What Skia drew is sent : what Device() is asked after sees it. Never something to wait for (0, and no event),
        as it is with Metal
    */
    static uint64_t SignalWhenDrawn(SkiaGPU *gpu, SkSurface *surface);
    static void *Event()
    {
        return nullptr;
    }
    // }}}

private:
    struct Window;

    D3D12Context();

    bool createSwapChain(int width, int height);
    bool resizeSwapChain(int width, int height);
    bool copyToImage();

    /* What is of Direct3D and DXGI */
    std::unique_ptr<Window> m_Window;
    sk_sp<SkSurface> m_Surface;
    /* Since the last surface was given */
    Damage m_Damage;
    bool m_Presented = true, m_Submitted = true;
    /* The last surface couldn't be shown yet */
    bool m_Pending     = false;
    bool m_Transparent = false;
};

} // namespace Graphics
} // namespace Nidium

#endif
