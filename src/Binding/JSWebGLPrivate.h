/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jswebglprivate_h__
#define binding_jswebglprivate_h__

/*
    What JSWebGL.cpp and JSWebGL2.cpp share : how they call GL, and the
    helpers of both. Not to be included elsewhere (GL_CALL is a common name).
*/

#include <string>

#include "Binding/JSWebGL.h"
#include "Graphics/ShaderNames.h"

#ifdef NIDIUM_WEBGL_ANGLE
#include <angle_entry_points.h>
#endif

namespace Nidium {
namespace Binding {

#ifdef NIDIUM_WEBGL_ANGLE
/*
    The context is a GLES one of ANGLE (see Graphics::ANGLEContext) : its
    functions are the GL_Xxx() ones, and it does by itself what WebGL has
    and OpenGL doesn't (formats, limits, names of the shaders).
*/
#define GL_CALL(IFACE, FN)         \
    do {                           \
        if ((IFACE)->useANGLE()) { \
            GL_##FN;               \
        }                          \
    } while (false);
#define GL_CALL_RET(IFACE, FN, RET) \
    do {                            \
        if ((IFACE)->useANGLE()) {  \
            (RET) = GL_##FN;        \
        }                           \
    } while (false);

/* The names of a shader are the ones the application gave */
#define SHADER_MAPPED_NAME(NAME) std::string(NAME)
#define SHADER_MAPPED_BLOCK_NAME(NAME) std::string(NAME)
#define SHADER_ORIGINAL_NAME(NAME) std::string(NAME)
#else
/* useGL() : the canvas may display something else (Canvas3DContext::composeImage()) */
#define GL_CALL(IFACE, FN) NIDIUM_GL_CALL((IFACE)->useGL(), FN);
#define GL_CALL_RET(IFACE, FN, RET) \
    NIDIUM_GL_CALL_RET((IFACE)->useGL(), FN, RET);

#define SHADER_MAPPED_NAME(NAME) Graphics::ShaderMappedName(NAME)
#define SHADER_MAPPED_BLOCK_NAME(NAME) Graphics::ShaderMappedBlockName(NAME)
#define SHADER_ORIGINAL_NAME(NAME) Graphics::ShaderOriginalName(NAME)
#endif

/* Enums of GLES 3 that came with OpenGL 4.2 and later : macOS stops at 4.1 */
#ifndef GL_TEXTURE_IMMUTABLE_FORMAT
#define GL_TEXTURE_IMMUTABLE_FORMAT 0x912F
#endif
#ifndef GL_ANY_SAMPLES_PASSED_CONSERVATIVE
#define GL_ANY_SAMPLES_PASSED_CONSERVATIVE 0x8D6A
#endif
#ifndef GL_MAX_ELEMENT_INDEX
#define GL_MAX_ELEMENT_INDEX 0x8D6B
#endif
#ifndef GL_TEXTURE_IMMUTABLE_LEVELS
#define GL_TEXTURE_IMMUTABLE_LEVELS 0x82DF
#endif

/* Enums of the WebGL extensions that OpenGL names otherwise, or doesn't have */
#define NGL_HALF_FLOAT_OES 0x8D61
#define NGL_SRGB_EXT 0x8C40
#define NGL_SRGB_ALPHA_EXT 0x8C42
#define NGL_UNSIGNED_INT_24_8_WEBGL 0x84FA
#define NGL_UNMASKED_VENDOR_WEBGL 0x9245
#define NGL_UNMASKED_RENDERER_WEBGL 0x9246
#define NGL_MAX_CLIENT_WAIT_TIMEOUT_WEBGL 0x9247
#define NGL_GPU_DISJOINT_EXT 0x8FBB
#define NGL_TIMESTAMP_EXT 0x8E28
#define NGL_TIME_ELAPSED_EXT 0x88BF
#define NGL_QUERY_COUNTER_BITS_EXT 0x8864
#define NGL_TEXTURE_MAX_ANISOTROPY_EXT 0x84FE
#define NGL_MAX_TEXTURE_MAX_ANISOTROPY_EXT 0x84FF
#define NGL_COMPLETION_STATUS_KHR 0x91B1
#define NGL_VERTEX_ARRAY_BINDING 0x85B5
#define NGL_BACK 0x0405

/*
    The bytes of an ArrayBuffer, a typed array or a DataView. |elementSize|
    is the size of an element of a typed array (1 otherwise) : the offsets
    WebGL 2 gives with a view are in elements. Valid until JS runs again.
*/
struct WebGLBufferSource
{
    uint8_t *data      = nullptr;
    size_t byteLength  = 0;
    size_t elementSize = 1;
};

bool GetWebGLBufferSource(v8::Local<v8::Value> val, WebGLBufferSource *out);

/* The same for what is only read : a small typed array is copied in |storage| */
bool ReadWebGLBufferSource(v8::Local<v8::Value> val,
                           JSUtils::ViewStorage *storage,
                           WebGLBufferSource *out);

/*
    Translates a shader of WebGL (GLSL ES 1.00, or 3.00 with |webgl2|) to the
    GLSL of the OpenGL context. Null on failure, with the errors in |log|.
    The result is to be freed with free().
*/
char *TranslateWebGLShader(const char *source,
                           GLenum type,
                           bool webgl2,
                           std::string &log);

} // namespace Binding
} // namespace Nidium

#endif
