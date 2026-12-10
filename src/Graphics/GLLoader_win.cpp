/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/GLHeader.h"

#include <SDL3/SDL_video.h>

#define NIDIUM_GL_FUNCTION(type, name) type name = nullptr;
#include "Graphics/GLFunctions_win.inc"
#undef NIDIUM_GL_FUNCTION

namespace Nidium {
namespace Graphics {

bool LoadGLFunctions()
{
    bool ok = true;

    /*
        wglGetProcAddress() gives the functions of the driver of the current
        context. With one GPU (one driver) they are the same for all of them.
    */
#define NIDIUM_GL_FUNCTION(type, name)                                        \
    if (!name                                                                 \
        && !(name = reinterpret_cast<type>(SDL_GL_GetProcAddress(#name)))) { \
        ndm_logf(NDM_LOG_ERROR, "OpenGL", "%s() isn't available", #name);    \
        ok = false;                                                           \
    }
#include "Graphics/GLFunctions_win.inc"
#undef NIDIUM_GL_FUNCTION

    return ok;
}

} // namespace Graphics
} // namespace Nidium
