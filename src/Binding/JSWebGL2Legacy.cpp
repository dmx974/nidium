/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

/*
    WebGL 2 (WebGL2RenderingContext), the extensions of WebGL, and the
    methods of WebGL 1 that JSWebGL.cpp didn't have.

    A WebGL2RenderingContext is a JSWebGLRenderingContext of version 2 : the
    same native class, with a prototype that has the methods of both lists
    (see JSWebGLRenderingContext::RegisterObject()).

    With the OpenGL of the system, the shaders are translated by ANGLE
    (GLSL ES 1.00 or 3.00 to the GLSL of the context, OpenGL 3.3 core or
    later), and what GLES has but OpenGL doesn't is done here : formats of
    textures (luminance, alpha, the unsized ones of WebGL 1), texStorage*()
    (OpenGL 4.2), the default framebuffer (a multisampled FBO) and the
    default vertex array.
*/
#include "Binding/JSWebGLPrivate.h"
#include "Binding/NidiumJS.h"
#include "SystemInterface.h"

#include <nl_timers_next.h>

#include <math.h>
#include <cmath>
#include <string.h>

#include <algorithm>
#include <mutex>
#include <vector>
#if defined(_WIN32) && !defined(NIDIUM_WEBGL_ANGLE)
#include <SDL3/SDL_video.h>
#include <string>
#endif

#include "Frontend/Context.h"
#include "Graphics/Image.h"
#include "Graphics/SkiaContext.h"
#include "Binding/JSCanvas.h"
#include "Binding/JSCanvas2DContext.h"
#include "Binding/JSCodeCache.h"
#include "Binding/JSImage.h"
#ifdef NIDIUM_AUDIO_ENABLED
#include "Binding/JSVideo.h"
#endif

using Nidium::Graphics::CanvasHandler;
using Nidium::Graphics::Canvas3DContext;

