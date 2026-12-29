/*
   Copyright 2026 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_nativedevice_h__
#define graphics_nativedevice_h__

/*
    In a build with NIDIUM_NO_OPENGL : what Skia draws with and shares with ANGLE, by one name. What it's asked for
    here has the same functions with the two (MakeSharedSurface(), SignalWhenDrawn()...).
*/
#ifdef _WIN32
#include "Graphics/D3D12Context.h"
#else
#include "Graphics/MetalContext.h"
#endif

namespace Nidium {
namespace Graphics {

#ifdef _WIN32
typedef D3D12Context NativeDevice;
#else
typedef MetalContext NativeDevice;
#endif

} // namespace Graphics
} // namespace Nidium

#endif
