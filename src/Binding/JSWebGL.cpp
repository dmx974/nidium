/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Binding/JSWebGL.h"

#include <stdlib.h>
#include <stdbool.h>
#include <string.h>
#include <math.h>

#include <mutex>
#include <vector>

#include "SystemInterface.h"

#include "Graphics/Image.h"
#include "Graphics/SkiaContext.h"
#include "Graphics/Canvas3DContext.h"
#include "Binding/JSCanvas.h"
#include "Binding/JSCanvas2DContext.h"

#include "Binding/JSWebGLPrivate.h"

using Nidium::Frontend::Context;
using Nidium::Interface::SystemInterface;
using Nidium::Graphics::Image;
using Nidium::Graphics::GLContext;
using Nidium::Graphics::CanvasContext;
using Nidium::Graphics::Canvas3DContext;
using Nidium::Graphics::CanvasHandler;

namespace Nidium {
namespace Binding {

// {{{ Helper Macros
#define NGL_JS_FN_DELETE_X(FUNC_NAME, RESOURCE_CLASS)                         \
    bool JSWebGLRenderingContext::JS_##FUNC_NAME(JSContext *cx,               \
                                                 JS::CallArgs &args)          \
    {                                                                         \
        /* WebGL ignores null */                                              \
        if (args[0].isNullOrUndefined()) {                                    \
            return true;                                                      \
        }                                                                     \
        if (!args[0].isObject()) {                                            \
            JS_ReportErrorUTF8(cx, "Invalid argument");                           \
            return false;                                                     \
        }                                                                     \
        JSWebGL##RESOURCE_CLASS *cppObj                                       \
            = JSWebGL##RESOURCE_CLASS::GetInstance(args[0].toObjectOrNull()); \
        if (cppObj) {                                                         \
            cppObj->unbind();                                                 \
            cppObj->release();                                                \
            return true;                                                      \
        } else {                                                              \
            JS_ReportErrorUTF8(cx, "Invalid argument");                           \
            return false;                                                     \
        }                                                                     \
    }
/// }}}

// {{{ WebGLRenderingContext Methods & Constants definition
// clang-format off
JSFunctionSpec *JSWebGLRenderingContext::ListMethods()
{
    static JSFunctionSpec funcs[] = {
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isContextLost),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, checkFramebufferStatus),
        CLASSMAPPER_FN(JSWebGLRenderingContext, getExtension, 1),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, activeTexture),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, attachShader),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindAttribLocation),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindBuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindFramebuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindRenderbuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, bindTexture),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, copyTexImage2D),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, copyTexSubImage2D),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, blendEquation),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, blendEquationSeparate),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, blendFunc),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, blendFuncSeparate),
        CLASSMAPPER_FN(JSWebGLRenderingContext, bufferData, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, bufferSubData, 3),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, clear),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, clearColor),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, clearDepth),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, clearStencil),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, colorMask),
        CLASSMAPPER_FN(JSWebGLRenderingContext, compileShader, 1),
        CLASSMAPPER_FN(JSWebGLRenderingContext, texImage2D, 6),
        CLASSMAPPER_FN(JSWebGLRenderingContext, createBuffer, 0),
        CLASSMAPPER_FN(JSWebGLRenderingContext, createFramebuffer, 0),
        CLASSMAPPER_FN(JSWebGLRenderingContext, createRenderbuffer, 0),
        CLASSMAPPER_FN(JSWebGLRenderingContext, createProgram, 0),
        CLASSMAPPER_FN(JSWebGLRenderingContext, createShader, 1),
        CLASSMAPPER_FN(JSWebGLRenderingContext, createTexture, 0),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, cullFace),
        CLASSMAPPER_FN(JSWebGLRenderingContext, deleteBuffer, 1),
        CLASSMAPPER_FN(JSWebGLRenderingContext, deleteFramebuffer, 1),
        CLASSMAPPER_FN(JSWebGLRenderingContext, deleteProgram, 1),
        CLASSMAPPER_FN(JSWebGLRenderingContext, deleteRenderbuffer, 1),
        CLASSMAPPER_FN(JSWebGLRenderingContext, deleteShader, 1),
        CLASSMAPPER_FN(JSWebGLRenderingContext, deleteTexture, 1),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, depthFunc),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, depthMask),
        CLASSMAPPER_FN(JSWebGLRenderingContext, depthRange, 2),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, detachShader),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, disable),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, disableVertexAttribArray),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, drawArrays),
        CLASSMAPPER_FN(JSWebGLRenderingContext, drawElements, 4),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, enable),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, enableVertexAttribArray),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, finish),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, flush),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, framebufferRenderbuffer),
        CLASSMAPPER_FN(JSWebGLRenderingContext, framebufferTexture2D, 5),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, frontFace),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, generateMipmap),
        CLASSMAPPER_FN(JSWebGLRenderingContext, getActiveAttrib, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, getActiveUniform, 2),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getAttribLocation),
        CLASSMAPPER_FN(JSWebGLRenderingContext, getParameter, 1),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getProgramParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getProgramInfoLog),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getShaderParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getShaderInfoLog),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getUniformLocation),
        CLASSMAPPER_FN(JSWebGLRenderingContext, getShaderPrecisionFormat, 2),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, lineWidth),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, linkProgram),
        CLASSMAPPER_FN(JSWebGLRenderingContext, pixelStorei, 2),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, renderbufferStorage),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, scissor),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, shaderSource),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, texParameteri),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform1f, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform1fv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform1i, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform1iv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform2f, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform2fv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform2i, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform2iv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform3f, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform3fv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform3i, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform3iv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform4f, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform4fv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform4i, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniform4iv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniformMatrix2fv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniformMatrix3fv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, uniformMatrix4fv, 3),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttrib1f, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttrib1fv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttrib2f, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttrib2fv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttrib3f, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttrib3fv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttrib4f, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttrib4fv, 2),
        CLASSMAPPER_FN(JSWebGLRenderingContext, vertexAttribPointer, 6),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, viewport),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, useProgram),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getError),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, swapBuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getContextAttributes),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getSupportedExtensions),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, blendColor),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, hint),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isEnabled),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, polygonOffset),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, sampleCoverage),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, stencilFunc),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, stencilFuncSeparate),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, stencilMask),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, stencilMaskSeparate),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, stencilOp),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, stencilOpSeparate),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, texParameterf),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getTexParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getBufferParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getRenderbufferParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getFramebufferAttachmentParameter),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getVertexAttrib),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getVertexAttribOffset),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, validateProgram),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getShaderSource),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, getAttachedShaders),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isBuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isFramebuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isProgram),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isRenderbuffer),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isShader),
        CLASSMAPPER_FN_TYPED(JSWebGLRenderingContext, isTexture),
        CLASSMAPPER_FN(JSWebGLRenderingContext, texSubImage2D, 7),
        CLASSMAPPER_FN(JSWebGLRenderingContext, readPixels, 7),
        CLASSMAPPER_FN(JSWebGLRenderingContext, compressedTexImage2D, 7),
        CLASSMAPPER_FN(JSWebGLRenderingContext, compressedTexSubImage2D, 8),
        CLASSMAPPER_FN(JSWebGLRenderingContext, getUniform, 2),
        JS_FS_END
    };

    return funcs;
}

JSPropertySpec *JSWebGLRenderingContext::ListProperties()
{
    static JSPropertySpec props[] = {
        CLASSMAPPER_PROP_G(JSWebGLRenderingContext, drawingBufferWidth),
        CLASSMAPPER_PROP_G(JSWebGLRenderingContext, drawingBufferHeight),
        CLASSMAPPER_PROP_G(JSWebGLRenderingContext, canvas),
        JS_PS_END
    };

    return props;
}