namespace Nidium {
namespace Binding {

// {{{ Helpers
/* The size of an element of a typed array */
static size_t TypedArrayElementSize(v8::Local<v8::Value> val)
{
    if (val->IsInt16Array() || val->IsUint16Array() || val->IsFloat16Array()) {
        return 2;
    }
    if (val->IsInt32Array() || val->IsUint32Array() || val->IsFloat32Array()) {
        return 4;
    }
    if (val->IsFloat64Array() || val->IsBigInt64Array() || val->IsBigUint64Array()) {
        return 8;
    }

    return 1;
}

bool GetWebGLBufferSource(v8::Local<v8::Value> val, WebGLBufferSource *out)
{
    uint8_t *data;
    size_t length;

    if (val.IsEmpty() || !JSUtils::GetBufferData(val, &data, &length)) {
        return false;
    }

    out->data        = data;
    out->byteLength  = length;
    out->elementSize = val->IsTypedArray() ? TypedArrayElementSize(val) : 1;

    return true;
}

bool ReadWebGLBufferSource(v8::Local<v8::Value> val,
                           JSUtils::ViewStorage *storage,
                           WebGLBufferSource *out)
{
    uint8_t *data;
    size_t length;

    if (val.IsEmpty() || !JSUtils::ReadBufferData(val, storage, &data, &length)) {
        return false;
    }

    out->data        = data;
    out->byteLength  = length;
    out->elementSize = val->IsTypedArray() ? TypedArrayElementSize(val) : 1;

    return true;
}

[[maybe_unused]] static v8::Local<v8::Object> NewUint32Array(v8::Isolate *cx, const GLuint *values, size_t count)
{
    v8::Local<v8::Object> obj = v8::Uint32Array::New(v8::ArrayBuffer::New(cx, (count) * 4), 0, count);
    if (obj.IsEmpty()) {
        return {};
    }

    memcpy(static_cast<uint32_t *>(JSUtils::ViewData(obj)), values, count * sizeof(GLuint));

    return obj;
}

[[maybe_unused]] static v8::Local<v8::Object> NewInt32Array(v8::Isolate *cx, const GLint *values, size_t count)
{
    v8::Local<v8::Object> obj = v8::Int32Array::New(v8::ArrayBuffer::New(cx, (count) * 4), 0, count);
    if (obj.IsEmpty()) {
        return {};
    }

    memcpy(static_cast<int32_t *>(JSUtils::ViewData(obj)), values, count * sizeof(GLint));

    return obj;
}

[[maybe_unused]] static v8::Local<v8::Object> NewFloat32Array(v8::Isolate *cx, const GLfloat *values, size_t count)
{
    v8::Local<v8::Object> obj = v8::Float32Array::New(v8::ArrayBuffer::New(cx, (count) * 4), 0, count);
    if (obj.IsEmpty()) {
        return {};
    }

    memcpy(static_cast<float *>(JSUtils::ViewData(obj)), values, count * sizeof(GLfloat));

    return obj;
}

/* The strings of a JS array, as the names given to OpenGL */
[[maybe_unused]] static bool GetMappedNames(v8::Isolate *cx, v8::Local<v8::Value> val, std::vector<std::string> &out)
{
    bool isArray = false;

    if (!val->IsObject()) {
        JSUtils::ReportError(cx, "Invalid argument (expected an array of names)");
        return false;
    }

    v8::Local<v8::Object> array = val.As<v8::Object>();
    if (!JSUtils::IsArrayObject(cx, array, &isArray)) {
        return false;
    }
    if (!isArray) {
        JSUtils::ReportError(cx, "Invalid argument (expected an array of names)");
        return false;
    }

    uint32_t length;
    if (!JSUtils::GetArrayLength(cx, array, &length)) {
        return false;
    }

    v8::Local<v8::Value> item;
    for (uint32_t i = 0; i < length; i++) {
        if (!JSUtils::GetElement(cx, array, i, &item)) {
            return false;
        }

        v8::Local<v8::String> str = JSUtils::ToString(cx, item);
        if (str.IsEmpty()) {
            return false;
        }

        JSAutoByteString cstr(cx, str);
        if (!cstr.ptr()) {
            return false;
        }

        out.push_back(SHADER_MAPPED_NAME(cstr.ptr()));
    }

    return true;
}

/* The integers of a JS array or of a typed array */
[[maybe_unused]] static bool GetUintList(v8::Isolate *cx, v8::Local<v8::Value> val, std::vector<GLuint> &out)
{
    if (!val->IsObject()) {
        JSUtils::ReportError(cx, "Invalid argument (expected an array)");
        return false;
    }

    v8::Local<v8::Object> array = val.As<v8::Object>();
    uint32_t length;

    if (array->IsArray()) {
        length = array.As<v8::Array>()->Length();
    } else {
        /* A typed array */
        v8::Local<v8::Value> lengthVal;
        if (!JSUtils::GetProperty(cx, array, "length", &lengthVal)
            || !JSUtils::ToUint32(cx, lengthVal, &length)) {
            return false;
        }
    }

    v8::Local<v8::Value> item;
    for (uint32_t i = 0; i < length; i++) {
        uint32_t v;

        if (!JSUtils::GetElement(cx, array, i, &item) || !JSUtils::ToUint32(cx, item, &v)) {
            return false;
        }

        out.push_back(v);
    }

    return true;
}

#ifndef NIDIUM_WEBGL_ANGLE
/* An extension of the OpenGL of the context */
static bool HasGLExtension(JSWebGLRenderingContext *ctx, const char *name)
{
    GLint count = 0;

    GL_CALL(ctx, GetIntegerv(GL_NUM_EXTENSIONS, &count));

    for (GLint i = 0; i < count; i++) {
        const GLubyte *ext = nullptr;

        GL_CALL_RET(ctx, GetStringi(GL_EXTENSIONS, i), ext);
        if (ext && strcmp(reinterpret_cast<const char *>(ext), name) == 0) {
            return true;
        }
    }

    return false;
}
#endif
// }}}

// {{{ Shader translator
#ifndef NIDIUM_WEBGL_ANGLE
char *TranslateWebGLShader(const char *source,
                           GLenum type,
                           bool webgl2,
                           std::string &log)
{
    /* One compiler per version and per type, built once : it can be reused */
    static ShHandle compilers[2][2] = { { nullptr, nullptr }, { nullptr, nullptr } };
    static ShBuiltInResources resources[2];
    static bool initialized = false;

    Frontend::Context *frontendContext
        = Frontend::Context::GetObject<Frontend::Context>(NidiumJS::GetObject());

    if (!initialized) {
        for (int v = 0; v < 2; v++) {
            resources[v] = *frontendContext->getShaderResources();

            ShBuiltInResources &res = resources[v];

            /* The extensions of WebGL that are translated */
            res.OES_standard_derivatives = 1;
            res.EXT_shader_texture_lod   = 1;
            res.EXT_frag_depth           = 1;
            res.EXT_draw_buffers         = 1;
            res.MaxDrawBuffers           = 8;

            /* The minimums of GLES 3.0, that every OpenGL 3.3 has */
            res.MaxVertexOutputVectors   = 16;
            res.MaxFragmentInputVectors  = 15;
            res.MinProgramTexelOffset    = -8;
            res.MaxProgramTexelOffset    = 7;
            res.MaxVertexUniformBlocks   = 12;
            res.MaxFragmentUniformBlocks = 12;
            res.MaxUniformBufferBindings = 24;
        }
        initialized = true;
    }

    int v = webgl2 ? 1 : 0;
    int t = type == NGL_VERTEX_SHADER ? 0 : 1;

    if (!compilers[v][t]) {
        /* GLSL 3.30 if the context has it : what WebGL 2 needs */
        ShShaderOutput output = frontendContext->getShaderOutputVersion();
        if (output != SH_GLSL_150_CORE_OUTPUT) {
            output = SH_GLSL_330_CORE_OUTPUT;
        }

        compilers[v][t] = sh::ConstructCompiler(
            static_cast<sh::GLenum>(type), webgl2 ? SH_WEBGL2_SPEC : SH_WEBGL_SPEC,
            output, &resources[v]);

        if (!compilers[v][t]) {
            log = "The shader compiler isn't available";
            return nullptr;
        }
    }

    ShCompileOptions options = {};

    options.objectCode          = true;
    options.limitCallStackDepth = true;
    options.initGLPosition      = true;

    /*
        What a source gives doesn't change from one run to the next for the
        same translator, version, type, output and resources (the limits of
        the GPU) : it's kept with the code of V8 (half a millisecond per
        shader). Only what translated : an error is translated again.
    */
    static const char kShaderKind = 'h';
    JSCodeCache *cache            = JSCodeCache::Get(NidiumJS::GetObject()->getJSContext());
    std::string key;
    std::string translated;

    if (cache) {
        key = std::to_string(ANGLE_SH_VERSION) + "\n" + std::to_string(v) + "\n"
              + std::to_string(t) + "\n" + std::to_string(sh::GetShaderOutputType(compilers[v][t]))
              + "\n" + std::string(reinterpret_cast<const char *>(&options), sizeof(options))
              + "\n" + sh::GetBuiltInResourcesString(compilers[v][t]) + "\n" + source;
    }

    if (cache && cache->get(key, kShaderKind, &translated)) {
        /* What get() gives is what put() was given : the code alone */
    } else {
        if (!sh::Compile(compilers[v][t], &source, 1, options)) {
            log = sh::GetInfoLog(compilers[v][t]);
            return nullptr;
        }

        translated = sh::GetObjectCode(compilers[v][t]);

        if (cache) {
            cache->put(key, kShaderKind, translated);
        }
    }

    /* NIDIUM_WEBGL_SHADERS=1 : what OpenGL is given */
    static bool dump = getenv("NIDIUM_WEBGL_SHADERS") != nullptr;
    if (dump) {
        fprintf(stderr, "[webgl] %s shader :\n%s\n", t == 0 ? "vertex" : "fragment", translated.c_str());
    }

    return strdup(translated.c_str());
}
#endif
// }}}

// {{{ Textures
#ifndef NIDIUM_WEBGL_ANGLE
/* What a sized internal format is given with, for texStorage*() */
static void StorageFormat(GLenum internalFormat, GLenum *format, GLenum *type)
{
    static const struct
    {
        GLenum internalFormat, format, type;
    } formats[] = {
        { GL_R8, GL_RED, GL_UNSIGNED_BYTE },
        { GL_R8_SNORM, GL_RED, GL_BYTE },
        { GL_R16F, GL_RED, GL_HALF_FLOAT },
        { GL_R32F, GL_RED, GL_FLOAT },
        { GL_R8UI, GL_RED_INTEGER, GL_UNSIGNED_BYTE },
        { GL_R8I, GL_RED_INTEGER, GL_BYTE },
        { GL_R16UI, GL_RED_INTEGER, GL_UNSIGNED_SHORT },
        { GL_R16I, GL_RED_INTEGER, GL_SHORT },
        { GL_R32UI, GL_RED_INTEGER, GL_UNSIGNED_INT },
        { GL_R32I, GL_RED_INTEGER, GL_INT },
        { GL_RG8, GL_RG, GL_UNSIGNED_BYTE },
        { GL_RG8_SNORM, GL_RG, GL_BYTE },
        { GL_RG16F, GL_RG, GL_HALF_FLOAT },
        { GL_RG32F, GL_RG, GL_FLOAT },
        { GL_RG8UI, GL_RG_INTEGER, GL_UNSIGNED_BYTE },
        { GL_RG8I, GL_RG_INTEGER, GL_BYTE },
        { GL_RG16UI, GL_RG_INTEGER, GL_UNSIGNED_SHORT },
        { GL_RG16I, GL_RG_INTEGER, GL_SHORT },
        { GL_RG32UI, GL_RG_INTEGER, GL_UNSIGNED_INT },
        { GL_RG32I, GL_RG_INTEGER, GL_INT },
        { GL_RGB8, GL_RGB, GL_UNSIGNED_BYTE },
        { GL_SRGB8, GL_RGB, GL_UNSIGNED_BYTE },
        { GL_RGB565, GL_RGB, GL_UNSIGNED_BYTE },
        { GL_RGB8_SNORM, GL_RGB, GL_BYTE },
        { GL_R11F_G11F_B10F, GL_RGB, GL_FLOAT },
        { GL_RGB9_E5, GL_RGB, GL_FLOAT },
        { GL_RGB16F, GL_RGB, GL_HALF_FLOAT },
        { GL_RGB32F, GL_RGB, GL_FLOAT },
        { GL_RGB8UI, GL_RGB_INTEGER, GL_UNSIGNED_BYTE },
        { GL_RGB8I, GL_RGB_INTEGER, GL_BYTE },
        { GL_RGB16UI, GL_RGB_INTEGER, GL_UNSIGNED_SHORT },
        { GL_RGB16I, GL_RGB_INTEGER, GL_SHORT },
        { GL_RGB32UI, GL_RGB_INTEGER, GL_UNSIGNED_INT },
        { GL_RGB32I, GL_RGB_INTEGER, GL_INT },
        { GL_RGBA8, GL_RGBA, GL_UNSIGNED_BYTE },
        { GL_SRGB8_ALPHA8, GL_RGBA, GL_UNSIGNED_BYTE },
        { GL_RGBA8_SNORM, GL_RGBA, GL_BYTE },
        { GL_RGB5_A1, GL_RGBA, GL_UNSIGNED_BYTE },
        { GL_RGBA4, GL_RGBA, GL_UNSIGNED_BYTE },
        { GL_RGB10_A2, GL_RGBA, GL_UNSIGNED_INT_2_10_10_10_REV },
        { GL_RGBA16F, GL_RGBA, GL_HALF_FLOAT },
        { GL_RGBA32F, GL_RGBA, GL_FLOAT },
        { GL_RGBA8UI, GL_RGBA_INTEGER, GL_UNSIGNED_BYTE },
        { GL_RGBA8I, GL_RGBA_INTEGER, GL_BYTE },
        { GL_RGB10_A2UI, GL_RGBA_INTEGER, GL_UNSIGNED_INT_2_10_10_10_REV },
        { GL_RGBA16UI, GL_RGBA_INTEGER, GL_UNSIGNED_SHORT },
        { GL_RGBA16I, GL_RGBA_INTEGER, GL_SHORT },
        { GL_RGBA32UI, GL_RGBA_INTEGER, GL_UNSIGNED_INT },
        { GL_RGBA32I, GL_RGBA_INTEGER, GL_INT },
        { GL_DEPTH_COMPONENT16, GL_DEPTH_COMPONENT, GL_UNSIGNED_SHORT },
        { GL_DEPTH_COMPONENT24, GL_DEPTH_COMPONENT, GL_UNSIGNED_INT },
        { GL_DEPTH_COMPONENT32F, GL_DEPTH_COMPONENT, GL_FLOAT },
        { GL_DEPTH24_STENCIL8, GL_DEPTH_STENCIL, GL_UNSIGNED_INT_24_8 },
        { GL_DEPTH32F_STENCIL8, GL_DEPTH_STENCIL, GL_FLOAT_32_UNSIGNED_INT_24_8_REV },
    };

    for (auto &it : formats) {
        if (it.internalFormat == internalFormat) {
            *format = it.format;
            *type   = it.type;
            return;
        }
    }

    /* Compressed formats : OpenGL allocates them from no data */
    *format = GL_RGBA;
    *type   = GL_UNSIGNED_BYTE;
}

/* The target whose parameters a texImage*() target changes */
static GLenum TextureTarget(GLenum target)
{
    if (target >= GL_TEXTURE_CUBE_MAP_POSITIVE_X && target <= GL_TEXTURE_CUBE_MAP_NEGATIVE_Z) {
        return GL_TEXTURE_CUBE_MAP;
    }

    return target;
}
#endif

/*
    WebGL has formats that OpenGL doesn't : luminance and alpha textures
    (stored in the red & green channels, the GPU reads them from there), the
    enums of the extensions, and the unsized internal formats of WebGL 1
    whose type gives the size (RGBA + FLOAT is RGBA32F, OpenGL would store
    it in 8 bits). |internalFormat| can be null for texSubImage*().
*/
void JSWebGLRenderingContext::convertTexFormat(GLenum target,
                                               GLint *internalFormat,
                                               GLenum *format,
                                               GLenum *type)
{
#ifndef NIDIUM_WEBGL_ANGLE
    static const GLint identity[4] = { GL_RED, GL_GREEN, GL_BLUE, GL_ALPHA };
    const GLint *swizzle = identity;

    if (*type == NGL_HALF_FLOAT_OES) {
        *type = GL_HALF_FLOAT;
    }

    GLint internal = internalFormat ? *internalFormat : 0;
    bool isFloat   = *type == GL_FLOAT;
    bool isHalf    = *type == GL_HALF_FLOAT;

    switch (*format) {
        case NGL_LUMINANCE: {
            static const GLint s[4] = { GL_RED, GL_RED, GL_RED, GL_ONE };
            swizzle  = s;
            internal = isFloat ? GL_R32F : isHalf ? GL_R16F : GL_R8;
            *format  = GL_RED;
            break;
        }
        case NGL_ALPHA: {
            static const GLint s[4] = { GL_ZERO, GL_ZERO, GL_ZERO, GL_RED };
            swizzle  = s;
            internal = isFloat ? GL_R32F : isHalf ? GL_R16F : GL_R8;
            *format  = GL_RED;
            break;
        }
        case NGL_LUMINANCE_ALPHA: {
            static const GLint s[4] = { GL_RED, GL_RED, GL_RED, GL_GREEN };
            swizzle  = s;
            internal = isFloat ? GL_RG32F : isHalf ? GL_RG16F : GL_RG8;
            *format  = GL_RG;
            break;
        }
        case NGL_SRGB_EXT:
            if (internal == NGL_SRGB_EXT) {
                internal = GL_SRGB8;
            }
            *format = GL_RGB;
            break;
        case NGL_SRGB_ALPHA_EXT:
            if (internal == NGL_SRGB_ALPHA_EXT) {
                internal = GL_SRGB8_ALPHA8;
            }
            *format = GL_RGBA;
            break;
        default:
            break;
    }

    switch (internal) {
        case GL_RGBA:
            internal = isFloat ? GL_RGBA32F : isHalf ? GL_RGBA16F : internal;
            break;
        case GL_RGB:
            internal = isFloat ? GL_RGB32F : isHalf ? GL_RGB16F : internal;
            break;
        case GL_DEPTH_COMPONENT:
            internal = *type == GL_UNSIGNED_SHORT ? GL_DEPTH_COMPONENT16
                       : isFloat                  ? GL_DEPTH_COMPONENT32F
                                                  : GL_DEPTH_COMPONENT24;
            break;
        case GL_DEPTH_STENCIL:
            internal = GL_DEPTH24_STENCIL8;
            break;
        default:
            break;
    }

    if (internalFormat) {
        *internalFormat = internal;

        GL_CALL(this, TexParameteriv(TextureTarget(target), GL_TEXTURE_SWIZZLE_RGBA, swizzle));
    }
#endif
}

/*
    texImage2D(target, level, internalformat, format, type, source)
    texImage2D(target, level, internalformat, width, height, border, format, type, pixels | pboOffset | source, [srcOffset])
    texSubImage2D(target, level, x, y, format, type, source)
    texSubImage2D(target, level, x, y, width, height, format, type, pixels | pboOffset | source, [srcOffset])
    texImage3D(target, level, internalformat, width, height, depth, border, format, type, pixels | pboOffset | source, [srcOffset])
    texSubImage3D(target, level, x, y, z, width, height, depth, format, type, pixels | pboOffset | source, [srcOffset])

    The source (Image, Canvas) is always given as RGBA, 8 bits.
*/
bool JSWebGLRenderingContext::texImage(v8::Isolate *cx, JSCallArgs &args, int dims, bool sub)
{
    GLenum target, format, type;
    GLint level, internalFormat = 0;
    GLint xoffset = 0, yoffset = 0, zoffset = 0;
    GLint width = 0, height = 0, depth = 1, border = 0;
    uint32_t srcOffset = 0;
    unsigned i;

    auto arg = [&](unsigned index, auto *out) {
        if (index >= args.length()) {
            JSUtils::ReportError(cx, "Not enough arguments (%u given)", args.length());
            return false;
        }
        return JSArg::To(cx, args[index], out);
    };

    if (!arg(0, &target) || !arg(1, &level)) {
        return false;
    }

    if (sub) {
        if (!arg(2, &xoffset) || !arg(3, &yoffset)) {
            return false;
        }
        i = 4;
        if (dims == 3) {
            if (!arg(4, &zoffset)) {
                return false;
            }
            i = 5;
        }
    } else {
        if (!arg(2, &internalFormat)) {
            return false;
        }
        i = 3;
    }

    /* The short form : the size is the one of the source */
    bool sized = !(dims == 2 && args.length() == i + 3);

    if (sized) {
        if (!arg(i, &width) || !arg(i + 1, &height)) {
            return false;
        }
        i += 2;
        if (dims == 3) {
            if (!arg(i++, &depth)) {
                return false;
            }
        }
        if (!sub) {
            if (!arg(i++, &border)) {
                return false;
            }
        }
    }

    if (!arg(i, &format) || !arg(i + 1, &type)) {
        return false;
    }

    v8::Local<v8::Value> source = args.get(i + 2);
    if (args.length() > i + 3 && !JSUtils::ToUint32(cx, args[i + 3], &srcOffset)) {
        return false;
    }

    /* The pixels of an Image or of a Canvas, and the size of what was read of it */
    uint8_t *imagePixels = nullptr;
    int srcWidth = 0, srcHeight = 0;
    /*
        The part of a picture that is asked, with the forms that have a size
        (WebGL 2) : it starts at UNPACK_SKIP_PIXELS and UNPACK_SKIP_ROWS, and
        the images of a 3D texture are one under the other,
        UNPACK_IMAGE_HEIGHT rows apart. The forms of WebGL 1 take the whole
        picture, whatever these say.
    */
    WebGLPixelStore part;

    if (sized && m_Version >= 2) {
        part.skipPixels = m_Unpack.skipPixels;
        part.skipRows   = m_Unpack.skipRows;

        if (dims == 3) {
            part.imageHeight = m_Unpack.imageHeight;
            part.skipImages  = m_Unpack.skipImages;
        }
    }

    /* The columns and the rows of the picture OpenGL reads, from its first ones */
    auto partColumns = [&]() -> int64_t {
        return width > 0 && height > 0 && depth > 0
                   ? static_cast<int64_t>(part.skipPixels) + width
                   : 0;
    };
    auto partRows = [&]() -> int64_t {
        if (width <= 0 || height <= 0 || depth <= 0) {
            return 0;
        }

        int64_t apart = part.imageHeight ? part.imageHeight : height;

        return (dims == 3 ? (static_cast<int64_t>(part.skipImages) + depth - 1)
                                * apart
                          : 0)
               + part.skipRows + height;
    };

#ifndef NIDIUM_WEBGL_ANGLE
    /*
        An image of the GPU (a canvas, a video) copied without leaving it,
        when it gives what the pixels would : RGB(A) 8 bits in a 2D texture or
        a face of a cube, premultiplied (a video is opaque)
    */
    auto copyFromGPU = [&](const sk_sp<SkImage> &image, bool opaque) {
        GLint unpackBuffer = 0;

        if (!image || dims != 2 || (format != GL_RGBA && format != GL_RGB) || type != GL_UNSIGNED_BYTE
            || (!opaque && !this->hasFlag(Canvas3DContext::kUNPACK_PREMULTIPLY_ALPHA_WEBGL_Flag))) {
            return false;
        }
        /* A part of it : the copy is of the whole image */
        if (sized
            && (part.skipPixels || part.skipRows || width != image->width()
                || height != image->height())) {
            return false;
        }
        if (target != GL_TEXTURE_2D
            && (target < GL_TEXTURE_CUBE_MAP_POSITIVE_X || target > GL_TEXTURE_CUBE_MAP_NEGATIVE_Z)) {
            return false;
        }
        if (m_Version >= 2) {
            GL_CALL(this, GetIntegerv(GL_PIXEL_UNPACK_BUFFER_BINDING, &unpackBuffer));
            if (unpackBuffer) {
                return false;
            }
        }

        if (!sub) {
            GLint internal = internalFormat;
            GLenum f = format, t = type;
            this->convertTexFormat(target, &internal, &f, &t);
            GL_CALL(this, TexImage2D(target, level, internal, width, height, 0, f, t, nullptr));
        }

        return this->copyImageToTexture(image, target, level, xoffset, yoffset, width, height,
                                        this->hasFlag(Canvas3DContext::kUNPACK_FLIP_Y_WEBGL_Flag));
    };
#endif

    if (source->IsObject()) {
        v8::Local<v8::Object> obj = source.As<v8::Object>();

        if (JSImage::InstanceOf(obj)) {
            JSImage *nimg = JSImage::GetInstance(obj);

            if (!nimg || !nimg->getImage()) {
                JSUtils::ReportError(cx, !nimg ? "Invalid Image object"
                                             : "No Image data (is the image loaded?)");
                return false;
            }

            Graphics::Image *img = nimg->getImage();
            if (!sized) {
                width  = img->getWidth();
                height = img->getHeight();
            }

            srcWidth    = img->getWidth();
            srcHeight   = img->getHeight();
            imagePixels = static_cast<uint8_t *>(malloc(img->getSize()));

            if (!imagePixels
                || !img->readPixels(imagePixels,
                                    this->hasFlag(Canvas3DContext::kUNPACK_FLIP_Y_WEBGL_Flag),
                                    this->hasFlag(Canvas3DContext::kUNPACK_PREMULTIPLY_ALPHA_WEBGL_Flag))) {
                free(imagePixels);
                JSUtils::ReportError(cx, "Failed to read image data");
                return false;
            }
#ifdef NIDIUM_AUDIO_ENABLED
        } else if (JSVideo::InstanceOf(obj)) {
            /* The last frame displayed, at the size of the video */
            JSVideo *video = JSVideo::GetInstance(obj);
            sk_sp<SkImage> frame = video ? video->frameImage() : nullptr;

            if (!frame) {
                JSUtils::ReportError(cx, "No frame of the video yet (wait for its \"frame\" event)");
                return false;
            }

            if (!sized) {
                width  = frame->width();
                height = frame->height();
            }

#ifndef NIDIUM_WEBGL_ANGLE
            if (copyFromGPU(frame, true)) {
                return true;
            }
#endif

            /* Read back (a format the GPU copy doesn't give) : RGBA, opaque, at its size */
            srcWidth  = frame->width();
            srcHeight = frame->height();
            imagePixels = static_cast<uint8_t *>(malloc(static_cast<size_t>(frame->width()) * frame->height() * 4));
            SkImageInfo info = SkImageInfo::Make(frame->width(), frame->height(), kRGBA_8888_SkColorType,
                                                 kUnpremul_SkAlphaType);
            if (!imagePixels
                || !frame->readPixels(Graphics::SkiaContext::GetGrContext(), info, imagePixels,
                                      static_cast<size_t>(frame->width()) * 4, 0, 0)) {
                free(imagePixels);
                JSUtils::ReportError(cx, "Failed to read the frame of the video");
                return false;
            }
            if (width != frame->width() || height != frame->height()) {
                free(imagePixels);
                JSUtils::ReportError(cx, "The frame of the video is %dx%d", frame->width(), frame->height());
                return false;
            }
#endif
        } else if (JSCanvas::InstanceOf(obj)) {
            JSCanvas *jsCanvas = JSCanvas::GetInstance(obj);
            CanvasHandler *handler = static_cast<CanvasHandler *>(jsCanvas->getHandler());
            Graphics::CanvasContext *ctx = handler->getContext();

            if (!ctx || ctx->m_Mode != Graphics::CanvasContext::CONTEXT_2D) {
                JSUtils::ReportError(cx, "The canvas has no 2D context");
                return false;
            }

            if (!sized) {
                width  = handler->getComputedWidth();
                height = handler->getComputedHeight();

                if (!std::isfinite(handler->getComputedWidth()) || !std::isfinite(handler->getComputedHeight())) {
                    /* Not laid out (not in the document) : the size of its surface */
                    int w = 0, h = 0;
                    float ratio = ctx->getPixelRatio();
                    ctx->getSize(&w, &h);
                    width  = static_cast<GLint>(w / ratio);
                    height = static_cast<GLint>(h / ratio);
                }
            }

#ifndef NIDIUM_WEBGL_ANGLE
            {
                Graphics::SkiaContext *skia = static_cast<Canvas2DContext *>(ctx)->getSkiaContext();
                sk_sp<SkSurface> surface = skia->getSurface();
                if (surface && copyFromGPU(surface->makeImageSnapshot(), false)) {
                    return true;
                }
            }
#endif

            /*
                What is asked is read, from the first row and the first
                column the part needs, and no more than the canvas has : the
                sizes are the ones of the application.
            */
            int canvasWidth = 0, canvasHeight = 0;

            ctx->getSize(&canvasWidth, &canvasHeight);

            if (width < 0 || height < 0 || depth < 0) {
                this->generateError(NGL_INVALID_VALUE, "a negative size");
                return true;
            }

            int64_t columns = partColumns(), rows = partRows();

            if (sized && (columns > canvasWidth || rows > canvasHeight)) {
                this->generateError(NGL_INVALID_OPERATION,
                                    "more pixels than the canvas has");
                return true;
            }

            /* Zeros where the canvas has nothing */
            size_t rowBytes = static_cast<size_t>(columns) * 4;
            size_t bytes    = rowBytes * static_cast<size_t>(rows);

            imagePixels = static_cast<uint8_t *>(calloc(1, bytes ? bytes : 1));
            if (!imagePixels) {
                JSUtils::ReportOutOfMemory(cx);
                return false;
            }

            if (bytes) {
                /*
                    UNPACK_FLIP_Y_WEBGL : the picture is the canvas upside
                    down, whose first rows are the last ones of the canvas
                */
                bool flip
                    = this->hasFlag(Canvas3DContext::kUNPACK_FLIP_Y_WEBGL_Flag);
                int top
                    = flip && sized ? canvasHeight - static_cast<int>(rows) : 0;

                static_cast<Canvas2DContext *>(ctx)
                    ->getSkiaContext()
                    ->readPixels(top, 0, static_cast<int>(columns),
                                 static_cast<int>(rows), imagePixels);

                if (flip) {
                    for (int64_t first = 0, last = rows - 1; first < last;
                         first++, last--) {
                        std::swap_ranges(imagePixels + first * rowBytes,
                                         imagePixels + (first + 1) * rowBytes,
                                         imagePixels + last * rowBytes);
                    }
                }
            }

            srcWidth  = static_cast<int>(columns);
            srcHeight = static_cast<int>(rows);
        }
    }

    if (imagePixels) {
        /* OpenGL reads what the size says, whatever was read of the picture */
        if (width < 0 || height < 0 || depth < 0 || partColumns() > srcWidth
            || partRows() > srcHeight) {
            free(imagePixels);
            this->generateError(width < 0 || height < 0 || depth < 0
                                    ? NGL_INVALID_VALUE
                                    : NGL_INVALID_OPERATION,
                                "more pixels than the picture has");
            return true;
        }
    }

    GLenum uploadFormat = format, uploadType = type;

    this->convertTexFormat(target, sub ? nullptr : &internalFormat, &uploadFormat, &uploadType);

    if (imagePixels) {
        uploadFormat = GL_RGBA;
        uploadType   = GL_UNSIGNED_BYTE;
    }

    const void *pixels = imagePixels;
    /* Where a small typed array of pixels is read */
    JSUtils::ViewStorage storage;
    /*
        The rows of an array once flipped or multiplied by their alpha
        (UnpackRows()) : what pixelStorei() says of the rows of the array
        isn't about them anymore, but their alignment
    */
    std::vector<uint8_t> unpacked;
    bool tightRows = false;
    bool flipRows  = this->hasFlag(Canvas3DContext::kUNPACK_FLIP_Y_WEBGL_Flag);
    bool premultiplyRows
        = this->hasFlag(Canvas3DContext::kUNPACK_PREMULTIPLY_ALPHA_WEBGL_Flag);
    /*
        WebGL 2 : what is skipped and taken of a row is in the row, and of
        the rows of an image of a volume in the image. OpenGL goes on in the
        next one.
    */
    auto unpackIsValid = [&]() {
        int64_t rowLength = m_Unpack.rowLength > 0 ? m_Unpack.rowLength : width;
        int64_t imageHeight
            = m_Unpack.imageHeight > 0 ? m_Unpack.imageHeight : height;

        if (m_Version < 2
            || (static_cast<int64_t>(m_Unpack.skipPixels) + width <= rowLength
                && (dims != 3
                    || static_cast<int64_t>(m_Unpack.skipRows) + height
                           <= imageHeight))) {
            return true;
        }

        this->generateError(NGL_INVALID_OPERATION,
                            "more is skipped and taken than a row (or an "
                            "image) has");
        return false;
    };
    bool unpackBuffer
        = !this->getBound(WebGLResource::kBuffer, GL_PIXEL_UNPACK_BUFFER)
               .IsEmpty();

    if (!imagePixels) {
        if (!source->IsObject() && !source->IsNullOrUndefined()) {
            /*
                A number, or what would be made one : an offset in the
                PIXEL_UNPACK_BUFFER, which WebGL 1 doesn't have, and an
                address for OpenGL when none is bound
            */
            double offset
                = source->IsNumber() ? source.As<v8::Number>()->Value() : 0;

            if (m_Version < 2) {
                JSUtils::ThrowTypeError(cx,
                                        "The pixels aren't an ArrayBufferView");
                return false;
            }

            if (!unpackBuffer || !(offset >= 0)) {
                this->generateError(
                    offset >= 0 ? NGL_INVALID_OPERATION : NGL_INVALID_VALUE,
                    "pixels at an offset and no PIXEL_UNPACK_BUFFER");
                return true;
            }

            if (!unpackIsValid()) {
                return true;
            }

            /* What WebGL does to the rows it's given, it doesn't do to the ones of a buffer */
            if (flipRows || premultiplyRows) {
                this->generateError(NGL_INVALID_OPERATION,
                                    "UNPACK_FLIP_Y_WEBGL and "
                                    "UNPACK_PREMULTIPLY_ALPHA_WEBGL aren't "
                                    "for a buffer");
                return true;
            }

            pixels
                = reinterpret_cast<const void *>(static_cast<intptr_t>(offset));
        } else if (source->IsObject()) {
            WebGLBufferSource src;
            uint64_t needed = 0;

            if (!ReadWebGLBufferSource(source, &storage, &src)
                || srcOffset * src.elementSize > src.byteLength) {
                JSUtils::ReportError(cx, "Invalid pixels");
                return false;
            }

            if (!unpackIsValid()) {
                return true;
            }

            /* Nor to the ones of a volume */
            if (dims == 3 && (flipRows || premultiplyRows)) {
                this->generateError(NGL_INVALID_OPERATION,
                                    "UNPACK_FLIP_Y_WEBGL and "
                                    "UNPACK_PREMULTIPLY_ALPHA_WEBGL are for "
                                    "2D");
                return true;
            }

            /*
                OpenGL reads what the size, the format and pixelStorei() say,
                whatever the array has : past its end when it's too small
            */
            /*
                The images that are skipped, and how far apart they are, are
                about a volume : OpenGL ignores them for a 2D texture
            */
            WebGLPixelStore read = m_Unpack;

            if (dims != 3) {
                read.imageHeight = 0;
                read.skipImages  = 0;
            }

            if (!PixelDataSize(format, type, width, height,
                               dims == 3 ? depth : 1, read, &needed)) {
                this->generateError(NGL_INVALID_ENUM,
                                    "the format or the type of the pixels");
                return true;
            }
            if (unpackBuffer
                || needed > src.byteLength - srcOffset * src.elementSize) {
                this->generateError(NGL_INVALID_OPERATION,
                                    "the array of pixels is too small (or a "
                                    "PIXEL_UNPACK_BUFFER is bound)");
                return true;
            }

            pixels = src.data + srcOffset * src.elementSize;

            /*
                As WebGL says, and as the binding of ANGLE does : the two
                are about an array as they are about a picture
            */
            if ((flipRows || premultiplyRows)
                && UnpackRows(static_cast<const uint8_t *>(pixels), format,
                              type, width, height, m_Unpack, flipRows,
                              premultiplyRows, &unpacked)) {
                pixels    = unpacked.data();
                tightRows = m_Unpack.rowLength || m_Unpack.skipPixels
                            || m_Unpack.skipRows;
            }
        } else if (sub) {
            JSUtils::ReportError(cx, "Invalid pixels");
            return false;
        }
    }

    /*
        The pixels of a picture are its rows, one after the other, and the
        part of it that is asked was checked above : what pixelStorei() says
        of the rows of an array isn't about them (and OpenGL would read out
        of them)
    */
    bool resetUnpack        = imagePixels
                              && (m_Unpack.alignment > 4 || m_Unpack.rowLength
                                  || m_Unpack.skipPixels || m_Unpack.skipRows
                                  || m_Unpack.imageHeight || m_Unpack.skipImages
                                  || unpackBuffer || width != srcWidth);
    GLint boundUnpackBuffer = 0;

    if (resetUnpack) {
        GL_CALL(this, PixelStorei(GL_UNPACK_ALIGNMENT, 4));
        /* A part of a picture : its rows are still the ones of the picture */
        GL_CALL(this, PixelStorei(GL_UNPACK_ROW_LENGTH,
                                  width != srcWidth ? srcWidth : 0));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_PIXELS, part.skipPixels));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_ROWS, part.skipRows));
        GL_CALL(this, PixelStorei(GL_UNPACK_IMAGE_HEIGHT, part.imageHeight));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_IMAGES, part.skipImages));

        if (unpackBuffer) {
            GL_CALL(this, GetIntegerv(GL_PIXEL_UNPACK_BUFFER_BINDING,
                                      &boundUnpackBuffer));
            GL_CALL(this, BindBuffer(GL_PIXEL_UNPACK_BUFFER, 0));
        }
    }

    if (tightRows) {
        GL_CALL(this, PixelStorei(GL_UNPACK_ROW_LENGTH, 0));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_PIXELS, 0));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_ROWS, 0));
    }

    if (dims == 2) {
        if (sub) {
            GL_CALL(this, TexSubImage2D(target, level, xoffset, yoffset, width, height,
                                        uploadFormat, uploadType, pixels));
        } else {
            GL_CALL(this, TexImage2D(target, level, internalFormat, width, height,
                                     border, uploadFormat, uploadType, pixels));
        }
    } else {
#ifndef NIDIUM_WEBGL_ANGLE
        if (sub) {
            GL_CALL(this, TexSubImage3D(target, level, xoffset, yoffset, zoffset, width,
                                        height, depth, uploadFormat, uploadType, pixels));
        } else {
            GL_CALL(this, TexImage3D(target, level, internalFormat, width, height, depth,
                                     border, uploadFormat, uploadType, pixels));
        }
#endif
    }

    if (tightRows) {
        GL_CALL(this, PixelStorei(GL_UNPACK_ROW_LENGTH, m_Unpack.rowLength));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_PIXELS, m_Unpack.skipPixels));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_ROWS, m_Unpack.skipRows));
    }

    if (resetUnpack) {
        GL_CALL(this, PixelStorei(GL_UNPACK_ALIGNMENT, m_Unpack.alignment));
        GL_CALL(this, PixelStorei(GL_UNPACK_ROW_LENGTH, m_Unpack.rowLength));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_PIXELS, m_Unpack.skipPixels));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_ROWS, m_Unpack.skipRows));
        GL_CALL(this,
                PixelStorei(GL_UNPACK_IMAGE_HEIGHT, m_Unpack.imageHeight));
        GL_CALL(this, PixelStorei(GL_UNPACK_SKIP_IMAGES, m_Unpack.skipImages));

        if (unpackBuffer) {
            GL_CALL(this,
                    BindBuffer(GL_PIXEL_UNPACK_BUFFER, boundUnpackBuffer));
        }
    }

    free(imagePixels);

    return true;
}

