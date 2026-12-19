/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_imagegenerator_win_h__
#define graphics_imagegenerator_win_h__

#include <memory>

#include "include/core/SkData.h"
#include "include/core/SkImageGenerator.h"
#include "include/core/SkRefCnt.h"

namespace Nidium {
namespace Graphics {

/*
    An encoded image (PNG, JPEG, GIF, BMP, TIFF, WebP... : what the Windows
    Imaging Component has a decoder for), decoded when its pixels are asked.
    Null for what no decoder reads. COM must be initialized on the thread.
*/
std::unique_ptr<SkImageGenerator> MakeWICImageGenerator(sk_sp<const SkData> data);

} // namespace Graphics
} // namespace Nidium

#endif
