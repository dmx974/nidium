/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_videoframeimage_h__
#define graphics_videoframeimage_h__

#include <stdint.h>

#include "include/core/SkColorFilter.h"
#include "include/core/SkImage.h"
#include "include/core/SkRefCnt.h"

#include "Graphics/SkiaGPU.h"

struct AVFrame;

namespace Nidium {
namespace Graphics {

/*
    An image of a frame given by AV::Video (see Video::IsDrawableFormat()),
    to draw on a canvas of |context|. Must be called with the main GL context.

    - A frame of VideoToolbox isn't copied : the planes of its IOSurface are
      the textures, and its buffer is kept until the GPU has drawn the image.
    - The planes of a YUV frame in memory are uploaded as they are (1.5 bytes
      per pixel in 4:2:0), nothing refers to the frame once this returns.
    - A RGBA frame is copied.

    In the first two cases the GPU converts to RGB when the image is drawn,
    with the matrix and the range of the frame.
*/
sk_sp<SkImage> VideoFrameImage(SkiaGPU *context, const AVFrame *frame);

#ifdef _WIN32
/*
    Whether the frames of D3D11VA can be drawn without leaving the GPU (the
    OpenGL driver has WGL_NV_DX_interop2) : true until it is known they can't.
    The others are copied to memory by the decoding thread. Any thread.
*/
bool D3D11FramesDrawable();

/* The image of a frame of D3D11VA, nullptr if it can't be drawn by the GPU */
sk_sp<SkImage> D3D11FrameImage(SkiaGPU *context, const AVFrame *frame);

/* Releases the textures no video used for a while */
void D3D11SweepFrames(uint64_t nowMs);

/* The device is lost : everything goes, the next frame starts again (NIDIUM_D3D12) */
void D3D11DropFrames();
#endif

/*
    What the image of a frame is drawn with, when its values aren't the ones
    of a display : the filter that makes a HDR frame (PQ) one that isn't.
    Null for the others.
*/
sk_sp<SkColorFilter> VideoFrameColorFilter(const AVFrame *frame);

} // namespace Graphics
} // namespace Nidium

#endif