bool JSWebGLRenderingContext::JS_texSubImage2D(v8::Isolate *cx, JSCallArgs &args)
{
    return this->texImage(cx, args, 2, true);
}

/* WebGL 2 : only with OpenGL so far (the context of ANGLE is a GLES 2 one) */
#ifndef NIDIUM_WEBGL_ANGLE
bool JSWebGLRenderingContext::JS_texImage3D(v8::Isolate *cx, JSCallArgs &args)
{
    return this->texImage(cx, args, 3, false);
}

bool JSWebGLRenderingContext::JS_texSubImage3D(v8::Isolate *cx, JSCallArgs &args)
{
    return this->texImage(cx, args, 3, true);
}

#if defined(_WIN32) && !defined(NIDIUM_WEBGL_ANGLE)
// Import a single dedicated D3D12 RGBA8 resource into the bound GL texture.
// Only a private per-session frame name is accepted, never a raw OS handle.
// The producer and consumer must fence each slot before returning ownership.
bool JSWebGLRenderingContext::JS_importSharedTexture2D(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> value;
    int32_t width, height, bytes;
    if (!ConvertArgs(cx, args, 4, &value, &width, &height, &bytes)) {
        return false;
    }
    args.rval().setBoolean(false);
    JSAutoByteString key(cx, value);
    if (!key.ptr()) return false;
    if (key.length() != 33 || strspn(key.ptr(), "0123456789abcdef") != 33 ||
        key.ptr()[32] > '5' || width < 1 || height < 1 ||
        width > 8192 || height > 8192 || bytes < width * height * 4 ||
        bytes > 512 * 1024 * 1024) {
        return true;
    }
    this->useGL();
    if (!SDL_GL_ExtensionSupported("GL_EXT_memory_object_win32")) return true;
    auto create = reinterpret_cast<PFNGLCREATEMEMORYOBJECTSEXTPROC>(
        SDL_GL_GetProcAddress("glCreateMemoryObjectsEXT"));
    auto param = reinterpret_cast<PFNGLMEMORYOBJECTPARAMETERIVEXTPROC>(
        SDL_GL_GetProcAddress("glMemoryObjectParameterivEXT"));
    auto importName = reinterpret_cast<PFNGLIMPORTMEMORYWIN32NAMEEXTPROC>(
        SDL_GL_GetProcAddress("glImportMemoryWin32NameEXT"));
    auto storage = reinterpret_cast<PFNGLTEXSTORAGEMEM2DEXTPROC>(
        SDL_GL_GetProcAddress("glTexStorageMem2DEXT"));
    auto release = reinterpret_cast<PFNGLDELETEMEMORYOBJECTSEXTPROC>(
        SDL_GL_GetProcAddress("glDeleteMemoryObjectsEXT"));
    if (!create || !param || !importName || !storage || !release) return true;

    std::wstring name = L"Local\\NidiumFrame_";
    name.append(key.ptr(), key.ptr() + 33);
    GLuint memory = 0;
    GLint dedicated = GL_TRUE;
    create(1, &memory);
    if (memory) {
        param(memory, GL_DEDICATED_MEMORY_OBJECT_EXT, &dedicated);
        importName(memory, bytes, GL_HANDLE_TYPE_D3D12_RESOURCE_EXT, name.c_str());
        if (glGetError() == GL_NO_ERROR) {
            storage(GL_TEXTURE_2D, 1, GL_RGBA8, width, height, memory, 0);
            args.rval().setBoolean(glGetError() == GL_NO_ERROR);
        }
        // The texture retains the underlying allocation until its deletion.
        release(1, &memory);
    }
    return true;
}
#endif

void JSWebGLRenderingContext::JS_texStorage2D(GLenum target, GLsizei levels, GLenum internalformat, GLsizei width, GLsizei height)
{
#ifdef NIDIUM_WEBGL_ANGLE
    GL_CALL(this, TexStorage2D(target, levels, internalformat, width, height));
#else
    /* OpenGL 4.2 : each level is allocated, and the texture is complete with them */
    GLenum format, type;
    static const GLint identity[4] = { GL_RED, GL_GREEN, GL_BLUE, GL_ALPHA };

    StorageFormat(internalformat, &format, &type);

    for (GLsizei level = 0; level < levels; level++) {
        GLsizei w = std::max(1, width >> level), h = std::max(1, height >> level);

        if (target == GL_TEXTURE_CUBE_MAP) {
            for (GLenum face = GL_TEXTURE_CUBE_MAP_POSITIVE_X; face <= GL_TEXTURE_CUBE_MAP_NEGATIVE_Z; face++) {
                GL_CALL(this, TexImage2D(face, level, internalformat, w, h, 0, format, type, nullptr));
            }
        } else {
            GL_CALL(this, TexImage2D(target, level, internalformat, w, h, 0, format, type, nullptr));
        }
    }

    GL_CALL(this, TexParameteri(target, GL_TEXTURE_MAX_LEVEL, levels - 1));
    GL_CALL(this, TexParameteriv(target, GL_TEXTURE_SWIZZLE_RGBA, identity));
#endif
}

void JSWebGLRenderingContext::JS_texStorage3D(GLenum target, GLsizei levels, GLenum internalformat, GLsizei width, GLsizei height, GLsizei depth)
{
#ifdef NIDIUM_WEBGL_ANGLE
    GL_CALL(this, TexStorage3D(target, levels, internalformat, width, height, depth));
#else
    GLenum format, type;
    static const GLint identity[4] = { GL_RED, GL_GREEN, GL_BLUE, GL_ALPHA };

    StorageFormat(internalformat, &format, &type);

    for (GLsizei level = 0; level < levels; level++) {
        GLsizei w = std::max(1, width >> level), h = std::max(1, height >> level);
        /* The layers of an array don't get smaller */
        GLsizei d = target == GL_TEXTURE_3D ? std::max(1, depth >> level) : depth;

        GL_CALL(this, TexImage3D(target, level, internalformat, w, h, d, 0, format, type, nullptr));
    }

    GL_CALL(this, TexParameteri(target, GL_TEXTURE_MAX_LEVEL, levels - 1));
    GL_CALL(this, TexParameteriv(target, GL_TEXTURE_SWIZZLE_RGBA, identity));
#endif
}

void JSWebGLRenderingContext::JS_copyTexSubImage3D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint zoffset, GLint x, GLint y, GLsizei width, GLsizei height)
{
    GLint previous;

    this->bindReadFramebuffer(&previous);
    GL_CALL(this, CopyTexSubImage3D(target, level, xoffset, yoffset, zoffset, x, y, width, height));
    this->restoreReadFramebuffer(previous);
}

#endif

/*
    compressedTexImage2D(target, level, internalformat, width, height, border, data, [srcOffset, srcLength])
    compressedTexSubImage2D(target, level, x, y, width, height, format, data, [srcOffset, srcLength])
    compressedTexImage3D(target, level, internalformat, width, height, depth, border, data, [srcOffset, srcLength])
    compressedTexSubImage3D(target, level, x, y, z, width, height, depth, format, data, [srcOffset, srcLength])

    |data| can also be the size and the offset in the PIXEL_UNPACK_BUFFER.
*/
static bool CompressedTexImage(JSWebGLRenderingContext *ctx, v8::Isolate *cx, JSCallArgs &args, int dims, bool sub)
{
    GLint v[9] = { 0 };
    /* The integers before the data */
    unsigned count = sub ? (dims == 2 ? 7 : 9) : (dims == 2 ? 6 : 7);

    if (args.length() < count + 1) {
        JSUtils::ReportError(cx, "Not enough arguments (%u given)", args.length());
        return false;
    }

    for (unsigned i = 0; i < count; i++) {
        if (!JSUtils::ToInt32(cx, args[i], &v[i])) {
            return false;
        }
    }

    uint32_t srcOffset = 0, srcLength = 0;
    if (args.length() > count + 1 && !JSUtils::ToUint32(cx, args[count + 1], &srcOffset)) {
        return false;
    }
    if (args.length() > count + 2 && !JSUtils::ToUint32(cx, args[count + 2], &srcLength)) {
        return false;
    }

    v8::Local<v8::Value> data = args[count];
    const void *pixels = nullptr;
    GLsizei size       = 0;


    if (data->IsNumber()) {
        /*
            compressedTexImage*D(..., imageSize, offset) with a
            PIXEL_UNPACK_BUFFER : without one the offset is an address
        */
        if (ctx->version() < 2
            || ctx->getBound(WebGLResource::kBuffer, GL_PIXEL_UNPACK_BUFFER)
                   .IsEmpty()) {
            ctx->generateError(
                NGL_INVALID_OPERATION,
                "compressed pixels at an offset and no PIXEL_UNPACK_BUFFER");
            return true;
        }

        size   = static_cast<GLsizei>(data.As<v8::Number>()->Value());
        pixels = reinterpret_cast<const void *>(static_cast<intptr_t>(srcOffset));
    } else {
        WebGLBufferSource src;

        if (!data->IsObject() || !GetWebGLBufferSource(data, &src)
            || srcOffset * src.elementSize > src.byteLength) {
            JSUtils::ReportError(cx, "Invalid data");
            return false;
        }

        size_t offset = srcOffset * src.elementSize;
        size_t length = srcLength ? srcLength * src.elementSize : src.byteLength - offset;

        if (offset + length > src.byteLength) {
            JSUtils::ReportError(cx, "Invalid srcLength");
            return false;
        }

        pixels = src.data + offset;
        size   = static_cast<GLsizei>(length);
    }

    GLenum target = v[0];

    if (dims == 2) {
        if (sub) {
            GL_CALL(ctx, CompressedTexSubImage2D(target, v[1], v[2], v[3], v[4], v[5], v[6], size, pixels));
        } else {
            GL_CALL(ctx, CompressedTexImage2D(target, v[1], v[2], v[3], v[4], v[5], size, pixels));
        }
    } else {
#ifndef NIDIUM_WEBGL_ANGLE
        if (sub) {
            GL_CALL(ctx, CompressedTexSubImage3D(target, v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], size, pixels));
        } else {
            GL_CALL(ctx, CompressedTexImage3D(target, v[1], v[2], v[3], v[4], v[5], v[6], size, pixels));
        }
#endif
    }

    return true;
}

bool JSWebGLRenderingContext::JS_compressedTexImage2D(v8::Isolate *cx, JSCallArgs &args)
{
    return CompressedTexImage(this, cx, args, 2, false);
}

bool JSWebGLRenderingContext::JS_compressedTexSubImage2D(v8::Isolate *cx, JSCallArgs &args)
{
    return CompressedTexImage(this, cx, args, 2, true);
}

#ifndef NIDIUM_WEBGL_ANGLE
bool JSWebGLRenderingContext::JS_compressedTexImage3D(v8::Isolate *cx, JSCallArgs &args)
{
    return CompressedTexImage(this, cx, args, 3, false);
}

bool JSWebGLRenderingContext::JS_compressedTexSubImage3D(v8::Isolate *cx, JSCallArgs &args)
{
    return CompressedTexImage(this, cx, args, 3, true);
}

#endif

void JSWebGLRenderingContext::JS_texParameterf(GLenum target, GLenum pname, double param)
{
    GL_CALL(this, TexParameterf(target, pname, static_cast<GLfloat>(param)));
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getTexParameter(GLenum target, GLenum pname)
{
    v8::Isolate *cx = m_Cx;
    switch (pname) {
        case NGL_TEXTURE_MAX_ANISOTROPY_EXT:
        case GL_TEXTURE_MIN_LOD:
        case GL_TEXTURE_MAX_LOD: {
            GLfloat f = 0;
            GL_CALL(this, GetTexParameterfv(target, pname, &f));
            return v8::Number::New(cx, f);
        }
        case GL_TEXTURE_IMMUTABLE_FORMAT: {
            GLint i = 0;
            GL_CALL(this, GetTexParameteriv(target, pname, &i));
            return v8::Boolean::New(cx, i != 0);
        }
        default: {
            GLint i = 0;
            GL_CALL(this, GetTexParameteriv(target, pname, &i));
            return v8::Number::New(cx, i);
        }
    }
}
// }}}

// {{{ Framebuffers
JSWebGLRenderingContext::~JSWebGLRenderingContext()
{
    /* The context of OpenGL is still there : its objects go with it */
    std::unordered_set<WebGLResource *> resources;
    std::unordered_set<JSWebGLSync *> syncs;

    resources.swap(m_Resources);
    syncs.swap(m_Syncs);

    for (WebGLResource *resource : resources) {
        resource->release();
    }
    for (JSWebGLSync *sync : syncs) {
        sync->release();
    }

#ifndef NIDIUM_WEBGL_ANGLE
    for (auto &target : m_BlitTargets) {
        if (target.fbo) {
            GL_CALL(this, DeleteFramebuffers(1, &target.fbo));
            GL_CALL(this, DeleteRenderbuffers(1, &target.renderbuffer));
        }
    }
#endif
}

GLuint JSWebGLRenderingContext::bindReadFramebuffer(GLint *previous)
{
#ifdef NIDIUM_WEBGL_ANGLE
    /* ANGLE reads its framebuffer (multisampled or not) by itself */
    *previous = -1;

    return 0;
#else
    *previous = 0;

    GL_CALL(this, GetIntegerv(GL_READ_FRAMEBUFFER_BINDING, previous));

    if (static_cast<GLuint>(*previous) != this->getFrameBufferID()
        || this->getSamples() == 0) {
        return *previous;
    }

    GLuint fbo = this->getResolvedFrameBufferID();

    GL_CALL(this, BindFramebuffer(GL_READ_FRAMEBUFFER, fbo));

    return fbo;
#endif
}

void JSWebGLRenderingContext::restoreReadFramebuffer(GLint previous)
{
#ifndef NIDIUM_WEBGL_ANGLE
    if (previous >= 0) {
        GL_CALL(this, BindFramebuffer(GL_READ_FRAMEBUFFER, previous));
    }
#endif
}

/*
    readPixels(x, y, width, height, format, type, pixels, [dstOffset])
    readPixels(x, y, width, height, format, type, offset) : in the PIXEL_PACK_BUFFER
*/
bool JSWebGLRenderingContext::JS_readPixels(v8::Isolate *cx, JSCallArgs &args)
{
    GLint x, y;
    GLsizei width, height;
    GLenum format, type;
    uint32_t dstOffset = 0;
    v8::Local<v8::Value> dst;

    if (!ConvertArgs(cx, args, 7, &x, &y, &width, &height, &format, &type, &dst, &dstOffset)) {
        return false;
    }

    if (type == NGL_HALF_FLOAT_OES) {
        type = GL_HALF_FLOAT;
    }

    bool packBuffer
        = !this->getBound(WebGLResource::kBuffer, GL_PIXEL_PACK_BUFFER)
               .IsEmpty();

    if (dst->IsNumber()) {
        /* An offset in the PIXEL_PACK_BUFFER : an address OpenGL writes at when none is bound */
        double offset = dst.As<v8::Number>()->Value();

        if (m_Version < 2 || !packBuffer || !(offset >= 0)) {
            this->generateError(
                offset >= 0 ? NGL_INVALID_OPERATION : NGL_INVALID_VALUE,
                "readPixels() at an offset and no PIXEL_PACK_BUFFER");
            return true;
        }
    }

    GLint previous;
    this->bindReadFramebuffer(&previous);

    if (dst->IsNumber()) {
        GL_CALL(this, ReadPixels(x, y, width, height, format, type,
                                 reinterpret_cast<void *>(static_cast<intptr_t>(dst.As<v8::Number>()->Value()))));
    } else {
        WebGLBufferSource src;
        uint64_t needed = 0;

        if (!dst->IsObject() || !GetWebGLBufferSource(dst, &src)
            || dstOffset * src.elementSize > src.byteLength) {
            this->restoreReadFramebuffer(previous);
            JSUtils::ReportError(cx, "Invalid pixels");
            return false;
        }

        /* OpenGL writes what the size and the format say, whatever the array has : past its end */
        if (!PixelDataSize(format, type, width, height, 1, m_Pack, &needed)) {
            this->restoreReadFramebuffer(previous);
            this->generateError(NGL_INVALID_ENUM,
                                "the format or the type of readPixels()");
            return true;
        }
        if (packBuffer
            || needed > src.byteLength - dstOffset * src.elementSize) {
            this->restoreReadFramebuffer(previous);
            this->generateError(NGL_INVALID_OPERATION,
                                "the array of readPixels() is too small (or a "
                                "PIXEL_PACK_BUFFER is bound)");
            return true;
        }

        GL_CALL(this, ReadPixels(x, y, width, height, format, type,
                                 src.data + dstOffset * src.elementSize));
    }

    this->restoreReadFramebuffer(previous);

    return true;
}

/* WebGL 2 : only with OpenGL so far (the context of ANGLE is a GLES 2 one) */
#ifndef NIDIUM_WEBGL_ANGLE
uint32_t JSWebGLRenderingContext::blitTarget(int i, int width, int height)
{
    auto &target = m_BlitTargets[i];

    if (target.fbo && target.width >= width && target.height >= height) {
        return target.fbo;
    }

    width  = std::max({ width, target.width, 1 });
    height = std::max({ height, target.height, 1 });

    if (!target.fbo) {
        GL_CALL(this, GenFramebuffers(1, &target.fbo));
        GL_CALL(this, GenRenderbuffers(1, &target.renderbuffer));
    }

    GLint renderbuffer = 0;
    GL_CALL(this, GetIntegerv(GL_RENDERBUFFER_BINDING, &renderbuffer));
    GL_CALL(this, BindRenderbuffer(GL_RENDERBUFFER, target.renderbuffer));
    GL_CALL(this, RenderbufferStorage(GL_RENDERBUFFER, GL_RGBA8, width, height));
    GL_CALL(this, BindRenderbuffer(GL_RENDERBUFFER, renderbuffer));

    /* Bound as draw framebuffer : the caller binds what it needs after */
    GL_CALL(this, BindFramebuffer(GL_DRAW_FRAMEBUFFER, target.fbo));
    GL_CALL(this, FramebufferRenderbuffer(GL_DRAW_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_RENDERBUFFER,
                                          target.renderbuffer));

    target.width  = width;
    target.height = height;

    return target.fbo;
}

namespace {
/*
    A blit copies whether the application discards what it rasterizes or not
    (RASTERIZER_DISCARD is about primitives and clears, in OpenGL as in
    OpenGL ES 3) : the driver of NVIDIA copies nothing while it's enabled.
*/
class BlitUndiscarded
{
public:
    explicit BlitUndiscarded(JSWebGLRenderingContext *gl) : m_GL(gl)
    {
        GL_CALL(m_GL, GetBooleanv(GL_RASTERIZER_DISCARD, &m_Discard));
        if (m_Discard) {
            GL_CALL(m_GL, Disable(GL_RASTERIZER_DISCARD));
        }
    }

    ~BlitUndiscarded()
    {
        if (m_Discard) {
            GL_CALL(m_GL, Enable(GL_RASTERIZER_DISCARD));
        }
    }

private:
    JSWebGLRenderingContext *m_GL;
    GLboolean m_Discard = GL_FALSE;
};
} // namespace

/*
    The canvas, when it's antialiased, is a multisampled framebuffer : OpenGL
    only copies into it from a framebuffer with the same rectangles, and with
    the same samples if it has some. A browser resolves and scales what is
    copied into the canvas : the colors go through single sampled framebuffers
    (the source resolved where it is, then scaled where it goes), then are
    copied at the same place in the canvas. Depth and stencil are copied as
    they are (an error if OpenGL can't).
*/
void JSWebGLRenderingContext::JS_blitFramebuffer(GLint srcX0, GLint srcY0, GLint srcX1, GLint srcY1, GLint dstX0, GLint dstY0, GLint dstX1, GLint dstY1, GLbitfield mask, GLenum filter)
{
    GLint draw = 0, read = 0;
    const GLuint canvas = this->getFrameBufferID();
    BlitUndiscarded undiscarded(this);

    GL_CALL(this, GetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &draw));
    GL_CALL(this, GetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &read));

    if (this->getSamples() == 0 || static_cast<GLuint>(draw) != canvas
        || static_cast<GLuint>(read) == canvas || !(mask & GL_COLOR_BUFFER_BIT)) {
        GL_CALL(this, BlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter));
        return;
    }

    /* The samples of the source (a property of the draw framebuffer) */
    GLint samples = 0;
    GL_CALL(this, BindFramebuffer(GL_DRAW_FRAMEBUFFER, read));
    GL_CALL(this, GetIntegerv(GL_SAMPLES, &samples));
    GL_CALL(this, BindFramebuffer(GL_DRAW_FRAMEBUFFER, canvas));

    const bool sameRect = srcX0 == dstX0 && srcY0 == dstY0 && srcX1 == dstX1 && srcY1 == dstY1;

    if (sameRect && (samples == 0 || samples == this->getSamples())) {
        GL_CALL(this, BlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1, mask, filter));
        return;
    }

    if (mask & ~GL_COLOR_BUFFER_BIT) {
        GL_CALL(this, BlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1,
                                      mask & ~GL_COLOR_BUFFER_BIT, GL_NEAREST));
    }

    /* The scissor applies to the canvas, not to the framebuffers in between */
    GLboolean scissor = GL_FALSE;
    GL_CALL(this, GetBooleanv(GL_SCISSOR_TEST, &scissor));

    GLuint source = read;
    if (samples > 0) {
        /* Resolved where it is (the rectangles of a resolve are the same) */
        GLuint resolved = this->blitTarget(0, std::max(srcX0, srcX1), std::max(srcY0, srcY1));
        GL_CALL(this, BindFramebuffer(GL_DRAW_FRAMEBUFFER, resolved));
        GL_CALL(this, Disable(GL_SCISSOR_TEST));
        GL_CALL(this, BlitFramebuffer(srcX0, srcY0, srcX1, srcY1, srcX0, srcY0, srcX1, srcY1,
                                      GL_COLOR_BUFFER_BIT, GL_NEAREST));
        if (scissor) {
            GL_CALL(this, Enable(GL_SCISSOR_TEST));
        }
        source = resolved;
    }

    if (!sameRect) {
        /* Scaled (or moved) where it goes, in a framebuffer of the size of the canvas */
        GLuint scaled = this->blitTarget(1, this->getDeviceWidth(), this->getDeviceHeight());
        GL_CALL(this, BindFramebuffer(GL_READ_FRAMEBUFFER, source));
        GL_CALL(this, BindFramebuffer(GL_DRAW_FRAMEBUFFER, scaled));
        GL_CALL(this, BlitFramebuffer(srcX0, srcY0, srcX1, srcY1, dstX0, dstY0, dstX1, dstY1,
                                      GL_COLOR_BUFFER_BIT, filter));
        source = scaled;
    }

    /* Then at the same place in the canvas */
    GL_CALL(this, BindFramebuffer(GL_READ_FRAMEBUFFER, source));
    GL_CALL(this, BindFramebuffer(GL_DRAW_FRAMEBUFFER, canvas));
    GL_CALL(this, BlitFramebuffer(dstX0, dstY0, dstX1, dstY1, dstX0, dstY0, dstX1, dstY1,
                                  GL_COLOR_BUFFER_BIT, GL_NEAREST));

    GL_CALL(this, BindFramebuffer(GL_READ_FRAMEBUFFER, read));
}