NidiumConstDoubleSpec *JSWebGLRenderingContext::ListConstDoubles()
{
    static NidiumConstDoubleSpec constDoubles[] = {
        //{NGL_ES_VERSION_2_0, "ES_VERSION_2_0", 0, {0, 0, 0}},
        {"DEPTH_BUFFER_BIT", NGL_DEPTH_BUFFER_BIT},
        {"STENCIL_BUFFER_BIT", NGL_STENCIL_BUFFER_BIT},
        {"COLOR_BUFFER_BIT", NGL_COLOR_BUFFER_BIT},
        {"POINTS", NGL_POINTS},
        {"LINES", NGL_LINES},
        {"LINE_LOOP", NGL_LINE_LOOP},
        {"LINE_STRIP", NGL_LINE_STRIP},
        {"TRIANGLES", NGL_TRIANGLES},
        {"TRIANGLE_STRIP", NGL_TRIANGLE_STRIP},
        {"TRIANGLE_FAN", NGL_TRIANGLE_FAN},
        {"ZERO", NGL_ZERO},
        {"ONE", NGL_ONE},
        {"SRC_COLOR", NGL_SRC_COLOR},
        {"ONE_MINUS_SRC_COLOR", NGL_ONE_MINUS_SRC_COLOR},
        {"SRC_ALPHA", NGL_SRC_ALPHA},
        {"ONE_MINUS_SRC_ALPHA", NGL_ONE_MINUS_SRC_ALPHA},
        {"DST_ALPHA", NGL_DST_ALPHA},
        {"ONE_MINUS_DST_ALPHA", NGL_ONE_MINUS_DST_ALPHA},
        {"DST_COLOR", NGL_DST_COLOR},
        {"ONE_MINUS_DST_COLOR", NGL_ONE_MINUS_DST_COLOR},
        {"SRC_ALPHA_SATURATE", NGL_SRC_ALPHA_SATURATE},
        {"FUNC_ADD", NGL_FUNC_ADD},
        {"BLEND_EQUATION", NGL_BLEND_EQUATION},
        {"BLEND_EQUATION_RGB", NGL_BLEND_EQUATION_RGB},
        {"BLEND_EQUATION_ALPHA", NGL_BLEND_EQUATION_ALPHA},
        {"FUNC_SUBTRACT", NGL_FUNC_SUBTRACT},
        {"FUNC_REVERSE_SUBTRACT", NGL_FUNC_REVERSE_SUBTRACT},
        {"BLEND_DST_RGB", NGL_BLEND_DST_RGB},
        {"BLEND_SRC_RGB", NGL_BLEND_SRC_RGB},
        {"BLEND_DST_ALPHA", NGL_BLEND_DST_ALPHA},
        {"BLEND_SRC_ALPHA", NGL_BLEND_SRC_ALPHA},
        {"CONSTANT_COLOR", NGL_CONSTANT_COLOR},
        {"ONE_MINUS_CONSTANT_COLOR", NGL_ONE_MINUS_CONSTANT_COLOR},
        {"CONSTANT_ALPHA", NGL_CONSTANT_ALPHA},
        {"ONE_MINUS_CONSTANT_ALPHA", NGL_ONE_MINUS_CONSTANT_ALPHA},
        {"BLEND_COLOR", NGL_BLEND_COLOR},
        {"ARRAY_BUFFER", NGL_ARRAY_BUFFER},
        {"ELEMENT_ARRAY_BUFFER", NGL_ELEMENT_ARRAY_BUFFER},
        {"ARRAY_BUFFER_BINDING", NGL_ARRAY_BUFFER_BINDING},
        {"ELEMENT_ARRAY_BUFFER_BINDING", NGL_ELEMENT_ARRAY_BUFFER_BINDING},
        {"STREAM_DRAW", NGL_STREAM_DRAW},
        {"STATIC_DRAW", NGL_STATIC_DRAW},
        {"DYNAMIC_DRAW", NGL_DYNAMIC_DRAW},
        {"BUFFER_SIZE", NGL_BUFFER_SIZE},
        {"BUFFER_USAGE", NGL_BUFFER_USAGE},
        {"CURRENT_VERTEX_ATTRIB", NGL_CURRENT_VERTEX_ATTRIB},
        {"FRONT", NGL_FRONT},
        {"BACK", NGL_BACK},
        {"FRONT_AND_BACK", NGL_FRONT_AND_BACK},
        {"TEXTURE_2D", NGL_TEXTURE_2D},
        {"CULL_FACE", NGL_CULL_FACE},
        {"BLEND", NGL_BLEND},
        {"DITHER", NGL_DITHER},
        {"STENCIL_TEST", NGL_STENCIL_TEST},
        {"DEPTH_TEST", NGL_DEPTH_TEST},
        {"SCISSOR_TEST", NGL_SCISSOR_TEST},
        {"POLYGON_OFFSET_FILL", NGL_POLYGON_OFFSET_FILL},
        {"SAMPLE_ALPHA_TO_COVERAGE", NGL_SAMPLE_ALPHA_TO_COVERAGE},
        {"SAMPLE_COVERAGE", NGL_SAMPLE_COVERAGE},
        {"NO_ERROR", NGL_NO_ERROR},
        {"INVALID_ENUM", NGL_INVALID_ENUM},
        {"INVALID_VALUE", NGL_INVALID_VALUE},
        {"INVALID_OPERATION", NGL_INVALID_OPERATION},
        {"OUT_OF_MEMORY", NGL_OUT_OF_MEMORY},
        {"CW", NGL_CW},
        {"CCW", NGL_CCW},
        {"LINE_WIDTH", NGL_LINE_WIDTH},
        {"ALIASED_POINT_SIZE_RANGE", NGL_ALIASED_POINT_SIZE_RANGE},
        {"ALIASED_LINE_WIDTH_RANGE", NGL_ALIASED_LINE_WIDTH_RANGE},
        {"CULL_FACE_MODE", NGL_CULL_FACE_MODE},
        {"FRONT_FACE", NGL_FRONT_FACE},
        {"DEPTH_RANGE", NGL_DEPTH_RANGE},
        {"DEPTH_WRITEMASK", NGL_DEPTH_WRITEMASK},
        {"DEPTH_CLEAR_VALUE", NGL_DEPTH_CLEAR_VALUE},
        {"DEPTH_FUNC", NGL_DEPTH_FUNC},
        {"STENCIL_CLEAR_VALUE", NGL_STENCIL_CLEAR_VALUE},
        {"STENCIL_FUNC", NGL_STENCIL_FUNC},
        {"STENCIL_FAIL", NGL_STENCIL_FAIL},
        {"STENCIL_PASS_DEPTH_FAIL", NGL_STENCIL_PASS_DEPTH_FAIL},
        {"STENCIL_PASS_DEPTH_PASS", NGL_STENCIL_PASS_DEPTH_PASS},
        {"STENCIL_REF", NGL_STENCIL_REF},
        {"STENCIL_VALUE_MASK", NGL_STENCIL_VALUE_MASK},
        {"STENCIL_WRITEMASK", NGL_STENCIL_WRITEMASK},
        {"STENCIL_BACK_FUNC", NGL_STENCIL_BACK_FUNC},
        {"STENCIL_BACK_FAIL", NGL_STENCIL_BACK_FAIL},
        {"STENCIL_BACK_PASS_DEPTH_FAIL", NGL_STENCIL_BACK_PASS_DEPTH_FAIL},
        {"STENCIL_BACK_PASS_DEPTH_PASS", NGL_STENCIL_BACK_PASS_DEPTH_PASS},
        {"STENCIL_BACK_REF", NGL_STENCIL_BACK_REF},
        {"STENCIL_BACK_VALUE_MASK", NGL_STENCIL_BACK_VALUE_MASK},
        {"STENCIL_BACK_WRITEMASK", NGL_STENCIL_BACK_WRITEMASK},
        {"VIEWPORT", NGL_VIEWPORT},
        {"SCISSOR_BOX", NGL_SCISSOR_BOX},
        {"COLOR_CLEAR_VALUE", NGL_COLOR_CLEAR_VALUE},
        {"COLOR_WRITEMASK", NGL_COLOR_WRITEMASK},
        {"UNPACK_ALIGNMENT", NGL_UNPACK_ALIGNMENT},
        {"PACK_ALIGNMENT", NGL_PACK_ALIGNMENT},
        {"MAX_TEXTURE_SIZE", NGL_MAX_TEXTURE_SIZE},
        {"MAX_VIEWPORT_DIMS", NGL_MAX_VIEWPORT_DIMS},
        {"SUBPIXEL_BITS", NGL_SUBPIXEL_BITS},
        {"RED_BITS", NGL_RED_BITS},
        {"GREEN_BITS", NGL_GREEN_BITS},
        {"BLUE_BITS", NGL_BLUE_BITS},
        {"ALPHA_BITS", NGL_ALPHA_BITS},
        {"DEPTH_BITS", NGL_DEPTH_BITS},
        {"STENCIL_BITS", NGL_STENCIL_BITS},
        {"POLYGON_OFFSET_UNITS", NGL_POLYGON_OFFSET_UNITS},
        {"POLYGON_OFFSET_FACTOR", NGL_POLYGON_OFFSET_FACTOR},
        {"TEXTURE_BINDING_2D", NGL_TEXTURE_BINDING_2D},
        {"SAMPLE_BUFFERS", NGL_SAMPLE_BUFFERS},
        {"SAMPLES", NGL_SAMPLES},
        {"SAMPLE_COVERAGE_VALUE", NGL_SAMPLE_COVERAGE_VALUE},
        {"SAMPLE_COVERAGE_INVERT", NGL_SAMPLE_COVERAGE_INVERT},
        //{NGL_NUM_COMPRESSED_TEXTURE_FORMATS, "NUM_COMPRESSED_TEXTURE_FORMATS", JSPROP_ENUMERATE, {0,0, 0}},
        {"COMPRESSED_TEXTURE_FORMATS", NGL_COMPRESSED_TEXTURE_FORMATS},
        {"DONT_CARE", NGL_DONT_CARE},
        {"FASTEST", NGL_FASTEST},
        {"NICEST", NGL_NICEST},
        {"GENERATE_MIPMAP_HINT", NGL_GENERATE_MIPMAP_HINT},
        {"BYTE", NGL_BYTE},
        {"UNSIGNED_BYTE", NGL_UNSIGNED_BYTE},
        {"SHORT", NGL_SHORT},
        {"UNSIGNED_SHORT", NGL_UNSIGNED_SHORT},
        {"INT", NGL_INT},
        {"UNSIGNED_INT", NGL_UNSIGNED_INT},
        {"FLOAT", NGL_FLOAT},
        //{NGL_FIXED, "FIXED", JSPROP_ENUMERATE, {0, 0, 0}},
        {"DEPTH_COMPONENT", NGL_DEPTH_COMPONENT},
        {"ALPHA", NGL_ALPHA},
        {"RGB", NGL_RGB},
        {"RGBA", NGL_RGBA},
        {"LUMINANCE", NGL_LUMINANCE},
        {"LUMINANCE_ALPHA", NGL_LUMINANCE_ALPHA},
        {"UNSIGNED_SHORT_4_4_4_4", NGL_UNSIGNED_SHORT_4_4_4_4},
        {"UNSIGNED_SHORT_5_5_5_1", NGL_UNSIGNED_SHORT_5_5_5_1},
        {"UNSIGNED_SHORT_5_6_5", NGL_UNSIGNED_SHORT_5_6_5},
        {"FRAGMENT_SHADER", NGL_FRAGMENT_SHADER},
        {"VERTEX_SHADER", NGL_VERTEX_SHADER},
        {"MAX_VERTEX_ATTRIBS", NGL_MAX_VERTEX_ATTRIBS},
        {"MAX_VERTEX_UNIFORM_VECTORS", NGL_MAX_VERTEX_UNIFORM_VECTORS},
        {"MAX_VARYING_VECTORS", NGL_MAX_VARYING_VECTORS},
        {"MAX_COMBINED_TEXTURE_IMAGE_UNITS", NGL_MAX_COMBINED_TEXTURE_IMAGE_UNITS},
        {"MAX_VERTEX_TEXTURE_IMAGE_UNITS", NGL_MAX_VERTEX_TEXTURE_IMAGE_UNITS},
        {"MAX_TEXTURE_IMAGE_UNITS", NGL_MAX_TEXTURE_IMAGE_UNITS},
        {"MAX_FRAGMENT_UNIFORM_VECTORS", NGL_MAX_FRAGMENT_UNIFORM_VECTORS},
        {"SHADER_TYPE", NGL_SHADER_TYPE},
        {"DELETE_STATUS", NGL_DELETE_STATUS},
        {"LINK_STATUS", NGL_LINK_STATUS},
        {"VALIDATE_STATUS", NGL_VALIDATE_STATUS},
        {"ATTACHED_SHADERS", NGL_ATTACHED_SHADERS},
        {"ACTIVE_UNIFORMS", NGL_ACTIVE_UNIFORMS},
        //{NGL_ACTIVE_UNIFORM_MAX_LENGTH, "ACTIVE_UNIFORM_MAX_LENGTH",
        // JSPROP_ENUMERATE, {0, 0, 0}},
        {"ACTIVE_ATTRIBUTES", NGL_ACTIVE_ATTRIBUTES},
        //{NGL_ACTIVE_ATTRIBUTE_MAX_LENGTH, "ACTIVE_ATTRIBUTE_MAX_LENGTH",
        // JSPROP_ENUMERATE, {0, 0, 0}},
        {"SHADING_LANGUAGE_VERSION", NGL_SHADING_LANGUAGE_VERSION},
        {"CURRENT_PROGRAM", NGL_CURRENT_PROGRAM},
        {"NEVER", NGL_NEVER},
        {"LESS", NGL_LESS},
        {"EQUAL", NGL_EQUAL},
        {"LEQUAL", NGL_LEQUAL},
        {"GREATER", NGL_GREATER},
        {"NOTEQUAL", NGL_NOTEQUAL},
        {"GEQUAL", NGL_GEQUAL},
        {"ALWAYS", NGL_ALWAYS},
        {"KEEP", NGL_KEEP},
        {"REPLACE", NGL_REPLACE},
        {"INCR", NGL_INCR},
        {"DECR", NGL_DECR},
        {"INVERT", NGL_INVERT},
        {"INCR_WRAP", NGL_INCR_WRAP},
        {"DECR_WRAP", NGL_DECR_WRAP},
        {"VENDOR", NGL_VENDOR},
        {"RENDERER", NGL_RENDERER},
        {"VERSION", NGL_VERSION},
        //{NGL_EXTENSIONS, "EXTENSIONS", JSPROP_ENUMERATE, {0, 0, 0}},
        {"NEAREST", NGL_NEAREST},
        {"LINEAR", NGL_LINEAR},
        {"NEAREST_MIPMAP_NEAREST", NGL_NEAREST_MIPMAP_NEAREST},
        {"LINEAR_MIPMAP_NEAREST", NGL_LINEAR_MIPMAP_NEAREST},
        {"NEAREST_MIPMAP_LINEAR", NGL_NEAREST_MIPMAP_LINEAR},
        {"LINEAR_MIPMAP_LINEAR", NGL_LINEAR_MIPMAP_LINEAR},
        {"TEXTURE_MAG_FILTER", NGL_TEXTURE_MAG_FILTER},
        {"TEXTURE_MIN_FILTER", NGL_TEXTURE_MIN_FILTER},
        {"TEXTURE_WRAP_S", NGL_TEXTURE_WRAP_S},
        {"TEXTURE_WRAP_T", NGL_TEXTURE_WRAP_T},
        {"TEXTURE", NGL_TEXTURE},
        {"TEXTURE_CUBE_MAP", NGL_TEXTURE_CUBE_MAP},
        {"TEXTURE_BINDING_CUBE_MAP", NGL_TEXTURE_BINDING_CUBE_MAP},
        {"TEXTURE_CUBE_MAP_POSITIVE_X", NGL_TEXTURE_CUBE_MAP_POSITIVE_X},
        {"TEXTURE_CUBE_MAP_NEGATIVE_X", NGL_TEXTURE_CUBE_MAP_NEGATIVE_X},
        {"TEXTURE_CUBE_MAP_POSITIVE_Y", NGL_TEXTURE_CUBE_MAP_POSITIVE_Y},
        {"TEXTURE_CUBE_MAP_NEGATIVE_Y", NGL_TEXTURE_CUBE_MAP_NEGATIVE_Y},
        {"TEXTURE_CUBE_MAP_POSITIVE_Z", NGL_TEXTURE_CUBE_MAP_POSITIVE_Z},
        {"TEXTURE_CUBE_MAP_NEGATIVE_Z", NGL_TEXTURE_CUBE_MAP_NEGATIVE_Z},
        {"MAX_CUBE_MAP_TEXTURE_SIZE", NGL_MAX_CUBE_MAP_TEXTURE_SIZE},
        {"TEXTURE0", NGL_TEXTURE0},
        {"TEXTURE1", NGL_TEXTURE1},
        {"TEXTURE2", NGL_TEXTURE2},
        {"TEXTURE3", NGL_TEXTURE3},
        {"TEXTURE4", NGL_TEXTURE4},
        {"TEXTURE5", NGL_TEXTURE5},
        {"TEXTURE6", NGL_TEXTURE6},
        {"TEXTURE7", NGL_TEXTURE7},
        {"TEXTURE8", NGL_TEXTURE8},
        {"TEXTURE9", NGL_TEXTURE9},
        {"TEXTURE10", NGL_TEXTURE10},
        {"TEXTURE11", NGL_TEXTURE11},
        {"TEXTURE12", NGL_TEXTURE12},
        {"TEXTURE13", NGL_TEXTURE13},
        {"TEXTURE14", NGL_TEXTURE14},
        {"TEXTURE15", NGL_TEXTURE15},
        {"TEXTURE16", NGL_TEXTURE16},
        {"TEXTURE17", NGL_TEXTURE17},
        {"TEXTURE18", NGL_TEXTURE18},
        {"TEXTURE19", NGL_TEXTURE19},
        {"TEXTURE20", NGL_TEXTURE20},
        {"TEXTURE21", NGL_TEXTURE21},
        {"TEXTURE22", NGL_TEXTURE22},
        {"TEXTURE23", NGL_TEXTURE23},
        {"TEXTURE24", NGL_TEXTURE24},
        {"TEXTURE25", NGL_TEXTURE25},
        {"TEXTURE26", NGL_TEXTURE26},
        {"TEXTURE27", NGL_TEXTURE27},
        {"TEXTURE28", NGL_TEXTURE28},
        {"TEXTURE29", NGL_TEXTURE29},
        {"TEXTURE30", NGL_TEXTURE30},
        {"TEXTURE31", NGL_TEXTURE31},
        {"ACTIVE_TEXTURE", NGL_ACTIVE_TEXTURE},
        {"REPEAT", NGL_REPEAT},
        {"CLAMP_TO_EDGE", NGL_CLAMP_TO_EDGE},
        {"MIRRORED_REPEAT", NGL_MIRRORED_REPEAT},
        {"FLOAT_VEC2", NGL_FLOAT_VEC2},
        {"FLOAT_VEC3", NGL_FLOAT_VEC3},
        {"FLOAT_VEC4", NGL_FLOAT_VEC4},
        {"INT_VEC2", NGL_INT_VEC2},
        {"INT_VEC3", NGL_INT_VEC3},
        {"INT_VEC4", NGL_INT_VEC4},
        {"BOOL", NGL_BOOL},
        {"BOOL_VEC2", NGL_BOOL_VEC2},
        {"BOOL_VEC3", NGL_BOOL_VEC3},
        {"BOOL_VEC4", NGL_BOOL_VEC4},
        {"FLOAT_MAT2", NGL_FLOAT_MAT2},
        {"FLOAT_MAT3", NGL_FLOAT_MAT3},
        {"FLOAT_MAT4", NGL_FLOAT_MAT4},
        {"SAMPLER_2D", NGL_SAMPLER_2D},
        {"SAMPLER_CUBE", NGL_SAMPLER_CUBE},
        {"VERTEX_ATTRIB_ARRAY_ENABLED", NGL_VERTEX_ATTRIB_ARRAY_ENABLED},
        {"VERTEX_ATTRIB_ARRAY_SIZE", NGL_VERTEX_ATTRIB_ARRAY_SIZE},
        {"VERTEX_ATTRIB_ARRAY_STRIDE", NGL_VERTEX_ATTRIB_ARRAY_STRIDE},
        {"VERTEX_ATTRIB_ARRAY_TYPE", NGL_VERTEX_ATTRIB_ARRAY_TYPE},
        {"VERTEX_ATTRIB_ARRAY_NORMALIZED", NGL_VERTEX_ATTRIB_ARRAY_NORMALIZED},
        {"VERTEX_ATTRIB_ARRAY_POINTER", NGL_VERTEX_ATTRIB_ARRAY_POINTER},
        {"VERTEX_ATTRIB_ARRAY_BUFFER_BINDING", NGL_VERTEX_ATTRIB_ARRAY_BUFFER_BINDING},
        //{NGL_IMPLEMENTATION_COLOR_READ_TYPE, "IMPLEMENTATION_COLOR_READ_TYPE", JSPROP_ENUMERATE, {0, 0, 0}},
        //{NGL_IMPLEMENTATION_COLOR_READ_FORMAT, "IMPLEMENTATION_COLOR_READ_FORMAT", JSPROP_ENUMERATE, {0, 0, 0}},
        {"COMPILE_STATUS", NGL_COMPILE_STATUS},
        //{NGL_INFO_LOG_LENGTH, "INFO_LOG_LENGTH", JSPROP_ENUMERATE, {0, 0, 0}},
        //{NGL_SHADER_SOURCE_LENGTH, "SHADER_SOURCE_LENGTH", JSPROP_ENUMERATE, {0, 0, 0}},
        //{NGL_SHADER_COMPILER, "SHADER_COMPILER", JSPROP_ENUMERATE, {0, 0, 0}},
        {"LOW_FLOAT", NGL_LOW_FLOAT},
        {"MEDIUM_FLOAT", NGL_MEDIUM_FLOAT},
        {"HIGH_FLOAT", NGL_HIGH_FLOAT},
        {"LOW_INT", NGL_LOW_INT},
        {"MEDIUM_INT", NGL_MEDIUM_INT},
        {"HIGH_INT", NGL_HIGH_INT},
        {"FRAMEBUFFER", NGL_FRAMEBUFFER},
        {"RENDERBUFFER", NGL_RENDERBUFFER},
        {"RGBA4", NGL_RGBA4},
        {"RGB5_A1", NGL_RGB5_A1},
        {"RGB565", NGL_RGB565},
        {"DEPTH_COMPONENT16", NGL_DEPTH_COMPONENT16},
        {"STENCIL_INDEX", NGL_STENCIL_INDEX},
        {"STENCIL_INDEX8", NGL_STENCIL_INDEX8},
        {"DEPTH_STENCIL", NGL_DEPTH_STENCIL},
        {"RENDERBUFFER_WIDTH", NGL_RENDERBUFFER_WIDTH},
        {"RENDERBUFFER_HEIGHT", NGL_RENDERBUFFER_HEIGHT},
        {"RENDERBUFFER_INTERNAL_FORMAT", NGL_RENDERBUFFER_INTERNAL_FORMAT},
        {"RENDERBUFFER_RED_SIZE", NGL_RENDERBUFFER_RED_SIZE},
        {"RENDERBUFFER_GREEN_SIZE", NGL_RENDERBUFFER_GREEN_SIZE},
        {"RENDERBUFFER_BLUE_SIZE", NGL_RENDERBUFFER_BLUE_SIZE},
        {"RENDERBUFFER_ALPHA_SIZE", NGL_RENDERBUFFER_ALPHA_SIZE},
        {"RENDERBUFFER_DEPTH_SIZE", NGL_RENDERBUFFER_DEPTH_SIZE},
        {"RENDERBUFFER_STENCIL_SIZE", NGL_RENDERBUFFER_STENCIL_SIZE},
        {"FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE", NGL_FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE},
        {"FRAMEBUFFER_ATTACHMENT_OBJECT_NAME", NGL_FRAMEBUFFER_ATTACHMENT_OBJECT_NAME},
        {"FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL", NGL_FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL},
        {"FRAMEBUFFER_ATTACHMENT_TEXTURE_CUBE_MAP_FACE", NGL_FRAMEBUFFER_ATTACHMENT_TEXTURE_CUBE_MAP_FACE},
        {"COLOR_ATTACHMENT0", NGL_COLOR_ATTACHMENT0},
        {"DEPTH_ATTACHMENT", NGL_DEPTH_ATTACHMENT},
        {"STENCIL_ATTACHMENT", NGL_STENCIL_ATTACHMENT},
        {"DEPTH_STENCIL_ATTACHMENT", NGL_DEPTH_STENCIL_ATTACHMENT},
        {"NONE", NGL_NONE},
        {"FRAMEBUFFER_COMPLETE", NGL_FRAMEBUFFER_COMPLETE},
        {"FRAMEBUFFER_INCOMPLETE_ATTACHMENT", NGL_FRAMEBUFFER_INCOMPLETE_ATTACHMENT},
        {"FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT", NGL_FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT},
        //{NGL_FRAMEBUFFER_INCOMPLETE_DIMENSIONS_EXT, "FRAMEBUFFER_INCOMPLETE_DIMENSIONS", JSPROP_ENUMERATE, {0, 0, 0}},
        {"FRAMEBUFFER_UNSUPPORTED", NGL_FRAMEBUFFER_UNSUPPORTED},
        {"FRAMEBUFFER_BINDING", NGL_FRAMEBUFFER_BINDING},
        {"RENDERBUFFER_BINDING", NGL_RENDERBUFFER_BINDING},
        {"MAX_RENDERBUFFER_SIZE", NGL_MAX_RENDERBUFFER_SIZE},
        {"INVALID_FRAMEBUFFER_OPERATION", NGL_INVALID_FRAMEBUFFER_OPERATION},
        {"UNPACK_FLIP_Y_WEBGL", NGL_UNPACK_FLIP_Y_WEBGL},
        {"UNPACK_PREMULTIPLY_ALPHA_WEBGL", NGL_UNPACK_PREMULTIPLY_ALPHA_WEBGL},
        {"CONTEXT_LOST_WEBGL", NGL_CONTEXT_LOST_WEBGL},
        {"UNPACK_COLORSPACE_CONVERSION_WEBGL", NGL_UNPACK_COLORSPACE_CONVERSION_WEBGL},
        {"BROWSER_DEFAULT_WEBGL", NGL_BROWSER_DEFAULT_WEBGL},
        { nullptr, 0}
    };

    return constDoubles;
}
// clang-format on
// }}}

