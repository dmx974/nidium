/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_videotextures_win_h__
#define graphics_videotextures_win_h__

#include "Graphics/VideoConverter_win.h"

#include "include/core/SkImage.h"
#include "include/core/SkRefCnt.h"

class GrDirectContext;

namespace Nidium {
namespace Graphics {

/*
    The textures the frames of the videos are converted in, which are ones of
    OpenGL too (GL_EXT_memory_object_win32) : nothing is copied, and nobody
    waits. D3D11 signals a fence once a frame is converted, and it's the GPU
    that waits for it before it draws the texture (GL_EXT_semaphore_win32).

    A texture is the one of its image until Skia drops it, then another
    frame's, of any video of this size, once OpenGL did what it was asked
    meanwhile. Main thread, with the main OpenGL context.
*/
class VideoTextures
{
public:
    /* Null when OpenGL can't have the textures of the device */
    static std::unique_ptr<VideoTextures> Create(VideoConverter *converter);
    ~VideoTextures();

    /* Null when the frame can't be converted. Takes the lock of the device */
    sk_sp<SkImage> image(GrDirectContext *context, const AVFrame *frame);

    /* Releases the ones nothing used for a while */
    void sweep(uint64_t nowMs);

private:
    struct Texture;
    struct GL;

    explicit VideoTextures(VideoConverter *converter);

    bool openFence();
    Texture *take(int width, int height);
    Texture *make(int width, int height);
    void destroy(Texture *texture);
    static void Released(void *texture);

    VideoConverter *m_Converter;
    std::unique_ptr<GL> m_GL;

    ID3D11DeviceContext4 *m_Context = nullptr;
    ID3D11Fence *m_Fence            = nullptr;
    uint64_t m_FenceValue           = 0;
    unsigned int m_Semaphore        = 0;

    std::vector<Texture *> m_Textures;
};

} // namespace Graphics
} // namespace Nidium

#endif