void JSWebGLRenderingContext::JS_framebufferTextureLayer(GLenum target, GLenum attachment, JSWebGLTexture *texture, GLint level, GLint layer)
{
    GL_CALL(this, FramebufferTextureLayer(target, attachment, texture ? texture->id() : 0, level, layer));
    this->setAttached(target, attachment, texture);
}

/* Only a hint : nothing to do */
void JSWebGLRenderingContext::JS_invalidateFramebuffer(GLenum target, v8::Local<v8::Value> attachments)
{
}

void JSWebGLRenderingContext::JS_invalidateSubFramebuffer(GLenum target, v8::Local<v8::Value> attachments, GLint x, GLint y, GLsizei width, GLsizei height)
{
}

/* BACK, for the canvas, is the first color attachment of its framebuffer */
void JSWebGLRenderingContext::JS_readBuffer(GLenum src)
{
    GLint fbo = 0;

    GL_CALL(this, GetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &fbo));
    if (src == NGL_BACK && static_cast<GLuint>(fbo) == this->getFrameBufferID()) {
        src = GL_COLOR_ATTACHMENT0;
    }

    GL_CALL(this, ReadBuffer(src));
}

bool JSWebGLRenderingContext::JS_drawBuffers(v8::Isolate *cx, JSCallArgs &args)
{
    std::vector<GLuint> buffers;

    if (!GetUintList(cx, args.get(0), buffers)) {
        return false;
    }

    GLint fbo = 0;
    GL_CALL(this, GetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &fbo));

    bool isDefault = static_cast<GLuint>(fbo) == this->getFrameBufferID();

    for (auto &buffer : buffers) {
        if (buffer == NGL_BACK && isDefault) {
            buffer = GL_COLOR_ATTACHMENT0;
        }
    }

    GL_CALL(this, DrawBuffers(static_cast<GLsizei>(buffers.size()),
                              reinterpret_cast<const GLenum *>(buffers.data())));

    return true;
}

template <typename T, typename Fn>
static bool ClearBuffer(v8::Isolate *cx, JSCallArgs &args, Fn call)
{
    GLenum buffer;
    GLint drawbuffer;
    uint32_t srcOffset = 0;
    v8::Local<v8::Object> values;

    if (!ConvertArgs(cx, args, 3, &buffer, &drawbuffer, &values, &srcOffset)) {
        return false;
    }

    T data[4] = { 0, 0, 0, 0 };
    v8::Local<v8::Value> item;

    if (values.IsEmpty()) {
        JSUtils::ReportError(cx, "Invalid values");
        return false;
    }

    /* Whatever the array is, its values are converted */
    unsigned count = buffer == GL_COLOR ? 4 : 1;
    for (unsigned i = 0; i < count; i++) {
        double d;

        if (!JSUtils::GetElement(cx, values, srcOffset + i, &item) || !JSUtils::ToNumber(cx, item, &d)) {
            return false;
        }
        data[i] = static_cast<T>(d);
    }

    call(buffer, drawbuffer, data);

    return true;
}

bool JSWebGLRenderingContext::JS_clearBufferfv(v8::Isolate *cx, JSCallArgs &args)
{
    return ClearBuffer<GLfloat>(cx, args, [this](GLenum b, GLint d, const GLfloat *v) {
        GL_CALL(this, ClearBufferfv(b, d, v));
    });
}

bool JSWebGLRenderingContext::JS_clearBufferiv(v8::Isolate *cx, JSCallArgs &args)
{
    return ClearBuffer<GLint>(cx, args, [this](GLenum b, GLint d, const GLint *v) {
        GL_CALL(this, ClearBufferiv(b, d, v));
    });
}

bool JSWebGLRenderingContext::JS_clearBufferuiv(v8::Isolate *cx, JSCallArgs &args)
{
    return ClearBuffer<GLuint>(cx, args, [this](GLenum b, GLint d, const GLuint *v) {
        GL_CALL(this, ClearBufferuiv(b, d, v));
    });
}