// {{{ WebGLResource Implementation
WebGLResource::~WebGLResource()
{
    this->release();
}

void WebGLResource::release()
{
    if (m_GlIdentifier == 0) {
        return;
    }

    switch (m_Type) {
        case kProgram:
            GL_CALL(m_WebGLCtx, DeleteProgram(m_GlIdentifier));
            break;
        case kShader:
            GL_CALL(m_WebGLCtx, DeleteShader(m_GlIdentifier));
            break;
        case kTexture:
            GL_CALL(m_WebGLCtx, DeleteTextures(1, &m_GlIdentifier));
            break;
        case kBuffer:
            GL_CALL(m_WebGLCtx, DeleteBuffers(1, &m_GlIdentifier));
            break;
#ifndef NIDIUM_WEBGL_ANGLE
        /* WebGL 2 : only with OpenGL so far (the context of ANGLE is a GLES 2 one) */
        case kVertexArray:
            GL_CALL(m_WebGLCtx, DeleteVertexArrays(1, &m_GlIdentifier));
            break;
        case kQuery:
            GL_CALL(m_WebGLCtx, DeleteQueries(1, &m_GlIdentifier));
            break;
        case kSampler:
            GL_CALL(m_WebGLCtx, DeleteSamplers(1, &m_GlIdentifier));
            break;
        case kTransformFeedback:
            GL_CALL(m_WebGLCtx, DeleteTransformFeedbacks(1, &m_GlIdentifier));
            break;
#endif
        case kFramebuffer:
            GL_CALL(m_WebGLCtx, DeleteFramebuffers(1, &m_GlIdentifier));
            break;
        case kRenderbuffer:
            GL_CALL(m_WebGLCtx, DeleteRenderbuffers(1, &m_GlIdentifier));
            break;
        default:
            break;
    }

    m_GlIdentifier = 0;
}

void WebGLResource::bind()
{
    JSUtils::SetSlot(m_WebGLCtx->getJSObject(), m_Type,
                       JS::ObjectValue(*this->getJSObject()));

    m_IsBound = true;
}

void WebGLResource::bindTo(GLenum target)
{
    JS::RootedObject webglObj(m_JSCx, m_WebGLCtx->getJSObject());
    JS::RootedValue slot(m_JSCx, JSUtils::GetSlot(webglObj, m_Type));
    if (slot.isUndefined()) slot.setNull();

    /* An object per type : the objects bound, by target */
    JS::RootedObject bindObject(m_JSCx, slot.toObjectOrNull());

    if (!bindObject) {
        bindObject
            = JS_NewPlainObject(m_JSCx);
        JSUtils::SetSlot(webglObj, m_Type, JS::ObjectValue(*bindObject));
    }

    JS::RootedValue val(m_JSCx, JS::ObjectValue(*this->getJSObject()));

    char targetStr[16];
    snprintf(targetStr, 15, "%d", target);

    JS_SetProperty(m_JSCx, bindObject, targetStr, val);

    m_IsBound = true;
    m_Target  = target;
}

void WebGLResource::unbind()
{
    if (!m_IsBound) return;

    JS::RootedObject obj(m_JSCx, m_WebGLCtx->getJSObject());

    if (m_Target != NGL_NONE) {
        WebGLResource::UnbindFrom(m_JSCx, obj, m_Type, m_Target);
    } else {
        WebGLResource::Unbind(obj, m_Type);
    }
}

void WebGLResource::Unbind(JS::HandleObject JSGLCtx, ResourceType type)
{
    JSUtils::SetSlot(JSGLCtx, type, JS::NullHandleValue);
}

void WebGLResource::UnbindFrom(JSContext *cx,
                               JS::HandleObject JSGLCtx,
                               ResourceType type,
                               GLenum target)
{
    char targetStr[11];
    snprintf(targetStr, 11, "%d", target);

    JS::RootedValue boundValue(cx, JSUtils::GetSlot(JSGLCtx, type));
    if (boundValue.isNullOrUndefined()) return;

    JS::RootedObject bound(cx, boundValue.toObjectOrNull());
    if (!bound) return;

    JS_SetProperty(cx, bound, targetStr, JS::NullHandleValue);
}
// }}}

// {{{ JSWebGLActiveInfo Implementation
JSObject *JSWebGLActiveInfo::createObject(JSContext *cx,
                                          GLint csize,
                                          GLenum ctype,
                                          const char *cname)
{
    JS::RootedObject obj(cx, JSWebGLActiveInfo::CreateObject(cx, this));

    JS::RootedValue size(cx);
    JS::RootedValue type(cx);
    JS::RootedValue name(cx);

    size.setInt32(csize);
    type.setNumber(ctype);
    name.setString(JS_NewStringCopyZ(cx, cname));

    JS_DefineProperty(cx, obj, "size", size,
                      JSPROP_READONLY | JSPROP_ENUMERATE | JSPROP_PERMANENT);
    JS_DefineProperty(cx, obj, "type", type,
                      JSPROP_READONLY | JSPROP_ENUMERATE | JSPROP_PERMANENT);
    JS_DefineProperty(cx, obj, "name", name,
                      JSPROP_READONLY | JSPROP_ENUMERATE | JSPROP_PERMANENT);
    return obj;
}
// }}}

// {{{ JSWebGLShader Implementation
void JSWebGLShader::setShaderSource(JS::HandleString str)
{
    this->freeShaderSource();
    m_ShaderData.source
        = JS_EncodeStringToUTF8(this->getJSContext(), str).release();
    m_Source = m_ShaderData.source ? m_ShaderData.source : "";
}

void JSWebGLShader::freeShaderSource()
{
    if (m_ShaderData.source != nullptr) {
        js_free(const_cast<char *>(m_ShaderData.source));
        m_ShaderData.source = nullptr;
    }
}

JSWebGLShader::~JSWebGLShader()
{
    this->freeShaderSource();
}
// }}}

// {{{ WebGLRenderingContext Implementation
bool JSWebGLRenderingContext::JS_isContextLost()
{
    return false;
}

uint32_t JSWebGLRenderingContext::JS_checkFramebufferStatus(GLenum target)
{
    GLenum status;
    GL_CALL_RET(this, CheckFramebufferStatus(target), status);

    return status;
}

bool JSWebGLRenderingContext::JS_getExtension(JSContext *cx, JS::CallArgs &args)
{
    JS::RootedString name(cx);

    args.rval().setNull();

    if (!ConvertArgs(cx, args, 1, &name)) {
        return false;
    }

    JSAutoByteString cname(cx, name);
    if (!cname.ptr()) {
        return false;
    }

    /* The same object each time */
    JS::RootedObject thisobj(cx, this->getJSObject());
    JS::RootedValue cacheVal(cx, JSUtils::GetSlot(thisobj, WebGLResource::kSlotExtensions));
    JS::RootedObject cache(cx);

    if (cacheVal.isObject()) {
        cache = &cacheVal.toObject();
    } else {
        cache = JS_NewPlainObject(cx);
        if (!cache) {
            return false;
        }
        JSUtils::SetSlot(thisobj, WebGLResource::kSlotExtensions, JS::ObjectValue(*cache));
    }

    JS::RootedValue ext(cx);
    if (!JS_GetProperty(cx, cache, cname.ptr(), &ext)) {
        return false;
    }

    if (ext.isObject()) {
        args.rval().set(ext);
        return true;
    }

    JS::RootedObject obj(cx, JSWebGLExtension::Create(cx, this, cname.ptr()));
    if (!obj) {
        return !JS_IsExceptionPending(cx);
    }

    ext.setObject(*obj);
    if (!JS_SetProperty(cx, cache, cname.ptr(), ext)) {
        return false;
    }

    args.rval().set(ext);

    return true;
}


void JSWebGLRenderingContext::JS_activeTexture(GLuint texture)
{
    m_ActiveUnit = texture - NGL_TEXTURE0;
    GL_CALL(this, ActiveTexture(texture));
}

void JSWebGLRenderingContext::JS_attachShader(JSWebGLProgram &program, JSWebGLShader &shader)
{
    this->trackAttachedShader(program, shader, true);
    GL_CALL(this, AttachShader(program.id(), shader.id()));
}

void JSWebGLRenderingContext::JS_bindAttribLocation(JSContext *cx, JSWebGLProgram &program, GLuint vertex, JS::HandleString name)
{
    JSAutoByteString cname(cx, name);

    GL_CALL(this, BindAttribLocation(program.id(), vertex,
                                     SHADER_MAPPED_NAME(cname.ptr()).c_str()));
}

