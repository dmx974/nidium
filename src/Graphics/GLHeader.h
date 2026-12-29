/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef graphics_openglheader_h__
#define graphics_openglheader_h__

#if defined(NIDIUM_NO_OPENGL)
/*
    No OpenGL at all (as on iOS) : the types and the names of what ANGLE runs, from
    its headers of OpenGL ES. Its functions are called GL_Xxx() (angle_entry_points.h).
*/
#include <GLES3/gl3.h>
#include <GLES2/gl2ext.h>
#elif __APPLE__
#define GL_SILENCE_DEPRECATION
/* Only what exists in the core profile */
#include <OpenGL/gl3.h>
#include <OpenGL/gl3ext.h>

/*
    Names OpenGL 4.2 gave to what 4.0 and 3.1 had, which the headers of the
    system (4.1) don't have : the binding of WebGL 2 on OpenGL asks for them.
*/
#ifndef GL_TRANSFORM_FEEDBACK_ACTIVE
#define GL_TRANSFORM_FEEDBACK_ACTIVE 0x8E24
#endif
#ifndef GL_TRANSFORM_FEEDBACK_PAUSED
#define GL_TRANSFORM_FEEDBACK_PAUSED 0x8E23
#endif
#ifndef GL_COPY_READ_BUFFER_BINDING
#define GL_COPY_READ_BUFFER_BINDING 0x8F36
#endif
#ifndef GL_COPY_WRITE_BUFFER_BINDING
#define GL_COPY_WRITE_BUFFER_BINDING 0x8F37
#endif
#elif defined(_WIN32)
/*
    opengl32.dll only exports OpenGL 1.1. The functions that came after are
    pointers given by the driver, of the same name (GLFunctions_win.inc), set by
    LoadGLFunctions() once the first context exists. APIENTRY is defined first :
    SDL_opengl.h includes <windows.h> otherwise.
*/
#ifndef APIENTRY
#define APIENTRY __stdcall
#endif
#include <SDL3/SDL_opengl.h>

/* Declared by SDL_opengl.h (OpenGL 1.2 and 1.3), not exported by opengl32.dll */
#define glActiveTexture nidium_glActiveTexture
#define glBlendEquation nidium_glBlendEquation
#define glBlendColor nidium_glBlendColor
#define glSampleCoverage nidium_glSampleCoverage
#define glCompressedTexImage2D nidium_glCompressedTexImage2D
#define glCompressedTexSubImage2D nidium_glCompressedTexSubImage2D
#define glCompressedTexImage3D nidium_glCompressedTexImage3D
#define glCompressedTexSubImage3D nidium_glCompressedTexSubImage3D
#define glTexImage3D nidium_glTexImage3D
#define glTexSubImage3D nidium_glTexSubImage3D
#define glCopyTexSubImage3D nidium_glCopyTexSubImage3D
#define glDrawRangeElements nidium_glDrawRangeElements

#define NIDIUM_GL_FUNCTION(type, name) extern type name;
#include "Graphics/GLFunctions_win.inc"
#undef NIDIUM_GL_FUNCTION

namespace Nidium {
namespace Graphics {
/* Needs a current context. False if one of the functions is missing */
bool LoadGLFunctions();
} // namespace Graphics
} // namespace Nidium
#else
#include <GL/gl.h>
#include <GL/glext.h>
#endif

#endif