void JSWebGLRenderingContext::JS_clearBufferfi(GLenum buffer, GLint drawbuffer, double depth, GLint stencil)
{
    GL_CALL(this, ClearBufferfi(buffer, drawbuffer, static_cast<GLfloat>(depth), stencil));
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getInternalformatParameter(v8::Isolate *cx, GLenum target, GLenum internalformat, GLenum pname)
{
    if (pname != GL_SAMPLES) {
        return v8::Null(cx);
    }

    /* The counts of samples, the highest first : every power of 2 up to the maximum */
    GLint max = 0;
    GLint samples[8];
    int count = 0;

    GL_CALL(this, GetIntegerv(GL_MAX_SAMPLES, &max));
    for (GLint s = max > 8 ? 8 : max; s > 1 && count < 8; s /= 2) {
        samples[count++] = s;
    }

    v8::Local<v8::Object> obj = NewInt32Array(cx, samples, count);

    return obj.IsEmpty() ? v8::Null(cx).As<v8::Value>() : obj.As<v8::Value>();
}

void JSWebGLRenderingContext::JS_renderbufferStorageMultisample(GLenum target, GLsizei samples, GLenum internalformat, GLsizei width, GLsizei height)
{
    GL_CALL(this, RenderbufferStorageMultisample(target, samples, internalformat, width, height));
}

#endif

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getRenderbufferParameter(GLenum target, GLenum pname)
{
    v8::Isolate *cx = m_Cx;
    GLint i = 0;

    GL_CALL(this, GetRenderbufferParameteriv(target, pname, &i));

    return v8::Integer::New(cx, i);
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getFramebufferAttachmentParameter(GLenum target, GLenum attachment, GLenum pname)
{
    v8::Isolate *cx = m_Cx;
    GLint i = 0;
    GLint fbo = 0;

#ifndef NIDIUM_WEBGL_ANGLE
    /* BACK, DEPTH, STENCIL : the attachments of the framebuffer of the canvas */
    GL_CALL(this, GetIntegerv(target == GL_READ_FRAMEBUFFER ? GL_READ_FRAMEBUFFER_BINDING
                                                            : GL_DRAW_FRAMEBUFFER_BINDING, &fbo));
    if (static_cast<GLuint>(fbo) == this->getFrameBufferID()) {
        switch (attachment) {
            case NGL_BACK:
                attachment = GL_COLOR_ATTACHMENT0;
                break;
            case GL_DEPTH:
                attachment = GL_DEPTH_ATTACHMENT;
                break;
            case GL_STENCIL:
                attachment = GL_STENCIL_ATTACHMENT;
                break;
        }
    }
#endif

    GL_CALL(this, GetFramebufferAttachmentParameteriv(target, attachment, pname, &i));

    return v8::Integer::New(cx, i);
}
// }}}

// {{{ Buffers
v8::Local<v8::Value> JSWebGLRenderingContext::JS_getBufferParameter(GLenum target, GLenum pname)
{
    v8::Isolate *cx = m_Cx;
    GLint i = 0;

    GL_CALL(this, GetBufferParameteriv(target, pname, &i));

    return v8::Number::New(cx, i);
}

/* WebGL 2 : only with OpenGL so far (the context of ANGLE is a GLES 2 one) */
#ifndef NIDIUM_WEBGL_ANGLE
/* getBufferSubData(target, srcByteOffset, dstBuffer, [dstOffset, length]) */
bool JSWebGLRenderingContext::JS_getBufferSubData(v8::Isolate *cx, JSCallArgs &args)
{
    GLenum target;
    int64_t srcOffset;
    uint32_t dstOffset = 0, length = 0;
    v8::Local<v8::Object> dst;

    if (!ConvertArgs(cx, args, 3, &target, &srcOffset, &dst, &dstOffset, &length)) {
        return false;
    }

    WebGLBufferSource src;

    if (dst.IsEmpty() || !GetWebGLBufferSource(dst, &src)) {
        JSUtils::ReportError(cx, "Invalid buffer");
        return false;
    }

    size_t offset = static_cast<size_t>(dstOffset) * src.elementSize;
    size_t size   = length ? static_cast<size_t>(length) * src.elementSize
                           : (offset <= src.byteLength ? src.byteLength - offset : 0);

    if (offset + size > src.byteLength || srcOffset < 0) {
        JSUtils::ReportError(cx, "Invalid dstOffset or length");
        return false;
    }

    GL_CALL(this, GetBufferSubData(target, static_cast<GLintptr>(srcOffset), size, src.data + offset));

    return true;
}

void JSWebGLRenderingContext::JS_copyBufferSubData(GLenum readTarget, GLenum writeTarget, int64_t readOffset, int64_t writeOffset, int64_t size)
{
    GL_CALL(this, CopyBufferSubData(readTarget, writeTarget, static_cast<GLintptr>(readOffset),
                                    static_cast<GLintptr>(writeOffset), static_cast<GLsizeiptr>(size)));
}

void JSWebGLRenderingContext::setIndexedBuffer(GLenum target, GLuint index, JSWebGLBuffer *buffer)
{
    KeptObjects *kept = &m_IndexedBuffers;

    if (target == GL_TRANSFORM_FEEDBACK_BUFFER) {
        /* The ones of the transform feedback that is bound, if one is */
        v8::Local<v8::Object> obj    = this->getBound(WebGLResource::kTransformFeedback, GL_TRANSFORM_FEEDBACK);
        JSWebGLTransformFeedback *tf = obj.IsEmpty() ? nullptr : JSWebGLTransformFeedback::GetInstance(obj);

        kept = tf ? &tf->m_Kept : kept;
    }

    KeepObject(m_Cx, *kept, BoundKey(static_cast<int>(target), index), buffer);
}

void JSWebGLRenderingContext::JS_bindBufferBase(GLenum target, GLuint index, JSWebGLBuffer *buffer)
{
    /* The generic binding point too */
    if (buffer) {
        buffer->bindTo(target);
    }
    GL_CALL(this, BindBufferBase(target, index, buffer ? buffer->id() : 0));
    this->setIndexedBuffer(target, index, buffer);
}

void JSWebGLRenderingContext::JS_bindBufferRange(GLenum target, GLuint index, JSWebGLBuffer *buffer, int64_t offset, int64_t size)
{
    if (buffer) {
        buffer->bindTo(target);
    }
    GL_CALL(this, BindBufferRange(target, index, buffer ? buffer->id() : 0,
                                  static_cast<GLintptr>(offset), static_cast<GLsizeiptr>(size)));
    this->setIndexedBuffer(target, index, buffer);
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getIndexedParameter(v8::Isolate *cx, GLenum target, GLuint index)
{
    switch (target) {
        case GL_UNIFORM_BUFFER_START:
        case GL_UNIFORM_BUFFER_SIZE:
        case GL_TRANSFORM_FEEDBACK_BUFFER_START:
        case GL_TRANSFORM_FEEDBACK_BUFFER_SIZE: {
            GLint64 v = 0;
            GL_CALL(this, GetInteger64i_v(target, index, &v));
            return v8::Number::New(cx, static_cast<double>(v));
        }
        default:
            /* The buffers bound : not known (TODO) */
            return v8::Null(cx);
    }
}
// }}}

#endif

// {{{ State
void JSWebGLRenderingContext::JS_blendColor(double r, double g, double b, double a)
{
    GL_CALL(this, BlendColor(r, g, b, a));
}

void JSWebGLRenderingContext::JS_hint(GLenum target, GLenum mode)
{
#ifndef NIDIUM_WEBGL_ANGLE
    /* Not in the core profile */
    if (target == NGL_GENERATE_MIPMAP_HINT) {
        return;
    }
#endif

    GL_CALL(this, Hint(target, mode));
}

bool JSWebGLRenderingContext::JS_isEnabled(GLenum cap)
{
    GLboolean ret = GL_FALSE;

    GL_CALL_RET(this, IsEnabled(cap), ret);

    return ret != GL_FALSE;
}

void JSWebGLRenderingContext::JS_polygonOffset(double factor, double units)
{
    GL_CALL(this, PolygonOffset(factor, units));
}

void JSWebGLRenderingContext::JS_sampleCoverage(double value, bool invert)
{
    GL_CALL(this, SampleCoverage(value, invert));
}

void JSWebGLRenderingContext::JS_stencilFunc(GLenum func, GLint ref, GLuint mask)
{
    GL_CALL(this, StencilFunc(func, ref, mask));
}

void JSWebGLRenderingContext::JS_stencilFuncSeparate(GLenum face, GLenum func, GLint ref, GLuint mask)
{
    GL_CALL(this, StencilFuncSeparate(face, func, ref, mask));
}

void JSWebGLRenderingContext::JS_stencilMask(GLuint mask)
{
    GL_CALL(this, StencilMask(mask));
}

void JSWebGLRenderingContext::JS_stencilMaskSeparate(GLenum face, GLuint mask)
{
    GL_CALL(this, StencilMaskSeparate(face, mask));
}

void JSWebGLRenderingContext::JS_stencilOp(GLenum fail, GLenum zfail, GLenum zpass)
{
    GL_CALL(this, StencilOp(fail, zfail, zpass));
}

void JSWebGLRenderingContext::JS_stencilOpSeparate(GLenum face, GLenum fail, GLenum zfail, GLenum zpass)
{
    GL_CALL(this, StencilOpSeparate(face, fail, zfail, zpass));
}

bool JSWebGLRenderingContext::JSGetter_drawingBufferWidth(v8::Isolate *cx, JSRval vp)
{
    int width, height;

    this->getSize(&width, &height);
    vp.setInt32(width);

    return true;
}

bool JSWebGLRenderingContext::JSGetter_drawingBufferHeight(v8::Isolate *cx, JSRval vp)
{
    int width, height;

    this->getSize(&width, &height);
    vp.setInt32(height);

    return true;
}

bool JSWebGLRenderingContext::JSGetter_canvas(v8::Isolate *cx, JSRval vp)
{
    CanvasHandler *handler = this->getHandler();

    if (handler && handler->m_JsObj) {
        vp.setObjectOrNull(handler->m_JsObj.get(cx));
    } else {
        vp.setNull();
    }

    return true;
}

v8::Local<v8::Object> JSWebGLRenderingContext::JS_getContextAttributes(v8::Isolate *cx)
{
    v8::Local<v8::Object> obj = JSUtils::NewObject(cx);
    if (obj.IsEmpty()) {
        return {};
    }

    static const struct
    {
        const char *name;
        int value; /* -1 : antialias */
    } attributes[] = {
        { "alpha", 1 },
        { "antialias", -1 },
        { "depth", 1 },
        { "stencil", 1 },
        { "premultipliedAlpha", 1 },
        { "preserveDrawingBuffer", 1 },
        { "failIfMajorPerformanceCaveat", 0 },
        { "desynchronized", 0 },
        { "xrCompatible", 0 },
    };

    v8::Local<v8::Value> val;
    for (auto &it : attributes) {
        val = v8::Boolean::New(cx, it.value < 0 ? m_Antialias : it.value == 1);
        if (!JSUtils::SetProperty(cx, obj, it.name, val)) {
            return {};
        }
    }

    val = JSUtils::NewString(cx, "high-performance");
    if (!JSUtils::SetProperty(cx, obj, "powerPreference", val)) {
        return {};
    }

    return obj;
}

v8::Local<v8::Object> JSWebGLRenderingContext::JS_getSupportedExtensions(v8::Isolate *cx)
{
    v8::Local<v8::Object> array = JSUtils::NewArray(cx, 0);
    v8::Local<v8::Value> val;
    uint32_t n = 0;

    if (array.IsEmpty()) {
        return {};
    }

    for (const char *const *name = JSWebGLExtension::List(m_Version); *name; name++) {
        /* What the GPU may not have */
        v8::Local<v8::Object> ext = JSWebGLExtension::Create(cx, this, *name);
        if (ext.IsEmpty()) {
            continue;
        }

        val = JSUtils::NewString(cx, *name);
        if (!JSUtils::SetElement(cx, array, n++, val)) {
            return {};
        }
    }

    return array;
}
// }}}

// {{{ Programs, shaders and uniforms
void JSWebGLRenderingContext::JS_validateProgram(JSWebGLProgram &program)
{
    GL_CALL(this, ValidateProgram(program.id()));
}

v8::Local<v8::String> JSWebGLRenderingContext::JS_getShaderSource(v8::Isolate *cx, JSWebGLShader &shader)
{
    return v8::String::NewFromUtf8(cx, shader.m_Source.c_str(),
                                   v8::NewStringType::kNormal,
                                   static_cast<int>(shader.m_Source.size()))
        .FromMaybe(v8::Local<v8::String>());
}

/* The first slot of a program : the array of the shaders attached to it */
void JSWebGLRenderingContext::trackAttachedShader(JSWebGLProgram &program, JSWebGLShader &shader, bool attached)
{
    v8::Isolate *cx = m_Cx;
    /* What fails here is only dropped from the list */
    v8::TryCatch tryCatch(cx);
    v8::Local<v8::Object> programObj = program.getJSObject();
    v8::Local<v8::Object> shaderObj = shader.getJSObject();

    if (programObj.IsEmpty() || shaderObj.IsEmpty()) {
        return;
    }

    v8::Local<v8::Value> listVal = JSUtils::GetSlot(programObj, 0);
    v8::Local<v8::Object> list = JSUtils::NewArray(cx, 0);
    uint32_t n = 0;

    if (list.IsEmpty()) {
        return;
    }

    /* The shaders kept, then the new one */
    if (listVal->IsObject()) {
        v8::Local<v8::Object> previous = listVal.As<v8::Object>();
        v8::Local<v8::Value> item;
        uint32_t length = 0;

        JSUtils::GetArrayLength(cx, previous, &length);
        for (uint32_t i = 0; i < length; i++) {
            if (!JSUtils::GetElement(cx, previous, i, &item) || !item->IsObject()
                || item.As<v8::Object>() == shaderObj) {
                continue;
            }
            JSUtils::SetElement(cx, list, n++, item);
        }
    }

    if (attached) {
        v8::Local<v8::Value> item = shaderObj;
        JSUtils::SetElement(cx, list, n++, item);
    }

    JSUtils::SetSlot(programObj, 0, list);
}

v8::Local<v8::Object> JSWebGLRenderingContext::JS_getAttachedShaders(v8::Isolate *cx, JSWebGLProgram &program)
{
    v8::Local<v8::Object> programObj = program.getJSObject();
    v8::Local<v8::Value> listVal = JSUtils::GetSlot(programObj, 0);
    v8::Local<v8::Object> list = JSUtils::NewArray(cx, 0);

    if (list.IsEmpty() || !listVal->IsObject()) {
        return list;
    }

    /* A copy : the application may change it */
    v8::Local<v8::Object> attached = listVal.As<v8::Object>();
    v8::Local<v8::Value> item;
    uint32_t length = 0;

    if (!JSUtils::GetArrayLength(cx, attached, &length)) {
        return {};
    }
    for (uint32_t i = 0; i < length; i++) {
        if (!JSUtils::GetElement(cx, attached, i, &item) || !JSUtils::SetElement(cx, list, i, item)) {
            return {};
        }
    }

    return list;
}

/* The id of the resource |obj|, of the class of |type| */
static GLuint ResourceId(int type, v8::Local<v8::Object> obj)
{
    WebGLResource *res = nullptr;

    switch (type) {
        case WebGLResource::kBuffer:
            res = JSWebGLBuffer::GetInstance(obj);
            break;
        case WebGLResource::kFramebuffer:
            res = JSWebGLFramebuffer::GetInstance(obj);
            break;
        case WebGLResource::kRenderbuffer:
            res = JSWebGLRenderbuffer::GetInstance(obj);
            break;
        case WebGLResource::kTexture:
            res = JSWebGLTexture::GetInstance(obj);
            break;
        case WebGLResource::kSampler:
            res = JSWebGLSampler::GetInstance(obj);
            break;
        case WebGLResource::kTransformFeedback:
            res = JSWebGLTransformFeedback::GetInstance(obj);
            break;
        default:
            break;
    }

    return res ? res->id() : 0;
}

v8::Local<v8::Value> JSWebGLRenderingContext::boundObject(v8::Isolate *cx, int type, GLenum binding, GLenum key)
{
    GLint id = 0;

    GL_CALL(this, GetIntegerv(binding, &id));

    /* Nothing, or the framebuffer of the canvas */
    if (id <= 0 || (type == WebGLResource::kFramebuffer
                    && static_cast<GLuint>(id) == this->getFrameBufferID())) {
        return v8::Null(cx);
    }

    /* The target asked first, then any other (a buffer of a VAO, FRAMEBUFFER for DRAW_FRAMEBUFFER...) */
    v8::Local<v8::Object> val = this->getBound(type, key);
    if (!val.IsEmpty() && ResourceId(type, val) == static_cast<GLuint>(id)) {
        return val;
    }

    for (auto &bound : m_Bound) {
        if (static_cast<int>(bound.first >> 32) != type) {
            continue;
        }

        val = bound.second.get(cx);
        if (ResourceId(type, val) == static_cast<GLuint>(id)) {
            return val;
        }
    }

    return v8::Null(cx);
}

#define NGL_IS_X(NAME, CLASS, GLFN)                                          \
    bool JSWebGLRenderingContext::JS_##NAME(v8::Local<v8::Value> val)             \
    {                                                                        \
        if (!val->IsObject()) {                                               \
            return false;                                                    \
        }                                                                    \
        CLASS *res = CLASS::GetInstance(val.As<v8::Object>());                    \
        if (!res || res->id() == 0) {                                        \
            return false;                                                    \
        }                                                                    \
        GLboolean ret = GL_FALSE;                                            \
        GL_CALL_RET(this, GLFN(res->id()), ret);                             \
        return ret != GL_FALSE;                                              \
    }

NGL_IS_X(isBuffer, JSWebGLBuffer, IsBuffer)
NGL_IS_X(isFramebuffer, JSWebGLFramebuffer, IsFramebuffer)
NGL_IS_X(isProgram, JSWebGLProgram, IsProgram)
NGL_IS_X(isRenderbuffer, JSWebGLRenderbuffer, IsRenderbuffer)
NGL_IS_X(isShader, JSWebGLShader, IsShader)
NGL_IS_X(isTexture, JSWebGLTexture, IsTexture)

#ifndef NIDIUM_WEBGL_ANGLE
int32_t JSWebGLRenderingContext::JS_getFragDataLocation(v8::Isolate *cx, JSWebGLProgram &program, v8::Local<v8::String> name)
{
    GLint location = -1;
    JSAutoByteString cname(cx, name);

    GL_CALL_RET(this, GetFragDataLocation(program.id(), SHADER_MAPPED_NAME(cname.ptr()).c_str()), location);

    return location;
}

#endif

/*
    getUniform(program, location) : the type of the uniform is the one of
    the active uniform that has this location.
*/
bool JSWebGLRenderingContext::JS_getUniform(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Object> programObj, locationObj;

    if (!ConvertArgs(cx, args, 2, &programObj, &locationObj)) {
        return false;
    }

    JSWebGLProgram *program = !programObj.IsEmpty() ? JSWebGLProgram::GetInstance(programObj) : nullptr;
    JSWebGLUniformLocation *location
        = !locationObj.IsEmpty() ? JSWebGLUniformLocation::GetInstance(locationObj) : nullptr;

    if (!program || !location) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

    GLint count = 0;
    GL_CALL(this, GetProgramiv(program->id(), GL_ACTIVE_UNIFORMS, &count));

    GLenum type = 0;
    for (GLint i = 0; i < count && !type; i++) {
        char name[512];
        GLsizei length = 0;
        GLint size     = 0;
        GLenum t       = 0;

        GL_CALL(this, GetActiveUniform(program->id(), i, sizeof(name), &length, &size, &t, name));

        /* An element of an array : the first one has the name of the array */
        std::string base(name, length);
        size_t bracket = base.find('[');
        if (bracket != std::string::npos) {
            base.resize(bracket);
        }

        for (GLint e = 0; e < size; e++) {
            std::string elementName = size > 1 ? base + "[" + std::to_string(e) + "]" : base;
            GLint loc = -1;

            GL_CALL_RET(this, GetUniformLocation(program->id(), elementName.c_str()), loc);
            if (loc == location->get()) {
                type = t;
                break;
            }
        }
    }

    if (!type) {
        args.rval().setNull();
        return true;
    }

    int components = 1;
    enum { kFloat, kInt, kUint, kBool } kind = kFloat;

    switch (type) {
        case GL_FLOAT: break;
        case GL_FLOAT_VEC2: components = 2; break;
        case GL_FLOAT_VEC3: components = 3; break;
        case GL_FLOAT_VEC4: components = 4; break;
        case GL_FLOAT_MAT2: components = 4; break;
        case GL_FLOAT_MAT3: components = 9; break;
        case GL_FLOAT_MAT4: components = 16; break;
        case GL_FLOAT_MAT2x3: case GL_FLOAT_MAT3x2: components = 6; break;
        case GL_FLOAT_MAT2x4: case GL_FLOAT_MAT4x2: components = 8; break;
        case GL_FLOAT_MAT3x4: case GL_FLOAT_MAT4x3: components = 12; break;
        case GL_INT_VEC2: kind = kInt; components = 2; break;
        case GL_INT_VEC3: kind = kInt; components = 3; break;
        case GL_INT_VEC4: kind = kInt; components = 4; break;
        case GL_UNSIGNED_INT: kind = kUint; break;
        case GL_UNSIGNED_INT_VEC2: kind = kUint; components = 2; break;
        case GL_UNSIGNED_INT_VEC3: kind = kUint; components = 3; break;
        case GL_UNSIGNED_INT_VEC4: kind = kUint; components = 4; break;
        case GL_BOOL: kind = kBool; break;
        case GL_BOOL_VEC2: kind = kBool; components = 2; break;
        case GL_BOOL_VEC3: kind = kBool; components = 3; break;
        case GL_BOOL_VEC4: kind = kBool; components = 4; break;
        default:
            /* int and the samplers */
            kind = kInt;
            break;
    }

    GLfloat f[16];
    GLint iv[16];
    GLuint uv[16];

    switch (kind) {
        case kFloat:
            GL_CALL(this, GetUniformfv(program->id(), location->get(), f));
            if (components == 1) {
                args.rval().setDouble(f[0]);
                return true;
            }
            args.rval().setObjectOrNull(NewFloat32Array(cx, f, components));
            return !args.rval().get()->IsNull();
        case kInt:
            GL_CALL(this, GetUniformiv(program->id(), location->get(), iv));
            if (components == 1) {
                args.rval().setInt32(iv[0]);
                return true;
            }
            args.rval().setObjectOrNull(NewInt32Array(cx, iv, components));
            return !args.rval().get()->IsNull();
        case kUint:
#ifdef NIDIUM_WEBGL_ANGLE
            /* No unsigned uniforms in GLES 2 */
            return true;
#else
            GL_CALL(this, GetUniformuiv(program->id(), location->get(), uv));
            if (components == 1) {
                args.rval().setNumber(uv[0]);
                return true;
            }
            args.rval().setObjectOrNull(NewUint32Array(cx, uv, components));
            return !args.rval().get()->IsNull();
#endif
        case kBool: {
            GL_CALL(this, GetUniformiv(program->id(), location->get(), iv));
            if (components == 1) {
                args.rval().setBoolean(iv[0] != 0);
                return true;
            }
            v8::Local<v8::Object> array = JSUtils::NewArray(cx, components);
            if (array.IsEmpty()) {
                return false;
            }
            for (int i = 0; i < components; i++) {
                v8::Local<v8::Value> b = v8::Boolean::New(cx, iv[i] != 0);
                if (!JSUtils::SetElement(cx, array, i, b)) {
                    return false;
                }
            }
            args.rval().setObject(array);
            return true;
        }
    }

    return true;
}

/* WebGL 2 : only with OpenGL so far (the context of ANGLE is a GLES 2 one) */
#ifndef NIDIUM_WEBGL_ANGLE
bool JSWebGLRenderingContext::JS_getUniformIndices(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Object> programObj;
    v8::Local<v8::Value> names;

    if (!ConvertArgs(cx, args, 2, &programObj, &names)) {
        return false;
    }

    JSWebGLProgram *program = !programObj.IsEmpty() ? JSWebGLProgram::GetInstance(programObj) : nullptr;
    if (!program) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

    std::vector<std::string> mapped;
    if (!GetMappedNames(cx, names, mapped)) {
        return false;
    }

    std::vector<const char *> cnames;
    for (auto &name : mapped) {
        cnames.push_back(name.c_str());
    }

    std::vector<GLuint> indices(mapped.size(), GL_INVALID_INDEX);
    if (!mapped.empty()) {
        GL_CALL(this, GetUniformIndices(program->id(), static_cast<GLsizei>(cnames.size()),
                                        cnames.data(), indices.data()));
    }

#ifndef NIDIUM_WEBGL_ANGLE
    /*
        "Block.member" : a member of a uniform block, whose name has another
        prefix ("_bBlock._umember"), or a member of a struct ("_us._umember")
    */
    for (size_t i = 0; i < mapped.size(); i++) {
        size_t dot = mapped[i].find('.');

        if (indices[i] != GL_INVALID_INDEX || dot == std::string::npos
            || mapped[i].compare(0, 2, Graphics::kShaderNamePrefix) != 0) {
            continue;
        }

        std::string blockName = Graphics::kShaderBlockPrefix + mapped[i].substr(2);
        const char *cname = blockName.c_str();

        GL_CALL(this, GetUniformIndices(program->id(), 1, &cname, &indices[i]));
    }
#endif

    v8::Local<v8::Object> array = JSUtils::NewArray(cx, indices.size());
    if (array.IsEmpty()) {
        return false;
    }
    for (size_t i = 0; i < indices.size(); i++) {
        v8::Local<v8::Value> v = v8::Number::New(cx, indices[i]);
        if (!JSUtils::SetElement(cx, array, i, v)) {
            return false;
        }
    }

    args.rval().setObject(array);

    return true;
}

bool JSWebGLRenderingContext::JS_getActiveUniforms(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Object> programObj;
    v8::Local<v8::Value> indicesVal;
    GLenum pname;

    if (!ConvertArgs(cx, args, 3, &programObj, &indicesVal, &pname)) {
        return false;
    }

    JSWebGLProgram *program = !programObj.IsEmpty() ? JSWebGLProgram::GetInstance(programObj) : nullptr;
    if (!program) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

    std::vector<GLuint> indices;
    if (!GetUintList(cx, indicesVal, indices)) {
        return false;
    }

    std::vector<GLint> values(indices.size(), 0);
    if (!indices.empty()) {
        GL_CALL(this, GetActiveUniformsiv(program->id(), static_cast<GLsizei>(indices.size()),
                                          indices.data(), pname, values.data()));
    }

    v8::Local<v8::Object> array = JSUtils::NewArray(cx, values.size());
    if (array.IsEmpty()) {
        return false;
    }
    for (size_t i = 0; i < values.size(); i++) {
        v8::Local<v8::Value> v;
        if (pname == GL_UNIFORM_IS_ROW_MAJOR) {
            v = v8::Boolean::New(cx, values[i] != 0);
        } else if (pname == GL_UNIFORM_TYPE) {
            v = v8::Number::New(cx, static_cast<uint32_t>(values[i]));
        } else {
            v = v8::Integer::New(cx, values[i]);
        }
        if (!JSUtils::SetElement(cx, array, i, v)) {
            return false;
        }
    }

    args.rval().setObject(array);

    return true;
}

uint32_t JSWebGLRenderingContext::JS_getUniformBlockIndex(v8::Isolate *cx, JSWebGLProgram &program, v8::Local<v8::String> name)
{
    GLuint index = GL_INVALID_INDEX;
    JSAutoByteString cname(cx, name);

    GL_CALL_RET(this, GetUniformBlockIndex(program.id(), SHADER_MAPPED_BLOCK_NAME(cname.ptr()).c_str()), index);

    return index;
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getActiveUniformBlockParameter(v8::Isolate *cx, JSWebGLProgram &program, GLuint index, GLenum pname)
{
    switch (pname) {
        case GL_UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES: {
            GLint count = 0;
            GL_CALL(this, GetActiveUniformBlockiv(program.id(), index, GL_UNIFORM_BLOCK_ACTIVE_UNIFORMS, &count));

            std::vector<GLint> indices(count > 0 ? count : 0);
            if (count > 0) {
                GL_CALL(this, GetActiveUniformBlockiv(program.id(), index, pname, indices.data()));
            }

            v8::Local<v8::Object> obj = NewUint32Array(cx, reinterpret_cast<GLuint *>(indices.data()), indices.size());
            return obj.IsEmpty() ? v8::Null(cx).As<v8::Value>() : obj.As<v8::Value>();
        }
        case GL_UNIFORM_BLOCK_REFERENCED_BY_VERTEX_SHADER:
        case GL_UNIFORM_BLOCK_REFERENCED_BY_FRAGMENT_SHADER: {
            GLint b = 0;
            GL_CALL(this, GetActiveUniformBlockiv(program.id(), index, pname, &b));
            return v8::Boolean::New(cx, b != 0);
        }
        default: {
            GLint i = 0;
            GL_CALL(this, GetActiveUniformBlockiv(program.id(), index, pname, &i));
            return v8::Integer::New(cx, i);
        }
    }
}

v8::Local<v8::String> JSWebGLRenderingContext::JS_getActiveUniformBlockName(v8::Isolate *cx, JSWebGLProgram &program, GLuint index)
{
    char name[512];
    GLsizei length = 0;

    name[0] = '\0';
    GL_CALL(this, GetActiveUniformBlockName(program.id(), index, sizeof(name), &length, name));

    return JSUtils::NewString(cx, SHADER_ORIGINAL_NAME(name).c_str());
}

void JSWebGLRenderingContext::JS_uniformBlockBinding(JSWebGLProgram &program, GLuint index, GLuint binding)
{
    GL_CALL(this, UniformBlockBinding(program.id(), index, binding));
}
// }}}

#endif

// {{{ Vertex attributes, drawing
v8::Local<v8::Value> JSWebGLRenderingContext::JS_getVertexAttrib(v8::Isolate *cx, GLuint index, GLenum pname)
{
    switch (pname) {
        case NGL_CURRENT_VERTEX_ATTRIB: {
            GLfloat f[4] = { 0, 0, 0, 1 };
            GL_CALL(this, GetVertexAttribfv(index, pname, f));
            v8::Local<v8::Object> obj = NewFloat32Array(cx, f, 4);
            return obj.IsEmpty() ? v8::Null(cx).As<v8::Value>() : obj.As<v8::Value>();
        }
        case NGL_VERTEX_ATTRIB_ARRAY_ENABLED:
        case NGL_VERTEX_ATTRIB_ARRAY_NORMALIZED:
        case GL_VERTEX_ATTRIB_ARRAY_INTEGER: {
            GLint i = 0;
            GL_CALL(this, GetVertexAttribiv(index, pname, &i));
            return v8::Boolean::New(cx, i != 0);
        }
        case NGL_VERTEX_ATTRIB_ARRAY_BUFFER_BINDING: {
            /* The one the vertex array keeps (attribPointer()) */
            WebGLVertexArrayState &state = this->arrayState();

            if (index >= state.buffers.size()) {
                this->generateError(NGL_INVALID_VALUE,
                                    "the index of an attribute");
                return v8::Null(cx);
            }

            v8::Local<v8::Object> buffer = state.buffers[index].get(cx);

            return buffer.IsEmpty() ? v8::Null(cx).As<v8::Value>()
                                    : buffer.As<v8::Value>();
        }
        default: {
            GLint i = 0;
            GL_CALL(this, GetVertexAttribiv(index, pname, &i));
            return v8::Number::New(cx, i);
        }
    }
}

double JSWebGLRenderingContext::JS_getVertexAttribOffset(GLuint index, GLenum pname)
{
    void *ptr = nullptr;

    GL_CALL(this, GetVertexAttribPointerv(index, pname, &ptr));

    return static_cast<double>(reinterpret_cast<uintptr_t>(ptr));
}

/* WebGL 2 : only with OpenGL so far (the context of ANGLE is a GLES 2 one) */
#ifndef NIDIUM_WEBGL_ANGLE
void JSWebGLRenderingContext::JS_vertexAttribI4i(GLuint index, GLint x, GLint y, GLint z, GLint w)
{
    GL_CALL(this, VertexAttribI4i(index, x, y, z, w));
}

void JSWebGLRenderingContext::JS_vertexAttribI4ui(GLuint index, GLuint x, GLuint y, GLuint z, GLuint w)
{
    GL_CALL(this, VertexAttribI4ui(index, x, y, z, w));
}

void JSWebGLRenderingContext::JS_vertexAttribIPointer(GLuint index, GLint size, GLenum type, GLsizei stride, int64_t offset)
{
    if (!this->attribPointer(m_Cx, index, size, type, stride, offset, true)) {
        return;
    }

    GL_CALL(this, VertexAttribIPointer(index, size, type, stride,
                                       reinterpret_cast<void *>(static_cast<intptr_t>(offset))));
}

void JSWebGLRenderingContext::JS_vertexAttribDivisor(GLuint index, GLuint divisor)
{
    GL_CALL(this, VertexAttribDivisor(index, divisor));
}

void JSWebGLRenderingContext::JS_drawArraysInstanced(GLenum mode, GLint first, GLsizei count, GLsizei instances)
{
    if (!this->canDraw(false) || !this->feedbackTakes(mode, count, instances)) {
        return;
    }

    GL_CALL(this, DrawArraysInstanced(mode, first, count, instances));
}

void JSWebGLRenderingContext::JS_drawElementsInstanced(GLenum mode, GLsizei count, GLenum type, int64_t offset, GLsizei instances)
{
    if (!this->canDraw(true)) {
        return;
    }

    if (offset < 0) {
        this->generateError(NGL_INVALID_VALUE, "a negative offset");
        return;
    }

    GL_CALL(this, DrawElementsInstanced(mode, count, type,
                                        reinterpret_cast<void *>(static_cast<intptr_t>(offset)),
                                        instances));
}

void JSWebGLRenderingContext::JS_drawRangeElements(GLenum mode, GLuint start, GLuint end, GLsizei count, GLenum type, int64_t offset)
{
    if (!this->canDraw(true)) {
        return;
    }

    if (offset < 0) {
        this->generateError(NGL_INVALID_VALUE, "a negative offset");
        return;
    }

    GL_CALL(this, DrawRangeElements(mode, start, end, count, type,
                                    reinterpret_cast<void *>(static_cast<intptr_t>(offset))));
}

v8::Local<v8::Object> JSWebGLRenderingContext::JS_createVertexArray(v8::Isolate *cx)
{
    GLuint vao = 0;

    GL_CALL(this, GenVertexArrays(1, &vao));

    return JSWebGLVertexArrayObject::CreateObject(cx, new JSWebGLVertexArrayObject(vao, this));
}

JSWebGLVertexArrayObject::~JSWebGLVertexArrayObject()
{
    /* Its context, if it's still there, isn't told by release() that it was the one bound */
    if (m_WebGLCtx && m_WebGLCtx->m_VertexArray == this) {
        m_WebGLCtx->m_VertexArray = nullptr;
    }
}

void JSWebGLRenderingContext::JS_bindVertexArray(v8::Isolate *cx, JSWebGLVertexArrayObject *vao)
{
    if (vao && vao->m_WebGLCtx != this) {
        /* Deleted (OpenGL would bind none : nothing can be drawn then) or of another context */
        this->generateError(
            NGL_INVALID_OPERATION,
            "a vertex array that was deleted, or of another context");
        return;
    }

    if (!vao) {
        v8::Local<v8::Object> thisobj = this->getJSObject();
        WebGLResource::Unbind(thisobj, WebGLResource::kVertexArray);

        /* The one of the context (see Canvas3DContext::getDefaultVertexArray()) */
        GL_CALL(this, BindVertexArray(this->getDefaultVertexArray()));
    } else {
        vao->bind();
        vao->m_Used = true;
        GL_CALL(this, BindVertexArray(vao->id()));
    }

    m_VertexArray = vao;

    /* The buffer of the indices is the one of the vertex array */
    this->setBound(WebGLResource::kBuffer, NGL_ELEMENT_ARRAY_BUFFER,
                   this->arrayState().elements.get(cx));
}

void JSWebGLRenderingContext::JS_deleteVertexArray(v8::Isolate *cx, JSWebGLVertexArrayObject *vao)
{
    if (!vao) {
        return;
    }

    /* OpenGL would bind 0, which can't be drawn with */
    v8::Local<v8::Object> thisobj = this->getJSObject();
    v8::Local<v8::Value> bound = JSUtils::GetSlot(thisobj, WebGLResource::kVertexArray);
    if (bound->IsObject() && bound.As<v8::Object>() == vao->getJSObject()) {
        this->JS_bindVertexArray(cx, nullptr);
    }

    vao->release();
}

bool JSWebGLRenderingContext::JS_isVertexArray(JSWebGLVertexArrayObject *vao)
{
    return vao && vao->id() != 0 && vao->m_Used;
}
// }}}

// {{{ Queries
/*
    What OpenGL would do instead of refusing is refused here, as for the
    rest of this binding, and what WebGL 2 says of queries that OpenGL
    doesn't is done here :

    - A query keeps the target it was first used with, and isn't one before
      (isQuery()). OpenGL ES says so ; the driver of NVIDIA lets a timer
      become a timestamp.
    - A call that is refused changes nothing : the query that runs stays the
      current one (it was replaced by the one of a beginQuery() that failed).
    - A query of another context is refused (deleteQuery() deleted it).
    - A query that runs and is deleted is ended first : OpenGL keeps it
      running under a name that is nobody's, and the next one can't begin.
    - The result of a query never comes in the turn of the loop it ended in,
      and what a turn is answered doesn't change : who waits for it in a loop
      waits whatever the driver does. Same rule as the binding of ANGLE
      (WebGL::Turn() in JSWebGL2.cpp), and the same for a sync object, which
      isn't signaled in the turn it was made in.
*/
static uint64_t g_LoopTurn  = 1;
static bool g_LoopTurnTimer = false;

static int NextLoopTurn(void *arg)
{
    g_LoopTurn++;
    g_LoopTurnTimer = false;

    return 0;
}

/* A timer : it runs once what runs now has returned to the loop */
static uint64_t LoopTurn()
{
    if (!g_LoopTurnTimer) {
        g_LoopTurnTimer = true;
        NL_timer_create(NidiumJS::GetNet(), 0, NextLoopTurn, nullptr);
    }

    return g_LoopTurn;
}

/*
    The timestamps of OpenGL are nanoseconds from an origin the driver chooses :
    1970 for the one of NVIDIA, so numbers around 1.8e18, where a double (what
    JS gets) only tells 256 ns apart. The ones given to JS start a second
    before the first one the process asked for : integers JS has exactly for
    104 days, and never zero. WebGL says nothing of the origin.
*/
static GLint64 g_TimestampBase = 0;
static bool g_HasTimestampBase = false;

static GLint64 TimestampBase(JSWebGLRenderingContext *ctx)
{
    if (!g_HasTimestampBase) {
        GLint64 now = 0;

        GL_CALL(ctx, GetInteger64v(GL_TIMESTAMP, &now));

        g_TimestampBase    = now - 1000000000;
        g_HasTimestampBase = true;
    }

    return g_TimestampBase;
}

static double TimestampForJS(JSWebGLRenderingContext *ctx, GLint64 timestamp)
{
    return static_cast<double>(timestamp - TimestampBase(ctx));
}

/* The targets a query is begun for : the ones of WebGL 2, and the timer of the extension */
static bool IsQueryTarget(GLenum target)
{
    return target == GL_ANY_SAMPLES_PASSED
           || target == GL_ANY_SAMPLES_PASSED_CONSERVATIVE
           || target == GL_TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN
           || target == NGL_TIME_ELAPSED_EXT;
}

/* The conservative test is a GLES 3 one (OpenGL 4.3) : the exact one is also valid */
static GLenum QueryTarget(GLenum target)
{
    return target == GL_ANY_SAMPLES_PASSED_CONSERVATIVE ? GL_ANY_SAMPLES_PASSED : target;
}

/* The two occlusion targets are one for OpenGL, and OpenGL ES has one of them at a time */
static bool QueryRunsFor(const JSWebGLRenderingContext *ctx, GLenum target)
{
    if (target == GL_ANY_SAMPLES_PASSED
        || target == GL_ANY_SAMPLES_PASSED_CONSERVATIVE) {
        return !ctx->getBound(WebGLResource::kQuery, GL_ANY_SAMPLES_PASSED)
                    .IsEmpty()
               || !ctx->getBound(WebGLResource::kQuery,
                                 GL_ANY_SAMPLES_PASSED_CONSERVATIVE)
                       .IsEmpty();
    }

    return !ctx->getBound(WebGLResource::kQuery, target).IsEmpty();
}

v8::Local<v8::Object> JSWebGLRenderingContext::JS_createQuery(v8::Isolate *cx)
{
    GLuint query = 0;

    GL_CALL(this, GenQueries(1, &query));

    return JSWebGLQuery::CreateObject(cx, new JSWebGLQuery(query, this));
}

void JSWebGLRenderingContext::JS_deleteQuery(JSWebGLQuery *query)
{
    /* Null, or deleted already : nothing */
    if (!query || !query->m_WebGLCtx) {
        return;
    }

    if (query->m_WebGLCtx != this) {
        this->generateError(NGL_INVALID_OPERATION,
                            "deleteQuery: a query of another context");
        return;
    }

    if (query->m_Active) {
        GL_CALL(this, EndQuery(QueryTarget(query->m_Target)));
        query->m_Active = false;
    }

    query->unbind();
    query->release();
}

bool JSWebGLRenderingContext::JS_isQuery(JSWebGLQuery *query)
{
    return query && query->id() != 0 && query->m_WebGLCtx == this
           && query->m_Target != NGL_NONE;
}

void JSWebGLRenderingContext::JS_beginQuery(GLenum target, JSWebGLQuery &query)
{
    if (!IsQueryTarget(target)) {
        this->generateError(NGL_INVALID_ENUM,
                            "beginQuery: not a target of a query");
        return;
    }

    if (query.m_WebGLCtx != this) {
        this->generateError(
            NGL_INVALID_OPERATION,
            "beginQuery: a query that was deleted, or of another context");
        return;
    }

    if (query.m_Target != NGL_NONE && query.m_Target != target) {
        this->generateError(
            NGL_INVALID_OPERATION,
            "beginQuery: a query keeps the target it was first used with");
        return;
    }

    if (QueryRunsFor(this, target)) {
        this->generateError(NGL_INVALID_OPERATION,
                            "beginQuery: a query already runs for this target");
        return;
    }

    query.bindTo(target);
    query.m_Active    = true;
    query.m_Available = false;
    query.m_AskedTurn = 0;

    GL_CALL(this, BeginQuery(QueryTarget(target), query.id()));
}

void JSWebGLRenderingContext::JS_endQuery(GLenum target)
{
    if (!IsQueryTarget(target)) {
        this->generateError(NGL_INVALID_ENUM,
                            "endQuery: not a target of a query");
        return;
    }

    v8::Local<v8::Object> bound = this->getBound(WebGLResource::kQuery, target);

    if (bound.IsEmpty()) {
        this->generateError(NGL_INVALID_OPERATION,
                            "endQuery: no query runs for this target");
        return;
    }

    if (JSWebGLQuery *query = JSWebGLQuery::GetInstance(bound)) {
        query->m_Active  = false;
        query->m_IsBound = false;
        query->m_EndTurn = LoopTurn();
    }

    this->setBound(WebGLResource::kQuery, target, v8::Local<v8::Object>());
    GL_CALL(this, EndQuery(QueryTarget(target)));
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getQuery(v8::Isolate *cx, GLenum target, GLenum pname)
{
    if (pname == NGL_QUERY_COUNTER_BITS_EXT) {
        GLint bits = 0;
        GL_CALL(this, GetQueryiv(target == NGL_TIMESTAMP_EXT ? GL_TIMESTAMP : target, pname, &bits));
        return v8::Integer::New(cx, bits);
    }

    if (pname != GL_CURRENT_QUERY) {
        this->generateError(NGL_INVALID_ENUM, "getQuery: not a parameter");
        return v8::Null(cx);
    }

    /* The one begun on |target|. A counter ends at once : a timestamp is never the current query */
    v8::Local<v8::Object> query = this->getBound(WebGLResource::kQuery, target);

    return JSUtils::ObjectOrNullValue(cx, query);
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getQueryParameter(JSWebGLQuery &query, GLenum pname)
{
    v8::Isolate *cx = m_Cx;

    if (query.m_WebGLCtx != this) {
        this->generateError(NGL_INVALID_OPERATION,
                            "getQueryParameter: a query that was deleted, or "
                            "of another context");
        return v8::Null(cx);
    }

    if (query.m_Target == NGL_NONE || query.m_Active) {
        this->generateError(
            NGL_INVALID_OPERATION,
            "getQueryParameter: a query that runs, or that never ran");
        return v8::Null(cx);
    }

    if (pname != GL_QUERY_RESULT && pname != GL_QUERY_RESULT_AVAILABLE) {
        this->generateError(NGL_INVALID_ENUM,
                            "getQueryParameter: not a parameter");
        return v8::Null(cx);
    }

    const uint64_t turn = LoopTurn();

    if (!query.m_Available && query.m_AskedTurn != turn) {
        query.m_AskedTurn = turn;

        if (query.m_EndTurn != turn) {
            GLuint available = 0;

            GL_CALL(this,
                    GetQueryObjectuiv(query.id(), GL_QUERY_RESULT_AVAILABLE,
                                      &available));
            query.m_Available = available != 0;
        }
    }

    if (pname == GL_QUERY_RESULT_AVAILABLE) {
        return v8::Boolean::New(cx, query.m_Available);
    }

    /* 64 bits : the nanoseconds of a timer. Nothing (0, false) until it's there : OpenGL would wait for it */
    GLuint64 result = 0;

    if (query.m_Available) {
        GL_CALL(this,
                GetQueryObjectui64v(query.id(), GL_QUERY_RESULT, &result));
    }

    /* A number for every target, as WebGL 2 says (GLuint) : 0 or 1 for the samples that passed */
    if (query.m_Target == GL_ANY_SAMPLES_PASSED
        || query.m_Target == GL_ANY_SAMPLES_PASSED_CONSERVATIVE) {
        return v8::Integer::New(cx, result != 0 ? 1 : 0);
    }

    if (query.m_Target == NGL_TIMESTAMP_EXT && query.m_Available) {
        return v8::Number::New(
            cx, TimestampForJS(this, static_cast<GLint64>(result)));
    }

    return v8::Number::New(cx, static_cast<double>(result));
}

void JSWebGLRenderingContext::JS_queryCounter(JSWebGLQuery &query, GLenum target)
{
    if (target != NGL_TIMESTAMP_EXT) {
        this->generateError(NGL_INVALID_ENUM,
                            "queryCounterEXT: not TIMESTAMP_EXT");
        return;
    }

    if (query.m_WebGLCtx != this) {
        this->generateError(
            NGL_INVALID_OPERATION,
            "queryCounterEXT: a query that was deleted, or of another context");
        return;
    }

    if (query.m_Target != NGL_NONE && query.m_Target != NGL_TIMESTAMP_EXT) {
        this->generateError(
            NGL_INVALID_OPERATION,
            "queryCounterEXT: a query keeps the target it was first used with");
        return;
    }

    /* The origin of the timestamps given to JS is before any of them */
    TimestampBase(this);

    query.m_Target    = NGL_TIMESTAMP_EXT;
    query.m_Available = false;
    query.m_AskedTurn = 0;
    query.m_EndTurn   = LoopTurn();

    GL_CALL(this, QueryCounter(query.id(), GL_TIMESTAMP));
    /*
        Sent at once : the counters of one batch of commands get the time of
        the batch, more or less (the clock of the driver of NVIDIA ticks every
        1024 ns : two counters around a clear had the same time 4 times out
        of 10, where WebGL wants the second one later). Flushed, they are 15 us
        apart at least.
    */
    GL_CALL(this, Flush());
}
// }}}

// {{{ Samplers
v8::Local<v8::Object> JSWebGLRenderingContext::JS_createSampler(v8::Isolate *cx)
{
    GLuint sampler = 0;

    GL_CALL(this, GenSamplers(1, &sampler));

    return JSWebGLSampler::CreateObject(cx, new JSWebGLSampler(sampler, this));
}

void JSWebGLRenderingContext::JS_deleteSampler(JSWebGLSampler *sampler)
{
    if (sampler) {
        sampler->release();
    }
}

bool JSWebGLRenderingContext::JS_isSampler(JSWebGLSampler *sampler)
{
    return sampler && sampler->id() != 0;
}

void JSWebGLRenderingContext::JS_bindSampler(GLuint unit, JSWebGLSampler *sampler)
{
    if (sampler) {
        /* The key is the unit + 1 : 0 is no target */
        sampler->bindTo(unit + 1);
    } else {
        this->setBound(WebGLResource::kSampler, unit + 1, v8::Local<v8::Object>());
    }
    GL_CALL(this, BindSampler(unit, sampler ? sampler->id() : 0));
}

void JSWebGLRenderingContext::JS_samplerParameteri(JSWebGLSampler &sampler, GLenum pname, GLint param)
{
    GL_CALL(this, SamplerParameteri(sampler.id(), pname, param));
}

void JSWebGLRenderingContext::JS_samplerParameterf(JSWebGLSampler &sampler, GLenum pname, double param)
{
    GL_CALL(this, SamplerParameterf(sampler.id(), pname, static_cast<GLfloat>(param)));
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getSamplerParameter(JSWebGLSampler &sampler, GLenum pname)
{
    v8::Isolate *cx = m_Cx;
    if (pname == GL_TEXTURE_MIN_LOD || pname == GL_TEXTURE_MAX_LOD
        || pname == NGL_TEXTURE_MAX_ANISOTROPY_EXT) {
        GLfloat f = 0;
        GL_CALL(this, GetSamplerParameterfv(sampler.id(), pname, &f));
        return v8::Number::New(cx, f);
    }

    GLint i = 0;
    GL_CALL(this, GetSamplerParameteriv(sampler.id(), pname, &i));

    return v8::Number::New(cx, i);
}
// }}}

#endif

// {{{ Sync objects
JSWebGLSync::~JSWebGLSync()
{
    this->release();
}

void JSWebGLSync::release()
{
    if (!m_WebGLCtx) {
        return;
    }

    m_WebGLCtx->m_Syncs.erase(this);

#ifndef NIDIUM_WEBGL_ANGLE
    if (m_Sync) {
        GL_CALL(m_WebGLCtx, DeleteSync(static_cast<GLsync>(m_Sync)));
    }
#endif
    m_Sync     = nullptr;
    m_WebGLCtx = nullptr;
}

/* WebGL 2 : only with OpenGL so far (the context of ANGLE is a GLES 2 one) */
#ifndef NIDIUM_WEBGL_ANGLE
v8::Local<v8::Object> JSWebGLRenderingContext::JS_fenceSync(v8::Isolate *cx, GLenum condition, GLbitfield flags)
{
    GLsync sync = nullptr;

    GL_CALL_RET(this, FenceSync(condition, flags), sync);

    /*
        Not flushed : an application counts on what it draws around a fence
        being sent as one batch. It gets to the GPU when the context of the
        window is used again, at the latest.
    */
    JSWebGLSync *object = new JSWebGLSync(sync, this);

    object->m_Turn = LoopTurn();

    return JSWebGLSync::CreateObject(cx, object);
}

bool JSWebGLRenderingContext::JS_isSync(JSWebGLSync *sync)
{
    return sync && sync->m_Sync;
}

void JSWebGLRenderingContext::JS_deleteSync(JSWebGLSync *sync)
{
    if (sync) {
        sync->release();
    }
}

/*
    WebGL never waits : MAX_CLIENT_WAIT_TIMEOUT_WEBGL is 0. A sync object
    isn't signaled in the turn of the loop it was made in, whatever the GPU
    did meanwhile (see the queries).
*/
uint32_t JSWebGLRenderingContext::JS_clientWaitSync(JSWebGLSync &sync, GLbitfield flags, double timeout)
{
    GLenum ret = GL_WAIT_FAILED;

    if (timeout > 0) {
        this->generateError(NGL_INVALID_OPERATION,
                            "clientWaitSync: the timeout is more than "
                            "MAX_CLIENT_WAIT_TIMEOUT_WEBGL");
        return GL_WAIT_FAILED;
    }

    if (sync.m_Sync) {
        GL_CALL_RET(this, ClientWaitSync(static_cast<GLsync>(sync.m_Sync), flags, 0), ret);
    }

    if (ret == GL_ALREADY_SIGNALED || ret == GL_CONDITION_SATISFIED) {
        if (!sync.m_Signaled && sync.m_Turn == LoopTurn()) {
            return GL_TIMEOUT_EXPIRED;
        }

        sync.m_Signaled = true;
    }

    return ret;
}

void JSWebGLRenderingContext::JS_waitSync(JSWebGLSync &sync, GLbitfield flags, double timeout)
{
    if (sync.m_Sync) {
        GL_CALL(this, WaitSync(static_cast<GLsync>(sync.m_Sync), 0, GL_TIMEOUT_IGNORED));
    }
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getSyncParameter(JSWebGLSync &sync, GLenum pname)
{
    v8::Isolate *cx = m_Cx;
    GLint value = 0;
    GLsizei length = 0;

    if (!sync.m_Sync) {
        return v8::Null(cx);
    }

    GL_CALL(this, GetSynciv(static_cast<GLsync>(sync.m_Sync), pname, 1, &length, &value));

    if (pname == GL_SYNC_STATUS && value == GL_SIGNALED) {
        if (!sync.m_Signaled && sync.m_Turn == LoopTurn()) {
            value = GL_UNSIGNALED;
        } else {
            sync.m_Signaled = true;
        }
    }

    return v8::Number::New(cx, static_cast<uint32_t>(value));
}
// }}}

// {{{ Transform feedback
v8::Local<v8::Object> JSWebGLRenderingContext::JS_createTransformFeedback(v8::Isolate *cx)
{
    GLuint tf = 0;

    GL_CALL(this, GenTransformFeedbacks(1, &tf));

    return JSWebGLTransformFeedback::CreateObject(cx, new JSWebGLTransformFeedback(tf, this));
}

void JSWebGLRenderingContext::JS_deleteTransformFeedback(JSWebGLTransformFeedback *tf)
{
    if (tf && m_Feedbacks.count(tf->id())) {
        this->generateError(NGL_INVALID_OPERATION,
                            "a transform feedback that records isn't deleted");
        return;
    }

    if (tf) {
        tf->release();
    }
}

bool JSWebGLRenderingContext::JS_isTransformFeedback(JSWebGLTransformFeedback *tf)
{
    return tf && tf->id() != 0;
}

void JSWebGLRenderingContext::JS_bindTransformFeedback(GLenum target, JSWebGLTransformFeedback *tf)
{
    if (tf) {
        tf->bindTo(target);
    } else {
        this->setBound(WebGLResource::kTransformFeedback, target, v8::Local<v8::Object>());
    }
    GL_CALL(this, BindTransformFeedback(target, tf ? tf->id() : 0));
}

/* The number of values of 4 bytes a varying of this type records */
static uint64_t FeedbackComponents(GLenum type)
{
    switch (type) {
        case GL_FLOAT_VEC2:
        case GL_INT_VEC2:
        case GL_UNSIGNED_INT_VEC2:
            return 2;
        case GL_FLOAT_VEC3:
        case GL_INT_VEC3:
        case GL_UNSIGNED_INT_VEC3:
            return 3;
        case GL_FLOAT_VEC4:
        case GL_INT_VEC4:
        case GL_UNSIGNED_INT_VEC4:
        case GL_FLOAT_MAT2:
            return 4;
        case GL_FLOAT_MAT2x3:
        case GL_FLOAT_MAT3x2:
            return 6;
        case GL_FLOAT_MAT2x4:
        case GL_FLOAT_MAT4x2:
            return 8;
        case GL_FLOAT_MAT3:
            return 9;
        case GL_FLOAT_MAT3x4:
        case GL_FLOAT_MAT4x3:
            return 12;
        case GL_FLOAT_MAT4:
            return 16;
        default:
            return 1;
    }
}

uint64_t JSWebGLRenderingContext::feedbackRoom()
{
    GLint program = 0, mode = 0, varyings = 0;

    GL_CALL(this, GetIntegerv(GL_CURRENT_PROGRAM, &program));
    if (!program) {
        return 0;
    }

    GL_CALL(this,
            GetProgramiv(program, GL_TRANSFORM_FEEDBACK_BUFFER_MODE, &mode));
    GL_CALL(this,
            GetProgramiv(program, GL_TRANSFORM_FEEDBACK_VARYINGS, &varyings));

    /* The bytes the buffer bound at an index has, from where it's bound */
    auto bytesAt = [this](GLuint index) -> uint64_t {
        GLint buffer = 0, previous = 0;
        GLint64 start = 0, size = 0, whole = 0;

        GL_CALL(this, GetIntegeri_v(GL_TRANSFORM_FEEDBACK_BUFFER_BINDING, index,
                                    &buffer));
        if (!buffer) {
            return 0;
        }

        GL_CALL(this, GetInteger64i_v(GL_TRANSFORM_FEEDBACK_BUFFER_START, index,
                                      &start));
        GL_CALL(this, GetInteger64i_v(GL_TRANSFORM_FEEDBACK_BUFFER_SIZE, index,
                                      &size));

        /* The binding of a target has the name of the target */
        GL_CALL(this, GetIntegerv(GL_COPY_WRITE_BUFFER, &previous));
        GL_CALL(this, BindBuffer(GL_COPY_WRITE_BUFFER, buffer));
        GL_CALL(this, GetBufferParameteri64v(GL_COPY_WRITE_BUFFER,
                                             GL_BUFFER_SIZE, &whole));
        GL_CALL(this, BindBuffer(GL_COPY_WRITE_BUFFER, previous));

        if (start < 0 || start >= whole) {
            return 0;
        }

        /* bindBufferBase() : the whole buffer */
        return static_cast<uint64_t>(size > 0 ? std::min(size, whole - start)
                                              : whole - start);
    };

    uint64_t room = UINT64_MAX, interleaved = 0;

    for (GLint i = 0; i < varyings; i++) {
        char name[256];
        GLsizei length = 0, size = 0;
        GLenum type = 0;

        GL_CALL(this, GetTransformFeedbackVarying(program, i, sizeof(name),
                                                  &length, &size, &type, name));

        uint64_t bytes = static_cast<uint64_t>(std::max<GLsizei>(size, 1))
                         * FeedbackComponents(type) * 4;

        if (mode == GL_SEPARATE_ATTRIBS) {
            room = std::min(room, bytesAt(i) / bytes);
        } else {
            interleaved += bytes;
        }
    }

    if (mode != GL_SEPARATE_ATTRIBS && interleaved) {
        room = bytesAt(0) / interleaved;
    }

    return room == UINT64_MAX ? 0 : room;
}

void JSWebGLRenderingContext::JS_beginTransformFeedback(GLenum primitiveMode)
{
    /* GL_TRANSFORM_FEEDBACK_ACTIVE, which OpenGL 4.0 names otherwise */
    static const GLenum kActive = 0x8E24;
    GLint name                  = 0;
    GLboolean was = GL_FALSE, active = GL_FALSE;

    GL_CALL(this, GetIntegerv(GL_TRANSFORM_FEEDBACK_BINDING, &name));
    GL_CALL(this, GetBooleanv(kActive, &was));

    GL_CALL(this, BeginTransformFeedback(primitiveMode));

    /* Already recording : an error, and what it can take didn't change */
    if (was) {
        return;
    }

    GL_CALL(this, GetBooleanv(kActive, &active));

    if (active) {
        Feedback &feedback = m_Feedbacks[static_cast<GLuint>(name)];

        feedback.paused = false;
        feedback.mode   = primitiveMode;
        feedback.room   = this->feedbackRoom();
    }
}

void JSWebGLRenderingContext::JS_endTransformFeedback()
{
    GLint name = 0;

    GL_CALL(this, GetIntegerv(GL_TRANSFORM_FEEDBACK_BINDING, &name));
    GL_CALL(this, EndTransformFeedback());

    m_Feedbacks.erase(static_cast<GLuint>(name));
}

void JSWebGLRenderingContext::JS_pauseTransformFeedback()
{
    GLint name = 0;

    GL_CALL(this, GetIntegerv(GL_TRANSFORM_FEEDBACK_BINDING, &name));
    GL_CALL(this, PauseTransformFeedback());

    auto found = m_Feedbacks.find(static_cast<GLuint>(name));
    if (found != m_Feedbacks.end()) {
        found->second.paused = true;
    }
}

void JSWebGLRenderingContext::JS_resumeTransformFeedback()
{
    GLint name = 0;

    GL_CALL(this, GetIntegerv(GL_TRANSFORM_FEEDBACK_BINDING, &name));
    GL_CALL(this, ResumeTransformFeedback());

    auto found = m_Feedbacks.find(static_cast<GLuint>(name));
    if (found != m_Feedbacks.end()) {
        found->second.paused = false;
    }
}

bool JSWebGLRenderingContext::JS_transformFeedbackVaryings(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::Object> programObj;
    v8::Local<v8::Value> names;
    GLenum mode;

    if (!ConvertArgs(cx, args, 3, &programObj, &names, &mode)) {
        return false;
    }

    JSWebGLProgram *program = !programObj.IsEmpty() ? JSWebGLProgram::GetInstance(programObj) : nullptr;
    if (!program) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

    std::vector<std::string> mapped;
    if (!GetMappedNames(cx, names, mapped)) {
        return false;
    }

    std::vector<const char *> cnames;
    for (auto &name : mapped) {
        cnames.push_back(name.c_str());
    }

    GL_CALL(this, TransformFeedbackVaryings(program->id(), static_cast<GLsizei>(cnames.size()),
                                            cnames.data(), mode));

    return true;
}

v8::Local<v8::Object> JSWebGLRenderingContext::JS_getTransformFeedbackVarying(v8::Isolate *cx, JSWebGLProgram &program, GLuint index)
{
    char name[512];
    GLsizei length = 0, size = 0;
    GLenum type = 0;
    GLenum err;

    name[0] = '\0';
    GL_CALL_RET(this, GetError(), err);
    GL_CALL(this, GetTransformFeedbackVarying(program.id(), index, sizeof(name), &length, &size, &type, name));
    GL_CALL_RET(this, GetError(), err);

    if (err != GL_NO_ERROR) {
        return {};
    }

    return (new JSWebGLActiveInfo())->createObject(cx, size, type, SHADER_ORIGINAL_NAME(name).c_str());
}
// }}}

#endif

// {{{ getParameter() of WebGL 2 and of the extensions
bool JSWebGLRenderingContext::getParameter2(v8::Isolate *cx, GLenum name, v8::Local<v8::Value> *value)
{
#ifdef NIDIUM_WEBGL_ANGLE
    *value = v8::Null(cx);

    return true;
#else
    enum Kind { kInt, kInt64, kFloat, kBool };
    static const struct
    {
        GLenum name;
        Kind kind;
        int version;
    } params[] = {
        { GL_MAX_3D_TEXTURE_SIZE, kInt, 2 },
        { GL_MAX_ARRAY_TEXTURE_LAYERS, kInt, 2 },
        { GL_MAX_COLOR_ATTACHMENTS, kInt, 1 },
        { GL_MAX_DRAW_BUFFERS, kInt, 1 },
        { GL_MAX_ELEMENTS_INDICES, kInt, 2 },
        { GL_MAX_ELEMENTS_VERTICES, kInt, 2 },
        { GL_MAX_FRAGMENT_INPUT_COMPONENTS, kInt, 2 },
        { GL_MAX_FRAGMENT_UNIFORM_BLOCKS, kInt, 2 },
        { GL_MAX_FRAGMENT_UNIFORM_COMPONENTS, kInt, 2 },
        { GL_MAX_PROGRAM_TEXEL_OFFSET, kInt, 2 },
        { GL_MIN_PROGRAM_TEXEL_OFFSET, kInt, 2 },
        { GL_MAX_SAMPLES, kInt, 2 },
        { GL_MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS, kInt, 2 },
        { GL_MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS, kInt, 2 },
        { GL_MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS, kInt, 2 },
        { GL_MAX_UNIFORM_BUFFER_BINDINGS, kInt, 2 },
        { GL_MAX_VARYING_COMPONENTS, kInt, 2 },
        { GL_MAX_VERTEX_OUTPUT_COMPONENTS, kInt, 2 },
        { GL_MAX_VERTEX_UNIFORM_BLOCKS, kInt, 2 },
        { GL_MAX_VERTEX_UNIFORM_COMPONENTS, kInt, 2 },
        { GL_MAX_COMBINED_UNIFORM_BLOCKS, kInt, 2 },
        { GL_UNIFORM_BUFFER_OFFSET_ALIGNMENT, kInt, 2 },
        { GL_PACK_ROW_LENGTH, kInt, 2 },
        { GL_PACK_SKIP_PIXELS, kInt, 2 },
        { GL_PACK_SKIP_ROWS, kInt, 2 },
        { GL_UNPACK_IMAGE_HEIGHT, kInt, 2 },
        { GL_UNPACK_ROW_LENGTH, kInt, 2 },
        { GL_UNPACK_SKIP_IMAGES, kInt, 2 },
        { GL_UNPACK_SKIP_PIXELS, kInt, 2 },
        { GL_UNPACK_SKIP_ROWS, kInt, 2 },
        { GL_READ_BUFFER, kInt, 2 },
        { GL_FRAGMENT_SHADER_DERIVATIVE_HINT, kInt, 1 },
        { GL_MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS, kInt64, 2 },
        { GL_MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS, kInt64, 2 },
        { GL_MAX_SERVER_WAIT_TIMEOUT, kInt64, 2 },
        { GL_MAX_UNIFORM_BLOCK_SIZE, kInt64, 2 },
        { NGL_TIMESTAMP_EXT, kInt64, 2 },
        { GL_MAX_TEXTURE_LOD_BIAS, kFloat, 2 },
        { NGL_MAX_TEXTURE_MAX_ANISOTROPY_EXT, kFloat, 1 },
        { GL_RASTERIZER_DISCARD, kBool, 2 },
        { GL_TRANSFORM_FEEDBACK_ACTIVE, kBool, 2 },
        { GL_TRANSFORM_FEEDBACK_PAUSED, kBool, 2 },
    };

    if (name >= GL_DRAW_BUFFER0 && name <= GL_DRAW_BUFFER15) {
        GLint i = 0;
        GLint fbo = 0;

        GL_CALL(this, GetIntegerv(name, &i));
        GL_CALL(this, GetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &fbo));
        if (static_cast<GLuint>(fbo) == this->getFrameBufferID() && i == GL_COLOR_ATTACHMENT0) {
            i = NGL_BACK;
        }
        *value = v8::Integer::New(cx, i);
        return true;
    }

    /* The objects bound */
    static const struct
    {
        GLenum name;
        int type;
        GLenum key;
    } bindings[] = {
        { GL_COPY_READ_BUFFER_BINDING, WebGLResource::kBuffer, GL_COPY_READ_BUFFER },
        { GL_COPY_WRITE_BUFFER_BINDING, WebGLResource::kBuffer, GL_COPY_WRITE_BUFFER },
        { GL_PIXEL_PACK_BUFFER_BINDING, WebGLResource::kBuffer, GL_PIXEL_PACK_BUFFER },
        { GL_PIXEL_UNPACK_BUFFER_BINDING, WebGLResource::kBuffer, GL_PIXEL_UNPACK_BUFFER },
        { GL_UNIFORM_BUFFER_BINDING, WebGLResource::kBuffer, GL_UNIFORM_BUFFER },
        { GL_TRANSFORM_FEEDBACK_BUFFER_BINDING, WebGLResource::kBuffer, GL_TRANSFORM_FEEDBACK_BUFFER },
        { GL_READ_FRAMEBUFFER_BINDING, WebGLResource::kFramebuffer, GL_READ_FRAMEBUFFER },
        { GL_TRANSFORM_FEEDBACK_BINDING, WebGLResource::kTransformFeedback, GL_TRANSFORM_FEEDBACK },
        { GL_SAMPLER_BINDING, WebGLResource::kSampler, 0 },
        { GL_TEXTURE_BINDING_3D, WebGLResource::kTexture, GL_TEXTURE_3D },
        { GL_TEXTURE_BINDING_2D_ARRAY, WebGLResource::kTexture, GL_TEXTURE_2D_ARRAY },
    };

    for (auto &it : bindings) {
        if (it.name != name || m_Version < 2) {
            continue;
        }

        GLenum key = it.type == WebGLResource::kTexture ? this->textureKey(it.key)
                     : it.type == WebGLResource::kSampler ? m_ActiveUnit + 1
                                                           : it.key;
        *value = this->boundObject(cx, it.type, name, key);

        return true;
    }

    switch (name) {
        case GL_MAX_ELEMENT_INDEX:
            /* 32 bits indices (OpenGL 4.3 tells) */
            *value = v8::Number::New(cx, 4294967295.0);
            return true;
        case NGL_MAX_CLIENT_WAIT_TIMEOUT_WEBGL:
            *value = v8::Integer::New(cx, 0);
            return true;
        case NGL_GPU_DISJOINT_EXT:
            *value = v8::Boolean::New(cx, false);
            return true;
        default:
            break;
    }

    for (auto &it : params) {
        if (it.name != name) {
            continue;
        }
        if (it.version > m_Version) {
            break;
        }

        switch (it.kind) {
            case kInt: {
                GLint i = 0;
                GL_CALL(this, GetIntegerv(name, &i));
                *value = v8::Integer::New(cx, i);
                break;
            }
            case kInt64: {
                GLint64 i = 0;
                GL_CALL(this, GetInteger64v(name == NGL_TIMESTAMP_EXT ? GL_TIMESTAMP : name, &i));
                /* A timestamp has the origin of the ones of the queries (TimestampForJS()) */
                *value = v8::Number::New(cx, name == NGL_TIMESTAMP_EXT
                                                 ? TimestampForJS(this, i)
                                                 : static_cast<double>(i));
                break;
            }
            case kFloat: {
                GLfloat f = 0;
                GL_CALL(this, GetFloatv(name, &f));
                *value = v8::Number::New(cx, f);
                break;
            }
            case kBool: {
                GLboolean b = GL_FALSE;
                GL_CALL(this, GetBooleanv(name, &b));
                *value = v8::Boolean::New(cx, b != GL_FALSE);
                break;
            }
        }

        return true;
    }

    /* As WebGL : INVALID_ENUM, and null */
    *value = v8::Null(cx);

    return true;
#endif
}
// }}}

// {{{ Methods & constants of WebGL 2
// clang-format off
#ifndef NIDIUM_WEBGL_ANGLE
JSFunctionSpec *JSWebGLRenderingContext::ListMethods2()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN(JSWebGLRenderingContext, getBufferSubData, 3),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, copyBufferSubData),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, blitFramebuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, framebufferTextureLayer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, invalidateFramebuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, invalidateSubFramebuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, readBuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getInternalformatParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, renderbufferStorageMultisample),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, texStorage2D),
#if defined(_WIN32) && !defined(NIDIUM_WEBGL_ANGLE)
        CLASSMAPPER_FN(JSWebGLRenderingContext, importSharedTexture2D, 4),
#endif
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, texStorage3D),
        CLASSMAPPER_FN(JSWebGLRenderingContext, texImage3D, 10),
        CLASSMAPPER_FN(JSWebGLRenderingContext, texSubImage3D, 11),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, copyTexSubImage3D),
        CLASSMAPPER_FN(JSWebGLRenderingContext, compressedTexImage3D, 8),
        CLASSMAPPER_FN(JSWebGLRenderingContext, compressedTexSubImage3D, 10),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getFragDataLocation),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform1ui, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform2ui, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform3ui, 4),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform4ui, 5),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform1uiv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform2uiv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform3uiv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform4uiv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniformMatrix2x3fv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniformMatrix3x2fv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniformMatrix2x4fv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniformMatrix4x2fv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniformMatrix3x4fv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniformMatrix4x3fv, 3),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, vertexAttribI4i),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, vertexAttribI4ui),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttribI4iv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttribI4uiv, 2),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, vertexAttribIPointer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, vertexAttribDivisor),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, drawArraysInstanced),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, drawElementsInstanced),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, drawRangeElements),
        CLASSMAPPER_FN(JSWebGLRenderingContext, drawBuffers, 1),
        CLASSMAPPER_FN(JSWebGLRenderingContext, clearBufferfv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, clearBufferiv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, clearBufferuiv, 3),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, clearBufferfi),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, createQuery),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, deleteQuery),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isQuery),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, beginQuery),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, endQuery),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getQuery),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getQueryParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, createSampler),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, deleteSampler),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isSampler),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindSampler),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, samplerParameteri),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, samplerParameterf),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getSamplerParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, fenceSync),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isSync),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, deleteSync),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, clientWaitSync),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, waitSync),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getSyncParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, createTransformFeedback),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, deleteTransformFeedback),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isTransformFeedback),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindTransformFeedback),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, beginTransformFeedback),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, endTransformFeedback),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, pauseTransformFeedback),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, resumeTransformFeedback),
        CLASSMAPPER_FN(JSWebGLRenderingContext, transformFeedbackVaryings, 3),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getTransformFeedbackVarying),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindBufferBase),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindBufferRange),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getIndexedParameter),
        CLASSMAPPER_FN(JSWebGLRenderingContext, getUniformIndices, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, getActiveUniforms, 3),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getUniformBlockIndex),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getActiveUniformBlockParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getActiveUniformBlockName),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, uniformBlockBinding),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, createVertexArray),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, deleteVertexArray),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isVertexArray),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindVertexArray),
        JS_FS_END
    };

    return funcs;
}