void JSWebGLRenderingContext::JS_bindBuffer(JSContext *cx, GLenum target, JSWebGLBuffer *buffer)
{
    if (buffer == nullptr) {
        JS::RootedObject thisobj(cx, this->getJSObject());
        JSWebGLBuffer::UnbindFrom(cx, thisobj, WebGLResource::kBuffer, target);
        GL_CALL(this, BindBuffer(target, 0));

        return;
    }

    buffer->bindTo(target);

    GL_CALL(this, BindBuffer(target, buffer->id()));
}

void JSWebGLRenderingContext::JS_bindFramebuffer(JSContext *cx, GLenum target, JSWebGLFramebuffer *buffer)
{
    if (buffer == nullptr) {
        /*
           Bind to the default framebuffer
       */
        JS::RootedObject thisobj(cx, this->getJSObject());
        uint32_t fbo = this->getFrameBufferID();
        GL_CALL(this, BindFramebuffer(target, fbo));

        JSWebGLFramebuffer::UnbindFrom(cx, thisobj, WebGLResource::kFramebuffer,
                                       target);

        return;
    }

    buffer->bindTo(target);

    GL_CALL(this, BindFramebuffer(target, buffer->id()));
}

void JSWebGLRenderingContext::JS_bindRenderbuffer(JSContext *cx, GLenum target, JSWebGLRenderbuffer *buffer)
{
    if (buffer == nullptr) {
        JS::RootedObject thisobj(cx, this->getJSObject());
        GL_CALL(this, BindRenderbuffer(target, 0));
        JSWebGLRenderbuffer::UnbindFrom(cx, thisobj,
                                        WebGLResource::kRenderbuffer, target);
        return;
    }

    buffer->bindTo(target);

    GL_CALL(this, BindRenderbuffer(target, buffer->id()));
}

void JSWebGLRenderingContext::JS_bindTexture(JSContext *cx, GLenum target, JSWebGLTexture *texture)
{
    if (texture == nullptr) {
        JS::RootedObject thisobj(cx, this->getJSObject());
        GL_CALL(this, BindTexture(target, 0));
        JSWebGLTexture::UnbindFrom(cx, thisobj, WebGLResource::kTexture,
                                   this->textureKey(target));
        return;
    }

    texture->bindTo(this->textureKey(target));

    GL_CALL(this, BindTexture(target, texture->id()));
}

void JSWebGLRenderingContext::JS_copyTexImage2D(GLenum target, GLint level, GLenum internalFormat, GLint x, GLint y, GLsizei width, GLsizei height, GLint border)
{
    GLint previous;
    GLenum format = internalFormat;
    GLenum type   = GL_UNSIGNED_BYTE;
    GLint internal = internalFormat;

    this->convertTexFormat(target, &internal, &format, &type);
    this->bindReadFramebuffer(&previous);
    GL_CALL(this, CopyTexImage2D(target, level, internal, x, y, width, height,
                                 border));
    this->restoreReadFramebuffer(previous);
}

void JSWebGLRenderingContext::JS_copyTexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint x, GLint y, GLsizei width, GLsizei height)
{
    GLint previous;

    this->bindReadFramebuffer(&previous);
    GL_CALL(this, CopyTexSubImage2D(target, level, xoffset, yoffset, x, y,
                                    width, height));
    this->restoreReadFramebuffer(previous);
}

void JSWebGLRenderingContext::JS_blendEquation(GLuint mode)
{
    GL_CALL(this, BlendEquation(mode));
}

void JSWebGLRenderingContext::JS_blendEquationSeparate(GLuint modeRGB, GLenum modeAlpha)
{
    GL_CALL(this, BlendEquationSeparate(modeRGB, modeAlpha));
}

void JSWebGLRenderingContext::JS_blendFunc(GLenum sfactor, GLuint dfactor)
{
    GL_CALL(this, BlendFunc(sfactor, dfactor));
}

void JSWebGLRenderingContext::JS_blendFuncSeparate(GLuint srcRGB, GLuint dstRGB, GLenum srcAlpha, GLenum dstAlpha)
{
    GL_CALL(this, BlendFuncSeparate(srcRGB, dstRGB, srcAlpha, dstAlpha));
}


/*
    bufferData(target, size, usage)
    bufferData(target, ArrayBuffer | ArrayBufferView, usage)
    bufferData(target, ArrayBufferView, usage, srcOffset, length) (WebGL 2)
*/
bool JSWebGLRenderingContext::JS_bufferData(JSContext *cx, JS::CallArgs &args)
{
    GLenum target;
    GLenum usage;
    uint32_t srcOffset = 0, length = 0;
    JS::RootedValue data(cx);

    if (!ConvertArgs(cx, args, 3, &target, &data, &usage, &srcOffset, &length)) {
        return false;
    }

    if (data.isNumber()) {
        double size = data.toNumber();

        if (size < 0 || size > 4294967295.0) {
            JS_ReportErrorUTF8(cx, "Invalid size");
            return false;
        }

        GL_CALL(this, BufferData(target, static_cast<GLsizeiptr>(size), nullptr, usage));

        return true;
    }

    if (!data.isObject()) {
        JS_ReportErrorUTF8(cx, "Invalid argument");
        return false;
    }

    JS::AutoCheckCannotGC nogc;
    WebGLBufferSource src;

    if (!GetWebGLBufferSource(&data.toObject(), &src, nogc)) {
        JS_ReportErrorUTF8(cx, "Invalid argument");
        return false;
    }

    size_t offset = static_cast<size_t>(srcOffset) * src.elementSize;
    size_t size   = length ? static_cast<size_t>(length) * src.elementSize
                           : (offset <= src.byteLength ? src.byteLength - offset : 0);

    if (offset + size > src.byteLength) {
        GL_CALL(this, BufferData(target, -1, nullptr, usage));
        return true;
    }

    GL_CALL(this, BufferData(target, size, src.data + offset, usage));

    return true;
}

/*
    bufferSubData(target, dstByteOffset, ArrayBuffer | ArrayBufferView)
    bufferSubData(target, dstByteOffset, ArrayBufferView, srcOffset, length) (WebGL 2)
*/
bool JSWebGLRenderingContext::JS_bufferSubData(JSContext *cx,
                                               JS::CallArgs &args)
{
    GLenum target;
    int64_t dstOffset;
    uint32_t srcOffset = 0, length = 0;

    JS::RootedObject array(cx);
    if (!ConvertArgs(cx, args, 3, &target, &dstOffset, &array, &srcOffset, &length)) {
        return false;
    }

    if (!array) {
        JS_ReportErrorUTF8(cx, "Invalid argument");
        return false;
    }

    JS::AutoCheckCannotGC nogc;
    WebGLBufferSource src;

    if (!GetWebGLBufferSource(array, &src, nogc)) {
        JS_ReportErrorUTF8(cx, "Invalid argument");
        return false;
    }

    size_t offset = static_cast<size_t>(srcOffset) * src.elementSize;
    size_t size   = length ? static_cast<size_t>(length) * src.elementSize
                           : (offset <= src.byteLength ? src.byteLength - offset : 0);

    if (offset + size > src.byteLength || dstOffset < 0) {
        GL_CALL(this, BufferSubData(target, -1, 0, nullptr));
        return true;
    }

    GL_CALL(this, BufferSubData(target, static_cast<GLintptr>(dstOffset), size,
                                src.data + offset));

    return true;
}

void JSWebGLRenderingContext::JS_clear(GLbitfield bits)
{
    /*
        WebGL 1 always cleared the depth of the canvas : nidium doesn't
        clear the canvas between frames as browsers do, and applications
        written for them may not clear it. Only on the canvas, and not in
        WebGL 2 : a framebuffer keeps its depth when it's asked.
    */
    if (m_Version == 1) {
        GLint fbo = 0;
#ifdef NIDIUM_WEBGL_ANGLE
        GL_CALL(this, GetIntegerv(GL_FRAMEBUFFER_BINDING, &fbo));
#else
        GL_CALL(this, GetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &fbo));
#endif
        if (static_cast<GLuint>(fbo) == this->getFrameBufferID()) {
            bits |= GL_DEPTH_BUFFER_BIT;
        }
    }

    GL_CALL(this, Clear(bits));
}

void JSWebGLRenderingContext::JS_clearColor(double r, double g, double b, double a)
{
    GL_CALL(this, ClearColor(r, g, b, a));
}

void JSWebGLRenderingContext::JS_clearDepth(double clampd)
{
#ifdef NIDIUM_WEBGL_ANGLE
    GL_CALL(this, ClearDepthf(clampd));
#else
    GL_CALL(this, ClearDepth(clampd));
#endif
}

void JSWebGLRenderingContext::JS_clearStencil(GLint s)
{
    GL_CALL(this, ClearStencil(s));
}

void JSWebGLRenderingContext::JS_colorMask(std::optional<bool> red, std::optional<bool> green, std::optional<bool> blue, std::optional<bool> alpha)
{
    /* What isn't given is written */
    GL_CALL(this, ColorMask(red.value_or(true) ? GL_TRUE : GL_FALSE,
                            green.value_or(true) ? GL_TRUE : GL_FALSE,
                            blue.value_or(true) ? GL_TRUE : GL_FALSE,
                            alpha.value_or(true) ? GL_TRUE : GL_FALSE));
}

bool JSWebGLRenderingContext::JS_compileShader(JSContext *cx,
                                               JS::CallArgs &args)
{
    JSWebGLShader *webglShader;
    const char *shaderStr;
    GLint shaderLen;
    GLenum err;

    JS::RootedObject shader(cx);
    if (!ConvertArgs(cx, args, 1, &shader)) {
        return false;
    }

    webglShader = JSWebGLShader::GetInstance(shader);
    if (!webglShader) {
        JS_ReportErrorUTF8(cx, "Invalid argument");
        return false;
    }

    const char *source = webglShader->m_Source.c_str();

    webglShader->m_TranslateFailed = false;
    webglShader->m_TranslateLog.clear();

#ifdef NIDIUM_WEBGL_ANGLE
    /* ANGLE translates it, the errors are in the log of the shader */
    shaderStr = strdup(source);
#else
    /*
        As WebGL : an invalid shader isn't an exception, COMPILE_STATUS is
        false and the errors are in its log
    */
    if (!(shaderStr = TranslateWebGLShader(source, webglShader->getShaderType(),
                                           m_Version == 2,
                                           webglShader->m_TranslateLog))) {
        webglShader->m_TranslateFailed = true;
        return true;
    }
#endif

    shaderLen = strlen(shaderStr);

    GL_CALL(this, ShaderSource(webglShader->id(), 1, &shaderStr, &shaderLen));
    GL_CALL_RET(this, GetError(), err);
    if (err != 0) {
        JS_ReportErrorUTF8(cx, "Failed to source the shader glError = %d", err);
        return false;
    }

    GL_CALL(this, CompileShader(webglShader->id()));

    webglShader->freeShaderSource();
    free((char *)shaderStr);

    return true;
}

bool JSWebGLRenderingContext::JS_createBuffer(JSContext *cx, JS::CallArgs &args)
{
    GLuint buffer;

    GL_CALL(this, GenBuffers(1, &buffer));

    JSWebGLBuffer *webglBuffer = new JSWebGLBuffer(buffer, this);
    JS::RootedObject ret(cx, JSWebGLBuffer::CreateObject(cx, webglBuffer));

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createFramebuffer(JSContext *cx,
                                                   JS::CallArgs &args)
{
    GLuint buffer;

    GL_CALL(this, GenFramebuffers(1, &buffer));

    JSWebGLFramebuffer *webglBuffer = new JSWebGLFramebuffer(buffer, this);
    JS::RootedObject ret(cx, JSWebGLFramebuffer::CreateObject(cx, webglBuffer));

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createRenderbuffer(JSContext *cx,
                                                    JS::CallArgs &args)
{
    GLuint buffer;

    GL_CALL(this, GenRenderbuffers(1, &buffer));

    JSWebGLRenderbuffer *webglBuffer = new JSWebGLRenderbuffer(buffer, this);
    JS::RootedObject ret(cx,
                         JSWebGLRenderbuffer::CreateObject(cx, webglBuffer));

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createProgram(JSContext *cx,
                                               JS::CallArgs &args)
{
    GLuint program;

    GL_CALL_RET(this, CreateProgram(), program);

    JSWebGLProgram *webglProgram = new JSWebGLProgram(program, this);
    JS::RootedObject ret(cx, JSWebGLProgram::CreateObject(cx, webglProgram));

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createShader(JSContext *cx, JS::CallArgs &args)
{
    GLenum type;
    GLuint cshader;

    if (!ConvertArgs(cx, args, 1, &type)) {
        return false;
    }

    if (type != NGL_VERTEX_SHADER && type != NGL_FRAGMENT_SHADER) {
        JS_ReportErrorUTF8(cx, "Invalid shader type");
        return false;
    }

    GL_CALL_RET(this, CreateShader(type), cshader);

    JSWebGLShader *webglShader = new JSWebGLShader(type, cshader, this);
    JS::RootedObject ret(cx, JSWebGLShader::CreateObject(cx, webglShader));

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createTexture(JSContext *cx,
                                               JS::CallArgs &args)
{
    GLuint texture;

    GL_CALL(this, GenTextures(1, &texture));

    JSWebGLTexture *webglTexture = new JSWebGLTexture(texture, this);
    JS::RootedObject ret(cx, JSWebGLTexture::CreateObject(cx, webglTexture));

    args.rval().setObjectOrNull(ret);

    return true;
}

void JSWebGLRenderingContext::JS_cullFace(GLuint mode)
{
    GL_CALL(this, CullFace(mode));
}

NGL_JS_FN_DELETE_X(deleteBuffer, Buffer)
NGL_JS_FN_DELETE_X(deleteFramebuffer, Framebuffer)
NGL_JS_FN_DELETE_X(deleteProgram, Program)
NGL_JS_FN_DELETE_X(deleteRenderbuffer, Renderbuffer)
NGL_JS_FN_DELETE_X(deleteTexture, Texture)
NGL_JS_FN_DELETE_X(deleteShader, Shader)

void JSWebGLRenderingContext::JS_depthFunc(GLenum func)
{
    GL_CALL(this, DepthFunc((GLenum)func));
}

void JSWebGLRenderingContext::JS_depthMask(bool flag)
{
    GL_CALL(this, DepthMask((GLboolean)flag));
}

bool JSWebGLRenderingContext::JS_depthRange(JSContext *cx, JS::CallArgs &args)
{
    double zNear;
    double zFar;

    if (!ConvertArgs(cx, args, 2, &zNear, &zFar)) {
        return false;
    }

#ifdef NIDIUM_WEBGL_ANGLE
    GL_CALL(this, DepthRangef(zNear, zFar));
#else
    GL_CALL(this, DepthRange(zNear, zFar));
#endif

    return true;
}

void JSWebGLRenderingContext::JS_detachShader(JSWebGLProgram &program, JSWebGLShader &shader)
{
    this->trackAttachedShader(program, shader, false);
    GL_CALL(this, DetachShader(program.id(), shader.id()));
}

void JSWebGLRenderingContext::JS_disable(GLenum cap)
{
    GL_CALL(this, Disable(cap));
}

void JSWebGLRenderingContext::JS_disableVertexAttribArray(GLuint attr)
{
    GL_CALL(this, DisableVertexAttribArray(attr));
}

void JSWebGLRenderingContext::JS_drawArrays(GLenum mode, GLint first, GLsizei count)
{
    GL_CALL(this, DrawArrays(mode, first, count));
}

bool JSWebGLRenderingContext::JS_drawElements(JSContext *cx, JS::CallArgs &args)
{
    GLenum mode;
    GLsizei count;
    GLenum type;
    int64_t offset;

    if (!ConvertArgs(cx, args, 4, &mode, &count, &type, &offset)) {
        return false;
    }

    if (offset < 0 || count < 0) {
        GL_CALL(this, DrawElements(mode, -1, type, nullptr));
        return true;
    }

    GL_CALL(this, DrawElements(mode, count, type, (void *)(intptr_t)offset));

    return true;
}

void JSWebGLRenderingContext::JS_enable(GLuint bits)
{
    GL_CALL(this, Enable(bits));
}

void JSWebGLRenderingContext::JS_enableVertexAttribArray(GLuint attr)
{
    GL_CALL(this, EnableVertexAttribArray(attr));
}

void JSWebGLRenderingContext::JS_finish()
{
    GL_CALL(this, Finish());
}

void JSWebGLRenderingContext::JS_flush()
{
    GL_CALL(this, Flush());
}

JSObject * JSWebGLRenderingContext::JS_getUniformLocation(JSContext *cx, JSWebGLProgram &program, JS::HandleString name)
{
    GLint location;
    JSAutoByteString cname(cx, name);

    GL_CALL_RET(this, GetUniformLocation(program.id(),
                                         SHADER_MAPPED_NAME(cname.ptr()).c_str()), location);

    if (location < 0) {
        return nullptr;
    }

    return JSWebGLUniformLocation::CreateObject(
        cx, new JSWebGLUniformLocation(location));
}

bool JSWebGLRenderingContext::JS_getShaderPrecisionFormat(JSContext *cx,
                                                          JS::CallArgs &args)
{
#define SET_PROP(prop, val) JS_SetProperty(cx, obj, prop, val)
    GLenum shaderType, precisionType;
    GLint crange[2];
    GLint cprecision;

    if (!ConvertArgs(cx, args, 2, &shaderType, &precisionType)) {
        return false;
    }

    JS::RootedObject obj(cx, JSWebGLShaderPrecisionFormat::CreateObject(
                                 cx, new JSWebGLShaderPrecisionFormat()));

    // Since getShaderPrecisionFormat is not available everywhere...
    // (Taken from mozilla GLContext.h)
    crange[0]  = 24;
    crange[1]  = 24;
    cprecision = 0;
    switch (precisionType) {
        case NGL_LOW_FLOAT:
        case NGL_MEDIUM_FLOAT:
        case NGL_HIGH_FLOAT:
            // Assume IEEE 754 precision
            crange[0]  = 127;
            crange[1]  = 127;
            cprecision = 23;
            break;
        case NGL_LOW_INT:
        case NGL_MEDIUM_INT:
        case NGL_HIGH_INT:
            // Some (most) hardware only supports single-precision
            // floating-point
            // numbers,
            // which can accurately represent integers up to +/-16777216
            crange[0]  = 24;
            crange[1]  = 24;
            cprecision = 0;
            break;
        default:
            JS_ReportErrorUTF8(cx, "Invalid precision specified");
            return false;
    }

    JS::RootedValue rangeMin(cx, JS::Int32Value(crange[0]));
    JS::RootedValue rangeMax(cx, JS::Int32Value(crange[1]));
    JS::RootedValue precision(cx, JS::Int32Value(cprecision));

    SET_PROP("rangeMin", rangeMin);
    SET_PROP("rangeMax", rangeMax);
    SET_PROP("precision", precision);

    args.rval().setObjectOrNull(obj);

    return true;
#undef SET_PROP
}

void JSWebGLRenderingContext::JS_framebufferRenderbuffer(GLenum target, GLenum attachement, GLenum renderbuffertarget, JSWebGLRenderbuffer &renderbuffer)
{
    GL_CALL(this,
            FramebufferRenderbuffer(target, attachement, renderbuffertarget,
                                    renderbuffer.id()));
}

bool JSWebGLRenderingContext::JS_framebufferTexture2D(JSContext *cx,
                                                      JS::CallArgs &args)
{
    GLenum target, attachement, textarget;
    GLint level;
    JSWebGLTexture *webglTexture;

    JS::RootedObject texture(cx);
    if (!ConvertArgs(cx, args, 5, &target, &attachement, &textarget, &texture, &level)) {
        return false;
    }

    webglTexture = JSWebGLTexture::GetInstance(texture);
    if (!webglTexture) {
        JS_ReportErrorUTF8(cx, "Invalid argument");
        return false;
    }

    /* As WebGL : a framebuffer can be incomplete while its attachments are
       given, checkFramebufferStatus() tells */
    GL_CALL(this, FramebufferTexture2D(target, attachement, textarget,
                                       webglTexture->id(), level));

    return true;
}

void JSWebGLRenderingContext::JS_frontFace(GLuint mode)
{
    GL_CALL(this, FrontFace(mode));
}

void JSWebGLRenderingContext::JS_generateMipmap(GLenum target)
{
    GL_CALL(this, GenerateMipmap(target));
}

bool JSWebGLRenderingContext::JS_getActiveAttrib(JSContext *cx,
                                                 JS::CallArgs &args)
{
    JSWebGLProgram *webglProgram;
    char name[2048];
    unsigned int type = 0;
    unsigned int index;
    int size = 0;

    JS::RootedObject program(cx);
    if (!ConvertArgs(cx, args, 2, &program, &index)) {
        return false;
    }

    webglProgram = JSWebGLProgram::GetInstance(program);
    if (!webglProgram) {
        JS_ReportErrorUTF8(cx, "Invalid argument");
        return false;
    }

    int err = 0;
    int len;

    name[0] = '\0';

    // Drops the previous errors
    GL_CALL_RET(this, GetError(), err);

    GL_CALL(this, GetActiveAttrib(webglProgram->id(), index, 2048, &len, &size, &type,
                                  name));

    GL_CALL_RET(this, GetError(), err);
    if (err != 0) {
        args.rval().setNull();
        return true;
    }


    JSWebGLActiveInfo *webglActiveInfo = new JSWebGLActiveInfo();
    JS::RootedObject obj(cx,
                         webglActiveInfo->createObject(cx, size, type,
                             SHADER_ORIGINAL_NAME(name).c_str()));

    args.rval().setObjectOrNull(obj);

    return true;
}

bool JSWebGLRenderingContext::JS_getActiveUniform(JSContext *cx,
                                                  JS::CallArgs &args)
{
    JSWebGLProgram *webglProgram;
    GLuint index;

    char name[2048];
    GLsizei length;
    GLint size;
    GLenum type;

    JS::RootedObject program(cx);
    if (!ConvertArgs(cx, args, 2, &program, &index)) {
        return false;
    }

    webglProgram = JSWebGLProgram::GetInstance(program);

    int err = 0;

    name[0] = '\0';

    // Drops the previous errors
    GL_CALL_RET(this, GetError(), err);

    GL_CALL(this, GetActiveUniform(webglProgram->id(), index, 2048, &length, &size,
                                   &type, name));
    GL_CALL_RET(this, GetError(), err);
    if (err != 0) {
        args.rval().setNull();
        return true;
    }

    JSWebGLActiveInfo *webglActiveInfo = new JSWebGLActiveInfo();
    JS::RootedObject obj(cx,
                         webglActiveInfo->createObject(cx, size, type,
                             SHADER_ORIGINAL_NAME(name).c_str()));

    args.rval().setObjectOrNull(obj);

    return true;
}

int32_t JSWebGLRenderingContext::JS_getAttribLocation(JSContext *cx, JSWebGLProgram &program, JS::HandleString attr)
{
    GLint location;
    JSAutoByteString cattr(cx, attr);

    GL_CALL_RET(this, GetAttribLocation(program.id(),
                                        SHADER_MAPPED_NAME(cattr.ptr()).c_str()), location);

    return location;
}

bool JSWebGLRenderingContext::JS_getParameter(JSContext *cx, JS::CallArgs &args)
{
    GLenum name;
    JS::RootedValue value(cx);

    if (!ConvertArgs(cx, args, 1, &name)) {
        return false;
    }

    switch (name) {
        // String
        case NGL_VENDOR:
        case NGL_RENDERER:
            value.setString(JS_NewStringCopyZ(cx, "nidium"));
            break;
        case NGL_UNMASKED_VENDOR_WEBGL:
        case NGL_UNMASKED_RENDERER_WEBGL:
        case NGL_VERSION:
        case NGL_SHADING_LANGUAGE_VERSION: {
            const GLubyte *cstr = nullptr;
            GL_CALL_RET(this, GetString(name == NGL_UNMASKED_VENDOR_WEBGL
                                            ? GL_VENDOR
                                            : name == NGL_UNMASKED_RENDERER_WEBGL
                                                  ? GL_RENDERER
                                                  : name), cstr);
            std::string out = cstr ? (const char *)cstr : "";

            /* As browsers : what libraries parse to know the version */
            if (name == NGL_VERSION) {
                out = (m_Version == 2 ? "WebGL 2.0 (OpenGL ES 3.0 " : "WebGL 1.0 (OpenGL ES 2.0 ") + out + ")";
            } else if (name == NGL_SHADING_LANGUAGE_VERSION) {
                out = (m_Version == 2 ? "WebGL GLSL ES 3.00 (" : "WebGL GLSL ES 1.0 (") + out + ")";
            }

            JS::RootedString str(cx, JS_NewStringCopyZ(cx, out.c_str()));
            if (!str) {
                return false;
            }
            value.setString(str);

            break;
        }
        case NGL_CULL_FACE_MODE:
        case NGL_FRONT_FACE:
        case NGL_ACTIVE_TEXTURE:
        case NGL_STENCIL_FUNC:
        case NGL_STENCIL_FAIL:
        case NGL_STENCIL_PASS_DEPTH_FAIL:
        case NGL_STENCIL_PASS_DEPTH_PASS:
        case NGL_STENCIL_BACK_FUNC:
        case NGL_STENCIL_BACK_FAIL:
        case NGL_STENCIL_BACK_PASS_DEPTH_FAIL:
        case NGL_STENCIL_BACK_PASS_DEPTH_PASS:
        case NGL_DEPTH_FUNC:
        case NGL_BLEND_SRC_RGB:
        case NGL_BLEND_SRC_ALPHA:
        case NGL_BLEND_DST_RGB:
        case NGL_BLEND_DST_ALPHA:
        case NGL_BLEND_EQUATION_RGB:
        case NGL_BLEND_EQUATION_ALPHA:
        case NGL_GENERATE_MIPMAP_HINT: {
            GLint i = 0;
            GL_CALL(this, GetIntegerv(name, &i));
            value.setNumber(uint32_t(i));
            break;
        }
        // Not available in the core profile, see Canvas3DContext::createFBO()
        case NGL_RED_BITS:
        case NGL_GREEN_BITS:
        case NGL_BLUE_BITS:
        case NGL_ALPHA_BITS:
        case NGL_STENCIL_BITS:
            value.setInt32(8);
            break;
        case NGL_DEPTH_BITS:
            value.setInt32(24);
            break;

#ifndef NIDIUM_WEBGL_ANGLE
        // The limits given to the shader translator (ANGLE has them, as GLES does)
        case NGL_MAX_VERTEX_UNIFORM_VECTORS:
        case NGL_MAX_FRAGMENT_UNIFORM_VECTORS:
        case NGL_MAX_VARYING_VECTORS: {
            const ShBuiltInResources *resources
                = Frontend::Context::GetObject<Frontend::Context>(cx)->getShaderResources();

            value.setInt32(name == NGL_MAX_VERTEX_UNIFORM_VECTORS
                               ? resources->MaxVertexUniformVectors
                               : name == NGL_MAX_FRAGMENT_UNIFORM_VECTORS
                                     ? resources->MaxFragmentUniformVectors
                                     : resources->MaxVaryingVectors);
            break;
        }
#endif

        // int
#ifdef NIDIUM_WEBGL_ANGLE
        case NGL_MAX_VERTEX_UNIFORM_VECTORS:
        case NGL_MAX_FRAGMENT_UNIFORM_VECTORS:
        case NGL_MAX_VARYING_VECTORS:
#endif
        case NGL_STENCIL_CLEAR_VALUE:
        case NGL_STENCIL_REF:
        case NGL_STENCIL_BACK_REF:
        case NGL_UNPACK_ALIGNMENT:
        case NGL_PACK_ALIGNMENT:
        case NGL_SUBPIXEL_BITS:
        case NGL_MAX_TEXTURE_SIZE:
        case NGL_MAX_CUBE_MAP_TEXTURE_SIZE:
        case NGL_SAMPLE_BUFFERS:
        case NGL_SAMPLES:
        case NGL_MAX_VERTEX_ATTRIBS:
        case NGL_MAX_COMBINED_TEXTURE_IMAGE_UNITS:
        case NGL_MAX_VERTEX_TEXTURE_IMAGE_UNITS:
        case NGL_MAX_TEXTURE_IMAGE_UNITS:
        case NGL_MAX_RENDERBUFFER_SIZE:
            // case NGL_NUM_COMPRESSED_TEXTURE_FORMATS:
            {
                GLint i = 0;
                GL_CALL(this, GetIntegerv(name, &i));
                value.setInt32(i);
                break;
            }
        case NGL_COMPRESSED_TEXTURE_FORMATS: {
            GLint length;
            GLint *textures;
            uint32_t *data;

            GL_CALL(this,
                    GetIntegerv(GL_NUM_COMPRESSED_TEXTURE_FORMATS, &length));
            JS::RootedObject obj(cx, JS_NewUint32Array(cx, length));
            textures = (GLint *)malloc(sizeof(GLint) * length);

            if (!obj || !textures) {
                if (textures != NULL) {
                    free(textures);
                }
                JS_ReportOutOfMemory(cx);
                return false;
            }

            GL_CALL(this, GetIntegerv(GL_COMPRESSED_TEXTURE_FORMATS, textures));

            bool shared;
            {
                JS::AutoCheckCannotGC nogc;
                data = JS_GetUint32ArrayData(obj, &shared, nogc);
            }
            memcpy(data, textures, length * sizeof(GLint));
            free(textures);

            value.setObjectOrNull(obj);
            break;
        }

        // unsigned int
        case NGL_STENCIL_BACK_VALUE_MASK:
        case NGL_STENCIL_BACK_WRITEMASK:
        case NGL_STENCIL_VALUE_MASK:
        case NGL_STENCIL_WRITEMASK: {
            GLint i = 0; // the GL api (glGetIntegerv) only does signed ints
            GL_CALL(this, GetIntegerv(name, &i));
            GLuint i_unsigned(i); // this is where -1 becomes 2^32-1
            double i_double(
                i_unsigned); // pass as FP value to allow large values
                             // such as 2^32-1.
            value.setDouble(i_double);
            break;
        }

// float
        case NGL_DEPTH_CLEAR_VALUE:
        case NGL_LINE_WIDTH:
        case NGL_POLYGON_OFFSET_FACTOR:
        case NGL_POLYGON_OFFSET_UNITS:
        case NGL_SAMPLE_COVERAGE_VALUE: {
            GLfloat f = 0.f;
            GL_CALL(this, GetFloatv(name, &f));
            value.setDouble(f);
            break;
        }

        // bool
        case NGL_SAMPLE_ALPHA_TO_COVERAGE:
        case NGL_BLEND:
        case NGL_DEPTH_TEST:
        case NGL_STENCIL_TEST:
        case NGL_CULL_FACE:
        case NGL_DITHER:
        case NGL_POLYGON_OFFSET_FILL:
        case NGL_SCISSOR_TEST:
        case NGL_SAMPLE_COVERAGE_INVERT:
        case NGL_DEPTH_WRITEMASK: {
            GLboolean b = 0;
            GL_CALL(this, GetBooleanv(name, &b));
            value.setBoolean(b);
            break;
        }

        // bool, WebGL-specific
        case NGL_UNPACK_FLIP_Y_WEBGL:
            value.setBoolean(
                this->hasFlag(Canvas3DContext::kUNPACK_FLIP_Y_WEBGL_Flag));
            break;
        case NGL_UNPACK_PREMULTIPLY_ALPHA_WEBGL:
            value.setBoolean(this->hasFlag(
                Canvas3DContext::kUNPACK_PREMULTIPLY_ALPHA_WEBGL_Flag));
            break;

        // uint, WebGL-specific
        case NGL_UNPACK_COLORSPACE_CONVERSION_WEBGL:
            value.setInt32(GL_NONE);
            break;

        // Complex values
        case NGL_DEPTH_RANGE:              // 2 floats
        case NGL_ALIASED_POINT_SIZE_RANGE: // 2 floats
        case NGL_ALIASED_LINE_WIDTH_RANGE: // 2 floats
        {
            GLfloat fv[2] = { 0 };
            JS::RootedObject obj(cx, JS_NewFloat32Array(cx, 2));
            float *data;

            if (!obj) {
                JS_ReportOutOfMemory(cx);
                return false;
            }

#ifdef NIDIUM_WEBGL_ANGLE
            GL_CALL(this, GetFloatv(name, fv));
#else
            // It has another name in the core profile
            GL_CALL(this, GetFloatv(name == NGL_ALIASED_POINT_SIZE_RANGE
                                        ? GL_POINT_SIZE_RANGE
                                        : name, fv));
#endif

            bool shared;
            {
                JS::AutoCheckCannotGC nogc;
                data = JS_GetFloat32ArrayData(obj, &shared, nogc);
            }
            memcpy(data, fv, 2 * sizeof(float));
            value.setObjectOrNull(obj);
            break;
        }

        case NGL_COLOR_CLEAR_VALUE: // 4 floats
        case NGL_BLEND_COLOR:       // 4 floats
        {
            GLfloat fv[4] = { 0 };
            JS::RootedObject obj(cx, JS_NewFloat32Array(cx, 4));
            float *data;

            if (!obj) {
                JS_ReportOutOfMemory(cx);
                return false;
            }

            GL_CALL(this, GetFloatv(name, fv));

            bool shared;
            {
                JS::AutoCheckCannotGC nogc;
                data = JS_GetFloat32ArrayData(obj, &shared, nogc);
            }
            memcpy(data, fv, 4 * sizeof(GLfloat));
            value.setObjectOrNull(obj);
            break;
        }

        case NGL_MAX_VIEWPORT_DIMS: // 2 ints
        {
            GLint iv[2] = { 0 };
            JS::RootedObject obj(cx, JS_NewInt32Array(cx, 2));
            int32_t *data;

            if (!obj) {
                JS_ReportOutOfMemory(cx);
                return false;
            }

            GL_CALL(this, GetIntegerv(name, iv));

            bool shared;
            {
                JS::AutoCheckCannotGC nogc;
                data = JS_GetInt32ArrayData(obj, &shared, nogc);
            }
            memcpy(data, iv, 2 * sizeof(GLint));
            value.setObjectOrNull(obj);
            break;
        }

        case NGL_SCISSOR_BOX: // 4 ints
        case NGL_VIEWPORT:    // 4 ints
        {
            GLint iv[4] = { 0 };
            JS::RootedObject obj(cx, JS_NewInt32Array(cx, 4));
            int32_t *data;

            if (!obj) {
                JS_ReportOutOfMemory(cx);
                return false;
            }

            GL_CALL(this, GetIntegerv(name, iv));
            bool shared;
            {
                JS::AutoCheckCannotGC nogc;
                data = JS_GetInt32ArrayData(obj, &shared, nogc);
            }
            memcpy(data, iv, 4 * sizeof(GLint));
            value.setObjectOrNull(obj);
            break;
        }

        case NGL_COLOR_WRITEMASK: // 4 bools
        {
            GLboolean gl_bv[4] = { 0 };

            GL_CALL(this, GetBooleanv(name, gl_bv));
            JS::RootedObject obj(cx, JS::NewArrayObject(cx, 4));
            if (!obj.get()) {
                JS_ReportOutOfMemory(cx);
                return false;
            }
            size_t i;
            for (i = 0; i < 4; i++) {
                JS::RootedId id(cx, JS::PropertyKey::Int(i));
                JS::RootedValue bVal(cx, JS::BooleanValue((bool)gl_bv[i]));
                JS_SetPropertyById(cx, obj, id, bVal);
            }
            value.setObjectOrNull(obj);
            break;
        }

        // The objects bound with a single target
        case NGL_CURRENT_PROGRAM:
        case NGL_VERTEX_ARRAY_BINDING: {
            JS::RootedObject thisobj(cx, this->getJSObject());
            value = JSUtils::GetSlot(thisobj, name == NGL_CURRENT_PROGRAM
                                                  ? WebGLResource::kProgram
                                                  : WebGLResource::kVertexArray);
            if (!value.isObject()) {
                value.setNull();
            }
            break;
        }

        // TODO
        case NGL_ARRAY_BUFFER_BINDING:
            value = this->boundObject(cx, WebGLResource::kBuffer, name, NGL_ARRAY_BUFFER);
            break;
        case NGL_ELEMENT_ARRAY_BUFFER_BINDING:
            value = this->boundObject(cx, WebGLResource::kBuffer, name, NGL_ELEMENT_ARRAY_BUFFER);
            break;
        case NGL_RENDERBUFFER_BINDING:
            value = this->boundObject(cx, WebGLResource::kRenderbuffer, name, NGL_RENDERBUFFER);
            break;
        case NGL_FRAMEBUFFER_BINDING:
            value = this->boundObject(cx, WebGLResource::kFramebuffer, name, NGL_FRAMEBUFFER);
            break;
        case NGL_TEXTURE_BINDING_2D:
            value = this->boundObject(cx, WebGLResource::kTexture, name,
                                      this->textureKey(NGL_TEXTURE_2D));
            break;
        case NGL_TEXTURE_BINDING_CUBE_MAP:
            value = this->boundObject(cx, WebGLResource::kTexture, name,
                                      this->textureKey(NGL_TEXTURE_CUBE_MAP));
            break;

        default:
            /* The numbers and booleans of WebGL 2 and of the extensions */
            if (!this->getParameter2(cx, name, &value)) {
                return false;
            }
            break;
    }

    args.rval().set(value);

    return true;
}

JS::Value JSWebGLRenderingContext::JS_getProgramParameter(JSWebGLProgram &program, GLenum param)
{
    GLint status;

    if (param == NGL_COMPLETION_STATUS_KHR) {
        return JS::BooleanValue(true);
    }

    GL_CALL(this, GetProgramiv(program.id(), param, &status));

    switch (param) {
        case GL_DELETE_STATUS:
        case GL_LINK_STATUS:
        case GL_VALIDATE_STATUS:
            return JS::BooleanValue((bool)(GLboolean)status);
        default:
            return JS::Int32Value(status);
    }
}

JSString * JSWebGLRenderingContext::JS_getProgramInfoLog(JSContext *cx, JSWebGLProgram &program)
{
    GLsizei max = 0;
    GLsizei length = 0;
    GLchar *clog;

    GL_CALL(this, GetProgramiv(program.id(), GL_INFO_LOG_LENGTH, &max));

    if (max <= 0) {
        return JS_GetEmptyString(cx);
    }

    clog = (GLchar *)malloc(max);
    GL_CALL(this, GetProgramInfoLog(program.id(), max, &length, clog));
    JSString *log = JS_NewStringCopyN(cx, clog, length);
    free(clog);

    return log;
}

JS::Value JSWebGLRenderingContext::JS_getShaderParameter(JSWebGLShader &shader, GLenum pname)
{
    GLint param = 0;

    if (pname == NGL_COMPILE_STATUS && shader.m_TranslateFailed) {
        return JS::BooleanValue(false);
    }

    if (pname == NGL_COMPLETION_STATUS_KHR) {
        return JS::BooleanValue(true);
    }

    GL_CALL(this, GetShaderiv(shader.id(), pname, &param));

    switch (pname) {
        case NGL_COMPILE_STATUS:
        case NGL_DELETE_STATUS:
            return JS::BooleanValue(param != 0);
        default:
            return JS::Int32Value(param);
    }
}

JSString * JSWebGLRenderingContext::JS_getShaderInfoLog(JSContext *cx, JSWebGLShader &shader)
{
    GLsizei length = 0;
    GLsizei max = 0;
    GLchar *clog;

    if (shader.m_TranslateFailed) {
        return JS_NewStringCopyZ(cx, shader.m_TranslateLog.c_str());
    }

    GL_CALL(this, GetShaderiv(shader.id(), GL_INFO_LOG_LENGTH, &max));

    if (max <= 0) {
        return JS_GetEmptyString(cx);
    }

    clog = (GLchar *)malloc(max);
    GL_CALL(this, GetShaderInfoLog(shader.id(), max, &length, clog));
    JSString *log = JS_NewStringCopyN(cx, clog, length);
    free(clog);

    return log;
}

void JSWebGLRenderingContext::JS_lineWidth(double width)
{
    /* Wide lines don't exist in the core profile, and are optional in WebGL */
    GL_CALL(this, LineWidth(width > 1 ? 1.f : (GLfloat)width));
}

void JSWebGLRenderingContext::JS_linkProgram(JSWebGLProgram &program)
{
    GL_CALL(this, LinkProgram(program.id()));
}

bool JSWebGLRenderingContext::JS_pixelStorei(JSContext *cx, JS::CallArgs &args)
{
    GLuint param;
    GLint value;

    if (!ConvertArgs(cx, args, 2, &param, &value)) {
        return false;
    }

    switch (param) {
        case NGL_UNPACK_FLIP_Y_WEBGL: {
            if (value) {
                this->addFlag(Canvas3DContext::kUNPACK_FLIP_Y_WEBGL_Flag);
            } else {
                this->removeFlag(Canvas3DContext::kUNPACK_FLIP_Y_WEBGL_Flag);
            }
            break;
        }
        case NGL_UNPACK_PREMULTIPLY_ALPHA_WEBGL: {
            if (value) {
                this->addFlag(
                    Canvas3DContext::kUNPACK_PREMULTIPLY_ALPHA_WEBGL_Flag);
            } else {
                this->removeFlag(
                    Canvas3DContext::kUNPACK_PREMULTIPLY_ALPHA_WEBGL_Flag);
            }
            break;
        }
        case NGL_UNPACK_COLORSPACE_CONVERSION_WEBGL:
            JS_ReportErrorUTF8(cx, "Not implemented");
            return false;
            break;
        default:
            GL_CALL(this, PixelStorei(param, value));
            break;
    }

    return true;
}

void JSWebGLRenderingContext::JS_renderbufferStorage(GLenum target, GLenum internalFormat, GLsizei width, GLsizei height)
{
    GL_CALL(this, RenderbufferStorage(target, internalFormat, width, height));
}

void JSWebGLRenderingContext::JS_scissor(GLint x, GLint y, GLsizei width, GLsizei height)
{
    GL_CALL(this, Scissor(x, y, width, height));
}

void JSWebGLRenderingContext::JS_shaderSource(JSWebGLShader &shader, JS::HandleString source)
{
    shader.setShaderSource(source);
}

bool JSWebGLRenderingContext::JS_texImage2D(JSContext *cx, JS::CallArgs &args)
{
    return this->texImage(cx, args, 2, false);
}


void JSWebGLRenderingContext::JS_texParameteri(GLuint target, GLuint pname, GLuint param)
{
    GL_CALL(this, TexParameteri(target, pname, param));
}

// {{{ Helpers for uniformXXX, uniformMatrixXXX, vertexAttribXXX
static JSWebGLUniformLocation *NGL_uniformLocation(JSContext *cx,
                                                   JS::HandleValue val)
{
    JSWebGLUniformLocation *webglLocation = nullptr;

    if (val.isObject()) {
        JS::RootedObject location(cx, &val.toObject());
        webglLocation = JSWebGLUniformLocation::GetInstance(location);
    }

    if (!webglLocation) {
        JS_ReportErrorUTF8(cx, "Invalid argument");
    }

    return webglLocation;
}

/*
    Gives the content of |val| : a typed array of the right type, or a plain
    array that is converted to one. |holder| owns the data, the caller must
    not run JS until it's done with it.
*/
template <typename T, typename IsFn, typename NewFn, typename DataFn>
static bool NGL_arrayData(JSContext *cx, JS::HandleValue val,
                          JS::MutableHandleObject holder, T **data,
                          GLsizei *length, const char *typeName, IsFn isType,
                          NewFn newFromArray, DataFn getData)
{
    bool isarray = false, shared;

    if (val.isObject()) {
        JS::RootedObject array(cx, &val.toObject());

        if (isType(array)) {
            holder.set(array);
        } else {
            if (!JS::IsArrayObject(cx, array, &isarray)) {
                return false;
            }
            if (isarray) {
                holder.set(newFromArray(cx, array));
                if (!holder) {
                    return false;
                }
            }
        }
    }

    if (!holder) {
        JS_ReportErrorUTF8(cx, "Array is not a %s array", typeName);
        return false;
    }

    JS::AutoCheckCannotGC nogc;
    *data   = static_cast<T *>(getData(holder, &shared, nogc));
    *length = static_cast<GLsizei>(JS_GetTypedArrayLength(holder));

    return true;
}

static bool NGL_floatArray(JSContext *cx, JS::HandleValue val,
                           JS::MutableHandleObject holder, GLfloat **data,
                           GLsizei *length)
{
    return NGL_arrayData(cx, val, holder, data, length, "Float32",
        [](JSObject *obj) { return JS_IsFloat32Array(obj); },
        [](JSContext *cx, JS::HandleObject arr) {
            return JS_NewFloat32ArrayFromArray(cx, arr);
        },
        [](JSObject *obj, bool *shared, const JS::AutoRequireNoGC &nogc) {
            return JS_GetFloat32ArrayData(obj, shared, nogc);
        });
}

static bool NGL_intArray(JSContext *cx, JS::HandleValue val,
                         JS::MutableHandleObject holder, GLint **data,
                         GLsizei *length)
{
    return NGL_arrayData(cx, val, holder, data, length, "Int32",
        [](JSObject *obj) { return JS_IsInt32Array(obj); },
        [](JSContext *cx, JS::HandleObject arr) {
            return JS_NewInt32ArrayFromArray(cx, arr);
        },
        [](JSObject *obj, bool *shared, const JS::AutoRequireNoGC &nogc) {
            return JS_GetInt32ArrayData(obj, shared, nogc);
        });
}

/*
    The srcOffset and srcLength of WebGL 2, arguments |index| and |index| + 1 :
    the part of the array to use. False (with an error) if it's out of it.
*/
template <typename T>
static bool NGL_subRange(JSContext *cx, JS::CallArgs &args, unsigned index,
                         T **data, GLsizei *length)
{
    uint32_t offset = 0, count = 0;

    if (args.length() > index && !JS::ToUint32(cx, args[index], &offset)) {
        return false;
    }
    if (args.length() > index + 1 && !JS::ToUint32(cx, args[index + 1], &count)) {
        return false;
    }

    if (offset > static_cast<uint32_t>(*length)
        || (count && count > static_cast<uint32_t>(*length) - offset)) {
        JS_ReportErrorUTF8(cx, "Invalid srcOffset or srcLength");
        return false;
    }

    *data += offset;
    *length = count ? count : *length - offset;

    return true;
}

bool NGL_uniformxf(Canvas3DContext *glctx,
                   JSContext *cx,
                   JS::CallArgs &args,
                   int nb)
{
    double v[4] = { 0., 0., 0., 0. };

    if (nb < 1 || nb > 4 || args.length() < static_cast<unsigned>(nb) + 1) {
        JS_ReportErrorUTF8(cx, "uniform%df() needs %d arguments", nb, nb + 1);
        return false;
    }

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args[0].isNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args[0]);
    if (!webglLocation) {
        return false;
    }

    for (int i = 0; i < nb; i++) {
        if (!JS::ToNumber(cx, args[i + 1], &v[i])) {
            return false;
        }
    }

    GLfloat x = static_cast<GLfloat>(v[0]), y = static_cast<GLfloat>(v[1]),
            z = static_cast<GLfloat>(v[2]), w = static_cast<GLfloat>(v[3]);

    switch (nb) {
        case 1:
            GL_CALL(glctx, Uniform1f(webglLocation->get(), x));
            break;
        case 2:
            GL_CALL(glctx, Uniform2f(webglLocation->get(), x, y));
            break;
        case 3:
            GL_CALL(glctx, Uniform3f(webglLocation->get(), x, y, z));
            break;
        case 4:
            GL_CALL(glctx, Uniform4f(webglLocation->get(), x, y, z, w));
            break;
    }

    return true;
}

bool NGL_uniformxfv(Canvas3DContext *glctx,
                    JSContext *cx,
                    JS::CallArgs &args,
                    int nb)
{
    GLsizei length;
    GLfloat *carray;
    JS::RootedObject holder(cx);

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args.get(0).isNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation
        || !NGL_floatArray(cx, args.get(1), &holder, &carray, &length)
        || !NGL_subRange(cx, args, 2, &carray, &length)) {
        return false;
    }

    switch (nb) {
        case 1:
            GL_CALL(glctx, Uniform1fv(webglLocation->get(), length, carray));
            break;
        case 2:
            GL_CALL(glctx,
                    Uniform2fv(webglLocation->get(), length / 2, carray));
            break;
        case 3:
            GL_CALL(glctx,
                    Uniform3fv(webglLocation->get(), length / 3, carray));
            break;
        case 4:
            GL_CALL(glctx,
                    Uniform4fv(webglLocation->get(), length / 4, carray));
            break;
    }

    return true;
}

bool NGL_uniformxi(Canvas3DContext *glctx,
                   JSContext *cx,
                   JS::CallArgs &args,
                   int nb)
{
    int32_t v[4] = { 0, 0, 0, 0 };

    if (nb < 1 || nb > 4 || args.length() < static_cast<unsigned>(nb) + 1) {
        JS_ReportErrorUTF8(cx, "uniform%di() needs %d arguments", nb, nb + 1);
        return false;
    }

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args[0].isNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args[0]);
    if (!webglLocation) {
        return false;
    }

    for (int i = 0; i < nb; i++) {
        if (!JS::ToInt32(cx, args[i + 1], &v[i])) {
            return false;
        }
    }

    switch (nb) {
        case 1:
            GL_CALL(glctx, Uniform1i(webglLocation->get(), v[0]));
            break;
        case 2:
            GL_CALL(glctx, Uniform2i(webglLocation->get(), v[0], v[1]));
            break;
        case 3:
            GL_CALL(glctx, Uniform3i(webglLocation->get(), v[0], v[1], v[2]));
            break;
        case 4:
            GL_CALL(glctx,
                    Uniform4i(webglLocation->get(), v[0], v[1], v[2], v[3]));
            break;
    }

    return true;
}

bool NGL_uniformxiv(Canvas3DContext *glctx,
                    JSContext *cx,
                    JS::CallArgs &args,
                    int nb)
{
    GLsizei length;
    GLint *carray;
    JS::RootedObject holder(cx);

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args.get(0).isNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation
        || !NGL_intArray(cx, args.get(1), &holder, &carray, &length)
        || !NGL_subRange(cx, args, 2, &carray, &length)) {
        return false;
    }

    if (nb == 1) {
        GL_CALL(glctx, Uniform1iv(webglLocation->get(), length, carray));
    } else if (nb == 2) {
        GL_CALL(glctx, Uniform2iv(webglLocation->get(), length / 2, carray));
    } else if (nb == 3) {
        GL_CALL(glctx, Uniform3iv(webglLocation->get(), length / 3, carray));
    } else if (nb == 4) {
        GL_CALL(glctx, Uniform4iv(webglLocation->get(), length / 4, carray));
    }

    return true;
}

bool NGL_uniformMatrixxfv(Canvas3DContext *glctx,
                          JSContext *cx,
                          JS::CallArgs &args,
                          int nb)
{
    GLsizei length;
    GLfloat *carray;
    JS::RootedObject holder(cx);

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args.get(0).isNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation) {
        return false;
    }

    GLboolean transpose = JS::ToBoolean(args.get(1));

    if (!NGL_floatArray(cx, args.get(2), &holder, &carray, &length)
        || !NGL_subRange(cx, args, 3, &carray, &length)) {
        return false;
    }

    /* Number of matrices in the array */
    GLsizei count = length / (nb * nb);

    switch (nb) {
        case 2:
            GL_CALL(glctx, UniformMatrix2fv(webglLocation->get(), count,
                                            transpose, carray));
            break;
        case 3:
            GL_CALL(glctx, UniformMatrix3fv(webglLocation->get(), count,
                                            transpose, carray));
            break;
        case 4:
            GL_CALL(glctx, UniformMatrix4fv(webglLocation->get(), count,
                                            transpose, carray));
            break;
    }

    return true;
}