NidiumConstDoubleSpec *JSWebGLRenderingContext::ListConstDoubles2()
{
    static NidiumConstDoubleSpec constDoubles[] = {
#include "Binding/WebGL2Constants.inc"
        { nullptr, 0 }
    };

    return constDoubles;
}
// clang-format on
// }}}

#endif

// {{{ Extensions
/* The extensions : only with OpenGL so far, ANGLE enables what the GPU has in the shaders */
#ifndef NIDIUM_WEBGL_ANGLE
void JSWebGLExtension::JS_drawArraysInstancedANGLE(GLenum mode, GLint first, GLsizei count, GLsizei instances)
{
    m_Ctx->JS_drawArraysInstanced(mode, first, count, instances);
}

void JSWebGLExtension::JS_drawElementsInstancedANGLE(GLenum mode, GLsizei count, GLenum type, int64_t offset, GLsizei instances)
{
    m_Ctx->JS_drawElementsInstanced(mode, count, type, offset, instances);
}

void JSWebGLExtension::JS_vertexAttribDivisorANGLE(GLuint index, GLuint divisor)
{
    m_Ctx->JS_vertexAttribDivisor(index, divisor);
}

v8::Local<v8::Object> JSWebGLExtension::JS_createVertexArrayOES(v8::Isolate *cx)
{
    return m_Ctx->JS_createVertexArray(cx);
}