bool NGL_vertexAttribxf(Canvas3DContext *glctx,
                        JSContext *cx,
                        JS::CallArgs &args,
                        int nb)
{
    GLuint index;
    double v[4] = { 0., 0., 0., 0. };

    if (nb < 1 || nb > 4 || args.length() < static_cast<unsigned>(nb) + 1) {
        JS_ReportErrorUTF8(cx, "vertexAttrib%df() needs %d arguments", nb,
                           nb + 1);
        return false;
    }

    if (!JS::ToUint32(cx, args[0], &index)) {
        return false;
    }

    for (int i = 0; i < nb; i++) {
        if (!JS::ToNumber(cx, args[i + 1], &v[i])) {
            return false;
        }
    }

    GLfloat v0 = static_cast<GLfloat>(v[0]), v1 = static_cast<GLfloat>(v[1]),
            v2 = static_cast<GLfloat>(v[2]), v3 = static_cast<GLfloat>(v[3]);

    switch (nb) {
        case 1:
            GL_CALL(glctx, VertexAttrib1f(index, v0));
            break;
        case 2:
            GL_CALL(glctx, VertexAttrib2f(index, v0, v1));
            break;
        case 3:
            GL_CALL(glctx, VertexAttrib3f(index, v0, v1, v2));
            break;
        case 4:
            GL_CALL(glctx, VertexAttrib4f(index, v0, v1, v2, v3));
            break;
    }

    return true;
}

bool NGL_vertexAttribxfv(Canvas3DContext *glctx,
                         JSContext *cx,
                         JS::CallArgs &args,
                         int nb)
{
    GLuint index;
    GLfloat *carray;
    GLsizei length;
    JS::RootedObject holder(cx);

    if (!args.get(0).isNumber()) {
        JS_ReportErrorUTF8(cx, "Invalid argument");
        return false;
    }

    if (!JS::ToUint32(cx, args[0], &index)
        || !NGL_floatArray(cx, args.get(1), &holder, &carray, &length)) {
        return false;
    }

    if (length < nb) {
        JS_ReportErrorUTF8(cx, "vertexAttrib%dfv() needs an array of %d values",
                           nb, nb);
        return false;
    }

    switch (nb) {
        case 1:
            GL_CALL(glctx, VertexAttrib1fv(index, carray));
            break;
        case 2:
            GL_CALL(glctx, VertexAttrib2fv(index, carray));
            break;
        case 3:
            GL_CALL(glctx, VertexAttrib3fv(index, carray));
            break;
        case 4:
            GL_CALL(glctx, VertexAttrib4fv(index, carray));
            break;
    }

    return true;
}
// }}}

// {{{ WebGL 2 : unsigned uniforms, matrices that aren't square, integer attributes
#ifndef NIDIUM_WEBGL_ANGLE
static bool NGL_uintArray(JSContext *cx, JS::HandleValue val,
                          JS::MutableHandleObject holder, GLuint **data,
                          GLsizei *length)
{
    return NGL_arrayData(cx, val, holder, data, length, "Uint32",
        [](JSObject *obj) { return JS_IsUint32Array(obj); },
        [](JSContext *cx, JS::HandleObject arr) {
            return JS_NewUint32ArrayFromArray(cx, arr);
        },
        [](JSObject *obj, bool *shared, const JS::AutoRequireNoGC &nogc) {
            return JS_GetUint32ArrayData(obj, shared, nogc);
        });
}

static bool NGL_uniformxui(Canvas3DContext *glctx, JSContext *cx,
                           JS::CallArgs &args, int nb)
{
    uint32_t v[4] = { 0, 0, 0, 0 };

    if (args.length() < static_cast<unsigned>(nb) + 1) {
        JS_ReportErrorUTF8(cx, "uniform%dui() needs %d arguments", nb, nb + 1);
        return false;
    }

    if (args[0].isNullOrUndefined()) {
        return true;
    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args[0]);
    if (!webglLocation) {
        return false;
    }

    for (int i = 0; i < nb; i++) {
        if (!JS::ToUint32(cx, args[i + 1], &v[i])) {
            return false;
        }
    }

    GLint loc = webglLocation->get();

    switch (nb) {
        case 1: GL_CALL(glctx, Uniform1ui(loc, v[0])); break;
        case 2: GL_CALL(glctx, Uniform2ui(loc, v[0], v[1])); break;
        case 3: GL_CALL(glctx, Uniform3ui(loc, v[0], v[1], v[2])); break;
        case 4: GL_CALL(glctx, Uniform4ui(loc, v[0], v[1], v[2], v[3])); break;
    }

    return true;
}

static bool NGL_uniformxuiv(Canvas3DContext *glctx, JSContext *cx,
                            JS::CallArgs &args, int nb)
{
    GLsizei length;
    GLuint *carray;
    JS::RootedObject holder(cx);

    if (args.get(0).isNullOrUndefined()) {
        return true;
    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation
        || !NGL_uintArray(cx, args.get(1), &holder, &carray, &length)
        || !NGL_subRange(cx, args, 2, &carray, &length)) {
        return false;
    }

    GLint loc = webglLocation->get();

    switch (nb) {
        case 1: GL_CALL(glctx, Uniform1uiv(loc, length, carray)); break;
        case 2: GL_CALL(glctx, Uniform2uiv(loc, length / 2, carray)); break;
        case 3: GL_CALL(glctx, Uniform3uiv(loc, length / 3, carray)); break;
        case 4: GL_CALL(glctx, Uniform4uiv(loc, length / 4, carray)); break;
    }

    return true;
}