void JSWebGLExtension::JS_deleteVertexArrayOES(v8::Isolate *cx, JSWebGLVertexArrayObject *vao)
{
    m_Ctx->JS_deleteVertexArray(cx, vao);
}

bool JSWebGLExtension::JS_isVertexArrayOES(JSWebGLVertexArrayObject *vao)
{
    return m_Ctx->JS_isVertexArray(vao);
}

void JSWebGLExtension::JS_bindVertexArrayOES(v8::Isolate *cx, JSWebGLVertexArrayObject *vao)
{
    m_Ctx->JS_bindVertexArray(cx, vao);
}

bool JSWebGLExtension::JS_drawBuffersWEBGL(v8::Isolate *cx, JSCallArgs &args)
{
    return m_Ctx->JS_drawBuffers(cx, args);
}

void JSWebGLExtension::JS_queryCounterEXT(JSWebGLQuery &query, GLenum target)
{
    m_Ctx->JS_queryCounter(query, target);
}

#endif

// clang-format off
/* The methods of an extension : in a member, the natives are protected members */
JSFunctionSpec *JSWebGLExtension::Methods(int which)
{
#ifdef NIDIUM_WEBGL_ANGLE
    return nullptr;
#else
    static JSFunctionSpec g_InstancedArrays[] = {
        CLASSMAPPER_FN_TYPED(JSWebGLExtension, drawArraysInstancedANGLE),
        CLASSMAPPER_FN_TYPED(JSWebGLExtension, drawElementsInstancedANGLE),
        CLASSMAPPER_FN_TYPED(JSWebGLExtension, vertexAttribDivisorANGLE),
        JS_FS_END
    };

    static JSFunctionSpec g_VertexArrayObject[] = {
        CLASSMAPPER_FN_TYPED(JSWebGLExtension, createVertexArrayOES),
        CLASSMAPPER_FN_TYPED(JSWebGLExtension, deleteVertexArrayOES),
        CLASSMAPPER_FN_TYPED(JSWebGLExtension, isVertexArrayOES),
        CLASSMAPPER_FN_TYPED(JSWebGLExtension, bindVertexArrayOES),
        JS_FS_END
    };

    static JSFunctionSpec g_DrawBuffers[] = {
        CLASSMAPPER_FN(JSWebGLExtension, drawBuffersWEBGL, 1),
        JS_FS_END
    };

    static JSFunctionSpec g_TimerQuery[] = {
        CLASSMAPPER_FN_TYPED(JSWebGLExtension, queryCounterEXT),
        JS_FS_END
    };

    switch (which) {
        case kInstancedArrays: return g_InstancedArrays;
        case kVertexArrayObject: return g_VertexArrayObject;
        case kDrawBuffers: return g_DrawBuffers;
        case kTimerQuery: return g_TimerQuery;
    }

    return nullptr;
#endif
}

static NidiumConstDoubleSpec g_InstancedArraysConsts[] = {
    { "VERTEX_ATTRIB_ARRAY_DIVISOR_ANGLE", 0x88FE }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_BlendMinMaxConsts[] = {
    { "MIN_EXT", 0x8007 }, { "MAX_EXT", 0x8008 }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_ColorBufferHalfFloatConsts[] = {
    { "RGBA16F_EXT", 0x881A }, { "RGB16F_EXT", 0x881B },
    { "FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE_EXT", 0x8211 }, { "UNSIGNED_NORMALIZED_EXT", 0x8C17 },
    { nullptr, 0 }
};
static NidiumConstDoubleSpec g_ColorBufferFloatConsts[] = {
    { "RGBA32F_EXT", 0x8814 },
    { "FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE_EXT", 0x8211 }, { "UNSIGNED_NORMALIZED_EXT", 0x8C17 },
    { nullptr, 0 }
};
static NidiumConstDoubleSpec g_SRGBConsts[] = {
    { "SRGB_EXT", 0x8C40 }, { "SRGB_ALPHA_EXT", 0x8C42 }, { "SRGB8_ALPHA8_EXT", 0x8C43 },
    { "FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING_EXT", 0x8210 }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_AnisotropicConsts[] = {
    { "TEXTURE_MAX_ANISOTROPY_EXT", 0x84FE }, { "MAX_TEXTURE_MAX_ANISOTROPY_EXT", 0x84FF }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_DerivativesConsts[] = {
    { "FRAGMENT_SHADER_DERIVATIVE_HINT_OES", 0x8B8B }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_HalfFloatConsts[] = {
    { "HALF_FLOAT_OES", 0x8D61 }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_VertexArrayObjectConsts[] = {
    { "VERTEX_ARRAY_BINDING_OES", 0x85B5 }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_DebugRendererInfoConsts[] = {
    { "UNMASKED_VENDOR_WEBGL", 0x9245 }, { "UNMASKED_RENDERER_WEBGL", 0x9246 }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_DepthTextureConsts[] = {
    { "UNSIGNED_INT_24_8_WEBGL", 0x84FA }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_DrawBuffersConsts[] = {
    { "COLOR_ATTACHMENT0_WEBGL", 0x8CE0 }, { "COLOR_ATTACHMENT1_WEBGL", 0x8CE1 },
    { "COLOR_ATTACHMENT2_WEBGL", 0x8CE2 }, { "COLOR_ATTACHMENT3_WEBGL", 0x8CE3 },
    { "COLOR_ATTACHMENT4_WEBGL", 0x8CE4 }, { "COLOR_ATTACHMENT5_WEBGL", 0x8CE5 },
    { "COLOR_ATTACHMENT6_WEBGL", 0x8CE6 }, { "COLOR_ATTACHMENT7_WEBGL", 0x8CE7 },
    { "COLOR_ATTACHMENT8_WEBGL", 0x8CE8 }, { "COLOR_ATTACHMENT9_WEBGL", 0x8CE9 },
    { "COLOR_ATTACHMENT10_WEBGL", 0x8CEA }, { "COLOR_ATTACHMENT11_WEBGL", 0x8CEB },
    { "COLOR_ATTACHMENT12_WEBGL", 0x8CEC }, { "COLOR_ATTACHMENT13_WEBGL", 0x8CED },
    { "COLOR_ATTACHMENT14_WEBGL", 0x8CEE }, { "COLOR_ATTACHMENT15_WEBGL", 0x8CEF },
    { "DRAW_BUFFER0_WEBGL", 0x8825 }, { "DRAW_BUFFER1_WEBGL", 0x8826 },
    { "DRAW_BUFFER2_WEBGL", 0x8827 }, { "DRAW_BUFFER3_WEBGL", 0x8828 },
    { "DRAW_BUFFER4_WEBGL", 0x8829 }, { "DRAW_BUFFER5_WEBGL", 0x882A },
    { "DRAW_BUFFER6_WEBGL", 0x882B }, { "DRAW_BUFFER7_WEBGL", 0x882C },
    { "DRAW_BUFFER8_WEBGL", 0x882D }, { "DRAW_BUFFER9_WEBGL", 0x882E },
    { "DRAW_BUFFER10_WEBGL", 0x882F }, { "DRAW_BUFFER11_WEBGL", 0x8830 },
    { "DRAW_BUFFER12_WEBGL", 0x8831 }, { "DRAW_BUFFER13_WEBGL", 0x8832 },
    { "DRAW_BUFFER14_WEBGL", 0x8833 }, { "DRAW_BUFFER15_WEBGL", 0x8834 },
    { "MAX_COLOR_ATTACHMENTS_WEBGL", 0x8CDF }, { "MAX_DRAW_BUFFERS_WEBGL", 0x8824 },
    { nullptr, 0 }
};
static NidiumConstDoubleSpec g_TimerQueryConsts[] = {
    { "QUERY_COUNTER_BITS_EXT", 0x8864 }, { "TIME_ELAPSED_EXT", 0x88BF },
    { "TIMESTAMP_EXT", 0x8E28 }, { "GPU_DISJOINT_EXT", 0x8FBB }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_ParallelCompileConsts[] = {
    { "COMPLETION_STATUS_KHR", 0x91B1 }, { nullptr, 0 }
};
static NidiumConstDoubleSpec g_S3TCConsts[] = {
    { "COMPRESSED_RGB_S3TC_DXT1_EXT", 0x83F0 }, { "COMPRESSED_RGBA_S3TC_DXT1_EXT", 0x83F1 },
    { "COMPRESSED_RGBA_S3TC_DXT3_EXT", 0x83F2 }, { "COMPRESSED_RGBA_S3TC_DXT5_EXT", 0x83F3 },
    { nullptr, 0 }
};
static NidiumConstDoubleSpec g_S3TCSRGBConsts[] = {
    { "COMPRESSED_SRGB_S3TC_DXT1_EXT", 0x8C4C }, { "COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT", 0x8C4D },
    { "COMPRESSED_SRGB_ALPHA_S3TC_DXT3_EXT", 0x8C4E }, { "COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT", 0x8C4F },
    { nullptr, 0 }
};

/* |versions| : 1 for WebGL 1, 2 for WebGL 2, 3 for both. |glExtension| : what the GPU must have */
static const struct
{
    const char *name;
    int versions;
    int methods;
    NidiumConstDoubleSpec *consts;
    const char *glExtension;
} g_Extensions[] = {
    { "ANGLE_instanced_arrays", 1, JSWebGLExtension::kInstancedArrays, g_InstancedArraysConsts, nullptr },
    { "EXT_blend_minmax", 1, JSWebGLExtension::kNoMethods, g_BlendMinMaxConsts, nullptr },
    { "EXT_color_buffer_float", 2, JSWebGLExtension::kNoMethods, nullptr, nullptr },
    { "EXT_color_buffer_half_float", 3, JSWebGLExtension::kNoMethods, g_ColorBufferHalfFloatConsts, nullptr },
    { "EXT_disjoint_timer_query_webgl2", 2, JSWebGLExtension::kTimerQuery, g_TimerQueryConsts, nullptr },
    { "EXT_float_blend", 3, JSWebGLExtension::kNoMethods, nullptr, nullptr },
    { "EXT_frag_depth", 1, JSWebGLExtension::kNoMethods, nullptr, nullptr },
    { "EXT_shader_texture_lod", 1, JSWebGLExtension::kNoMethods, nullptr, nullptr },
    { "EXT_sRGB", 1, JSWebGLExtension::kNoMethods, g_SRGBConsts, nullptr },
    { "EXT_texture_filter_anisotropic", 3, JSWebGLExtension::kNoMethods, g_AnisotropicConsts, "GL_EXT_texture_filter_anisotropic" },
    { "KHR_parallel_shader_compile", 3, JSWebGLExtension::kNoMethods, g_ParallelCompileConsts, nullptr },
    { "OES_element_index_uint", 1, JSWebGLExtension::kNoMethods, nullptr, nullptr },
    { "OES_fbo_render_mipmap", 1, JSWebGLExtension::kNoMethods, nullptr, nullptr },
    { "OES_standard_derivatives", 1, JSWebGLExtension::kNoMethods, g_DerivativesConsts, nullptr },
    { "OES_texture_float", 1, JSWebGLExtension::kNoMethods, nullptr, nullptr },
    { "OES_texture_float_linear", 3, JSWebGLExtension::kNoMethods, nullptr, nullptr },
    { "OES_texture_half_float", 1, JSWebGLExtension::kNoMethods, g_HalfFloatConsts, nullptr },
    { "OES_texture_half_float_linear", 1, JSWebGLExtension::kNoMethods, nullptr, nullptr },
    { "OES_vertex_array_object", 1, JSWebGLExtension::kVertexArrayObject, g_VertexArrayObjectConsts, nullptr },
    { "WEBGL_color_buffer_float", 1, JSWebGLExtension::kNoMethods, g_ColorBufferFloatConsts, nullptr },
    { "WEBGL_compressed_texture_s3tc", 3, JSWebGLExtension::kNoMethods, g_S3TCConsts, "GL_EXT_texture_compression_s3tc" },
    { "WEBGL_compressed_texture_s3tc_srgb", 3, JSWebGLExtension::kNoMethods, g_S3TCSRGBConsts, "GL_EXT_texture_compression_s3tc" },
    { "WEBGL_debug_renderer_info", 3, JSWebGLExtension::kNoMethods, g_DebugRendererInfoConsts, nullptr },
    { "WEBGL_depth_texture", 1, JSWebGLExtension::kNoMethods, g_DepthTextureConsts, nullptr },
    { "WEBGL_draw_buffers", 1, JSWebGLExtension::kDrawBuffers, g_DrawBuffersConsts, nullptr },
    /*
        Not WEBGL_lose_context : a context of the OpenGL of the system is never lost, and nothing here
        makes one behave as if it were (the generated binding does, see JSWebGL.cpp). An extension that
        is there and does nothing leaves who asks waiting for events that never come.
    */
};
// clang-format on

const char *const *JSWebGLExtension::List(int version)
{
    static std::vector<const char *> lists[2];
    static std::once_flag initialized;

    std::call_once(initialized, []() {
        for (auto &ext : g_Extensions) {
            for (int v = 1; v <= 2; v++) {
                if (ext.versions & v) {
                    lists[v - 1].push_back(ext.name);
                }
            }
        }
        lists[0].push_back(nullptr);
        lists[1].push_back(nullptr);
    });

    return lists[version == 2 ? 1 : 0].data();
}

v8::Local<v8::Object> JSWebGLExtension::Create(v8::Isolate *cx, JSWebGLRenderingContext *ctx, const char *name)
{
#ifdef NIDIUM_WEBGL_ANGLE
    return nullptr;
#endif

    for (auto &ext : g_Extensions) {
        /* The names are compared ignoring the case */
        if (!(ext.versions & ctx->version()) || strcasecmp(ext.name, name) != 0) {
            continue;
        }

#ifndef NIDIUM_WEBGL_ANGLE
        if (ext.glExtension && !HasGLExtension(ctx, ext.glExtension)) {
            return {};
        }
#endif

        v8::Local<v8::Object> obj = JSWebGLExtension::CreateObject(cx, new JSWebGLExtension(ctx));
        if (obj.IsEmpty()) {
            return {};
        }

        if (ext.methods != kNoMethods && !JSUtils::DefineFunctions(cx, obj, Methods(ext.methods))) {
            return {};
        }
        if (ext.consts) {
            JSUtils::DefineConstDoubles(cx, obj, ext.consts);
        }

        /* The extension keeps its context alive */
        JSUtils::SetSlot(obj, 0, ctx->getJSObject());

        return obj;
    }

    return {};
}

void JSWebGLExtension::RegisterObject(v8::Isolate *cx)
{
    JSWebGLExtension::ExposeClass<0>(cx, "WebGLExtension", NIDIUM_JSCLASS_HAS_SLOTS(1));
}
// }}}

} // namespace Binding
} // namespace Nidium