/* uniformMatrixCxRfv() : |cols| columns of |rows| values */
static bool NGL_uniformMatrixCxR(Canvas3DContext *glctx, JSContext *cx,
                                 JS::CallArgs &args, int cols, int rows)
{
    GLsizei length;
    GLfloat *carray;
    JS::RootedObject holder(cx);

    if (args.get(0).isNullOrUndefined()) {
        return true;
    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation) {
        return false;
    }

    GLboolean transpose = JS::ToBoolean(args.get(1));

    if (!NGL_floatArray(cx, args.get(2), &holder, &carray, &length)
        || !NGL_subRange(cx, args, 3, &carray, &length)) {
        return false;
    }

    GLsizei count = length / (cols * rows);
    GLint loc     = webglLocation->get();

    switch (cols * 10 + rows) {
        case 23: GL_CALL(glctx, UniformMatrix2x3fv(loc, count, transpose, carray)); break;
        case 32: GL_CALL(glctx, UniformMatrix3x2fv(loc, count, transpose, carray)); break;
        case 24: GL_CALL(glctx, UniformMatrix2x4fv(loc, count, transpose, carray)); break;
        case 42: GL_CALL(glctx, UniformMatrix4x2fv(loc, count, transpose, carray)); break;
        case 34: GL_CALL(glctx, UniformMatrix3x4fv(loc, count, transpose, carray)); break;
        case 43: GL_CALL(glctx, UniformMatrix4x3fv(loc, count, transpose, carray)); break;
    }

    return true;
}

#define NGL_UNIFORM_FN(NAME, CALL)                                            \
    bool JSWebGLRenderingContext::JS_##NAME(JSContext *cx, JS::CallArgs &args) \
    {                                                                         \
        return CALL;                                                          \
    }

NGL_UNIFORM_FN(uniform1ui, NGL_uniformxui(this, cx, args, 1))
NGL_UNIFORM_FN(uniform2ui, NGL_uniformxui(this, cx, args, 2))
NGL_UNIFORM_FN(uniform3ui, NGL_uniformxui(this, cx, args, 3))
NGL_UNIFORM_FN(uniform4ui, NGL_uniformxui(this, cx, args, 4))
NGL_UNIFORM_FN(uniform1uiv, NGL_uniformxuiv(this, cx, args, 1))
NGL_UNIFORM_FN(uniform2uiv, NGL_uniformxuiv(this, cx, args, 2))
NGL_UNIFORM_FN(uniform3uiv, NGL_uniformxuiv(this, cx, args, 3))
NGL_UNIFORM_FN(uniform4uiv, NGL_uniformxuiv(this, cx, args, 4))
NGL_UNIFORM_FN(uniformMatrix2x3fv, NGL_uniformMatrixCxR(this, cx, args, 2, 3))
NGL_UNIFORM_FN(uniformMatrix3x2fv, NGL_uniformMatrixCxR(this, cx, args, 3, 2))
NGL_UNIFORM_FN(uniformMatrix2x4fv, NGL_uniformMatrixCxR(this, cx, args, 2, 4))
NGL_UNIFORM_FN(uniformMatrix4x2fv, NGL_uniformMatrixCxR(this, cx, args, 4, 2))
NGL_UNIFORM_FN(uniformMatrix3x4fv, NGL_uniformMatrixCxR(this, cx, args, 3, 4))
NGL_UNIFORM_FN(uniformMatrix4x3fv, NGL_uniformMatrixCxR(this, cx, args, 4, 3))

bool JSWebGLRenderingContext::JS_vertexAttribI4iv(JSContext *cx, JS::CallArgs &args)
{
    GLuint index;
    GLint *carray;
    GLsizei length;
    JS::RootedObject holder(cx);

    if (!JS::ToUint32(cx, args.get(0), &index)
        || !NGL_intArray(cx, args.get(1), &holder, &carray, &length)
        || !NGL_subRange(cx, args, 2, &carray, &length)) {
        return false;
    }

    if (length < 4) {
        JS_ReportErrorUTF8(cx, "vertexAttribI4iv() needs an array of 4 values");
        return false;
    }

    GL_CALL(this, VertexAttribI4iv(index, carray));

    return true;
}

bool JSWebGLRenderingContext::JS_vertexAttribI4uiv(JSContext *cx, JS::CallArgs &args)
{
    GLuint index;
    GLuint *carray;
    GLsizei length;
    JS::RootedObject holder(cx);

    if (!JS::ToUint32(cx, args.get(0), &index)
        || !NGL_uintArray(cx, args.get(1), &holder, &carray, &length)
        || !NGL_subRange(cx, args, 2, &carray, &length)) {
        return false;
    }

    if (length < 4) {
        JS_ReportErrorUTF8(cx, "vertexAttribI4uiv() needs an array of 4 values");
        return false;
    }

    GL_CALL(this, VertexAttribI4uiv(index, carray));

    return true;
}
#endif
// }}}

bool JSWebGLRenderingContext::JS_uniform1f(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxf(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_uniform1fv(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxfv(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_uniform1i(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxi(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_uniform1iv(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxiv(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_uniform2f(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxf(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniform2fv(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxfv(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniform2i(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxi(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniform2iv(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxiv(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniform3f(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxf(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniform3fv(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxfv(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniform3i(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxi(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniform3iv(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxiv(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniform4f(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxf(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_uniform4fv(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxfv(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_uniform4i(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxi(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_uniform4iv(JSContext *cx, JS::CallArgs &args)
{
    return NGL_uniformxiv(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_uniformMatrix2fv(JSContext *cx,
                                                  JS::CallArgs &args)
{
    return NGL_uniformMatrixxfv(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniformMatrix3fv(JSContext *cx,
                                                  JS::CallArgs &args)
{
    return NGL_uniformMatrixxfv(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniformMatrix4fv(JSContext *cx,
                                                  JS::CallArgs &args)
{
    return NGL_uniformMatrixxfv(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_vertexAttrib1f(JSContext *cx,
                                                JS::CallArgs &args)
{
    return NGL_vertexAttribxf(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_vertexAttrib1fv(JSContext *cx,
                                                 JS::CallArgs &args)
{
    return NGL_vertexAttribxfv(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_vertexAttrib2f(JSContext *cx,
                                                JS::CallArgs &args)
{
    return NGL_vertexAttribxf(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_vertexAttrib2fv(JSContext *cx,
                                                 JS::CallArgs &args)
{
    return NGL_vertexAttribxfv(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_vertexAttrib3f(JSContext *cx,
                                                JS::CallArgs &args)
{
    return NGL_vertexAttribxf(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_vertexAttrib3fv(JSContext *cx,
                                                 JS::CallArgs &args)
{
    return NGL_vertexAttribxfv(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_vertexAttrib4f(JSContext *cx,
                                                JS::CallArgs &args)
{
    return NGL_vertexAttribxf(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_vertexAttrib4fv(JSContext *cx,
                                                 JS::CallArgs &args)
{
    return NGL_vertexAttribxfv(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_vertexAttribPointer(JSContext *cx,
                                                     JS::CallArgs &args)
{
    GLuint attr;
    GLint size;
    GLenum type;
    GLsizei stride;
    int64_t offset;
    bool normalized;

    if (!ConvertArgs(cx, args, 6, &attr, &size, &type, &normalized, &stride, &offset)) {
        return false;
    }

    if (offset < 0) {
        JS_ReportErrorUTF8(cx, "Invalid offset in vertexAttribPointer");
        return false;
    }

    if (type == NGL_HALF_FLOAT_OES) {
        type = GL_HALF_FLOAT;
    }

    GL_CALL(this, VertexAttribPointer(attr, size, type, (GLboolean)normalized,
                                      stride, (void *)(intptr_t)offset));

    return true;
}

void JSWebGLRenderingContext::JS_useProgram(JSContext *cx, JSWebGLProgram *program)
{
    if (program == nullptr) {
        JS::RootedObject thisobj(cx, this->getJSObject());
        JSWebGLProgram::Unbind(thisobj, WebGLResource::kProgram);
        GL_CALL(this, UseProgram(0));
        return;
    }

    program->bind();

    GL_CALL(this, UseProgram(program->id()));
}

void JSWebGLRenderingContext::JS_viewport(GLint x, GLint y, GLint w, GLint h)
{
    float ratio = SystemInterface::GetInstance()->backingStorePixelRatio();

    GL_CALL(this, Viewport(x * ratio, y * ratio, w * ratio, h * ratio));
}

uint32_t JSWebGLRenderingContext::JS_getError()
{
    GLenum err;

    GL_CALL_RET(this, GetError(), err);

    return err;
}

void JSWebGLRenderingContext::JS_swapBuffer()
{
}

#ifndef NIDIUM_WEBGL_ANGLE
/* Key of the prototype of WebGL2RenderingContext in the cache of the prototypes */
static JSClass g_WebGL2ProtoKey = { "WebGL2RenderingContext" };

static bool WebGLIllegalConstructor(JSContext *cx, unsigned argc, JS::Value *vp)
{
    JS_ReportErrorUTF8(cx, "Illegal constructor");
    return false;
}
#endif

void JSWebGLRenderingContext::RegisterObject(JSContext *cx)
{
    JS::RootedObject ctor(cx);
    JS::RootedObject obj(
        cx, JSWebGLRenderingContext::ExposeClass<0>(
                cx, "WebGLRenderingContext",
                NIDIUM_JSCLASS_HAS_SLOTS(WebGLResource::kSlots)));

    if (!obj || !(ctor = JS_GetConstructor(cx, obj))) {
        // FIXME : Handle failure ? Throw exception ?
        return;
    }

    JSUtils::DefineConstDoubles(cx, obj, JSWebGLRenderingContext::ListConstDoubles());
    JSUtils::DefineConstDoubles(cx, ctor,
                          JSWebGLRenderingContext::ListConstDoubles());

#ifndef NIDIUM_WEBGL_ANGLE
    /*
        WebGL2RenderingContext : the same native class (and JSClass), with
        the methods and the constants of both versions on its prototype.
    */
    static std::vector<JSFunctionSpec> methods2;
    static std::once_flag initialized;

    std::call_once(initialized, []() {
        for (JSFunctionSpec *fs = ListMethods(); fs->name; fs++) {
            methods2.push_back(*fs);
        }
        for (JSFunctionSpec *fs = ListMethods2(); fs->name; fs++) {
            methods2.push_back(*fs);
        }
        methods2.push_back(JS_FS_END);
    });

    JS::RootedObject global(cx, JS::CurrentGlobalOrNull(cx));
    JS::RootedObject proto2(cx, JS_InitClass(cx, global, nullptr, nullptr,
        "WebGL2RenderingContext", WebGLIllegalConstructor, 0, ListProperties(),
        methods2.data(), nullptr, nullptr));

    if (!proto2 || !(ctor = JS_GetConstructor(cx, proto2))) {
        return;
    }

    JSUtils::DefineConstDoubles(cx, proto2, ListConstDoubles());
    JSUtils::DefineConstDoubles(cx, proto2, ListConstDoubles2());
    JSUtils::DefineConstDoubles(cx, ctor, ListConstDoubles());
    JSUtils::DefineConstDoubles(cx, ctor, ListConstDoubles2());

    NidiumLocalContext::Get()->addProtoCache(&g_WebGL2ProtoKey, proto2);
#endif
}

JSObject *JSWebGLRenderingContext::CreateContext(JSContext *cx,
                                                 CanvasHandler *handler,
                                                 int width,
                                                 int height,
                                                 Interface::UIInterface *ui,
                                                 int version,
                                                 JS::HandleObject attributes)
{
    bool antialias = true;

    if (attributes) {
        JS::RootedValue val(cx);

        if (!JS_GetProperty(cx, attributes, "antialias", &val)) {
            return nullptr;
        }
        if (!val.isUndefined()) {
            antialias = JS::ToBoolean(val);
        }
    }

    JSWebGLRenderingContext *ctx = new JSWebGLRenderingContext(
        handler, cx, width, height, ui, version, antialias ? 4 : 0);

    ctx->m_Antialias = antialias;

    handler->setContext(static_cast<Canvas3DContext *>(ctx));

#ifdef NIDIUM_WEBGL_ANGLE
    /* WebGL 2 needs a GLES 3 context of ANGLE (TODO) : JSCanvas doesn't ask for it */
    return JSWebGLRenderingContext::CreateObject(cx, ctx);
#else
    if (version == 1) {
        return JSWebGLRenderingContext::CreateObject(cx, ctx);
    }

    JS::RootedObject proto(cx,
        NidiumLocalContext::Get()->getPrototypeFromJSClass(&g_WebGL2ProtoKey));
    JS::RootedObject ret(cx, JS_NewObjectWithGivenProto(cx, GetJSClass(), proto));

    if (!ret) {
        return nullptr;
    }

    ClassMapper<JSWebGLRenderingContext>::AssociateObject(cx, ctx, ret);

    return ret;
#endif
}

void JSWebGLRenderingContext::RegisterAllObjects(JSContext *cx)
{
    JSWebGLRenderingContext::RegisterObject(cx);
    JSWebGLBuffer::RegisterObject(cx);
    JSWebGLFramebuffer::RegisterObject(cx);
    JSWebGLProgram::RegisterObject(cx);
    JSWebGLRenderbuffer::RegisterObject(cx);
    JSWebGLShader::RegisterObject(cx);
    JSWebGLTexture::RegisterObject(cx);
    JSWebGLUniformLocation::RegisterObject(cx);
    JSWebGLShaderPrecisionFormat::RegisterObject(cx);
    JSWebGLActiveInfo::RegisterObject(cx);
    JSWebGLVertexArrayObject::RegisterObject(cx);
    JSWebGLQuery::RegisterObject(cx);
    JSWebGLSampler::RegisterObject(cx);
    JSWebGLSync::RegisterObject(cx);
    JSWebGLTransformFeedback::RegisterObject(cx);
    JSWebGLExtension::RegisterObject(cx);
}
// }}}

} // namespace Nidium
} // namespace Binding
