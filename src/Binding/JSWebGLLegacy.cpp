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

#include <algorithm>
#include <mutex>
#include <set>
#include <string>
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
    bool JSWebGLRenderingContext::JS_##FUNC_NAME(v8::Isolate *cx,               \
                                                 JSCallArgs &args)          \
    {                                                                         \
        /* WebGL ignores null */                                              \
        if (args[0]->IsNullOrUndefined()) {                                    \
            return true;                                                      \
        }                                                                     \
        if (!args[0]->IsObject()) {                                            \
            JSUtils::ReportError(cx, "Invalid argument");                           \
            return false;                                                     \
        }                                                                     \
        JSWebGL##RESOURCE_CLASS *cppObj                                       \
            = JSWebGL##RESOURCE_CLASS::GetInstance(JSUtils::ToObjectOrNull(args[0])); \
        if (cppObj) {                                                         \
            cppObj->unbind();                                                 \
            cppObj->release();                                                \
            return true;                                                      \
        } else {                                                              \
            JSUtils::ReportError(cx, "Invalid argument");                           \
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
    if (!m_WebGLCtx) {
        return;
    }

    m_WebGLCtx->m_Resources.erase(this);

    switch (m_GlIdentifier ? m_Type : kResources_end) {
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
    m_WebGLCtx     = nullptr;
}

void WebGLResource::bind()
{
    if (!m_WebGLCtx) return;

    JSUtils::SetSlot(m_WebGLCtx->getJSObject(), m_Type,
                       this->getJSObject());

    m_IsBound = true;
}

void WebGLResource::bindTo(GLenum target)
{
    if (!m_WebGLCtx) return;

    m_WebGLCtx->setBound(m_Type, target, this->getJSObject());

    m_IsBound = true;
    m_Target  = target;
}

/*
    Where this object is the one bound, and only there : deleting an object
    that was bound once unbound whatever had its target since, which the
    context then didn't keep alive anymore.
*/
void WebGLResource::unbind()
{
    if (!m_IsBound || !m_WebGLCtx) return;

    v8::Local<v8::Object> obj = this->getJSObject();

    if (m_Target != NGL_NONE) {
        m_WebGLCtx->unbindObject(m_Type, obj);
    } else {
        v8::Local<v8::Object> ctx  = m_WebGLCtx->getJSObject();
        v8::Local<v8::Value> bound = JSUtils::GetSlot(ctx, m_Type);

        if (bound->IsObject() && bound.As<v8::Object>() == obj) {
            WebGLResource::Unbind(ctx, m_Type);
        }
    }

    m_IsBound = false;
}

void WebGLResource::Unbind(v8::Local<v8::Object> JSGLCtx, ResourceType type)
{
    JSUtils::SetSlot(JSGLCtx, type, v8::Null(v8::Isolate::GetCurrent()));
}
// }}}

// {{{ What is bound to a target
void JSWebGLRenderingContext::setBound(int type, GLenum key, v8::Local<v8::Object> obj)
{
    if (obj.IsEmpty()) {
        m_Bound.erase(BoundKey(type, key));
        return;
    }

    m_Bound[BoundKey(type, key)].set(m_Cx, obj);
}

v8::Local<v8::Object> JSWebGLRenderingContext::getBound(int type, GLenum key) const
{
    auto it = m_Bound.find(BoundKey(type, key));

    return it == m_Bound.end() ? v8::Local<v8::Object>() : it->second.get(m_Cx);
}

void JSWebGLRenderingContext::unbindObject(int type, v8::Local<v8::Object> obj)
{
    for (auto it = m_Bound.begin(); it != m_Bound.end();) {
        if (static_cast<int>(it->first >> 32) == type && it->second == obj) {
            it = m_Bound.erase(it);
        } else {
            ++it;
        }
    }
}

void JSWebGLRenderingContext::setAttached(GLenum target, GLenum attachment, WebGLResource *resource)
{
    v8::Local<v8::Object> obj = this->getBound(
        WebGLResource::kFramebuffer,
        target == GL_READ_FRAMEBUFFER ? GL_READ_FRAMEBUFFER : GL_DRAW_FRAMEBUFFER);
    JSWebGLFramebuffer *framebuffer
        = obj.IsEmpty() ? nullptr : JSWebGLFramebuffer::GetInstance(obj);

    if (!framebuffer) {
        /* The one of the canvas */
        return;
    }

    if (attachment == NGL_DEPTH_STENCIL_ATTACHMENT) {
        KeepObject(m_Cx, framebuffer->m_Kept, NGL_DEPTH_ATTACHMENT, resource);
        KeepObject(m_Cx, framebuffer->m_Kept, NGL_STENCIL_ATTACHMENT, resource);
    } else {
        KeepObject(m_Cx, framebuffer->m_Kept, attachment, resource);
    }
}
// }}}

// {{{ Vertex arrays : what they keep, what a draw needs
GLuint JSWebGLRenderingContext::maxAttribs()
{
    if (!m_MaxAttribs) {
        GLint max = 0;

        GL_CALL(this, GetIntegerv(NGL_MAX_VERTEX_ATTRIBS, &max));

        m_MaxAttribs
            = max > 0
                  ? std::min<GLuint>(max, WebGLVertexArrayState::kMaxAttribs)
                  : 16;
    }

    return m_MaxAttribs;
}

WebGLVertexArrayState &JSWebGLRenderingContext::arrayState()
{
    WebGLVertexArrayState &state
        = m_VertexArray ? m_VertexArray->m_State : m_DefaultArray;

    if (state.buffers.empty()) {
        state.buffers.resize(this->maxAttribs());
    }

    return state;
}

bool JSWebGLRenderingContext::canDraw(bool indexed)
{
    const WebGLVertexArrayState &state = this->arrayState();

    /*
        OpenGL takes the pointer of an attribute without buffer for an
        address of the application, and the offset of the indices too : the
        driver reads there, in one of its threads.
    */
    if (state.enabled & ~state.buffered) {
        this->generateError(NGL_INVALID_OPERATION,
                            "an attribute is enabled and has no buffer");
        return false;
    }

    if (indexed && state.elements.isEmpty()) {
        this->generateError(NGL_INVALID_OPERATION,
                            "no buffer is bound for the indices");
        return false;
    }

    /* As OpenGL ES 3 : OpenGL records the vertices the indices name */
    if (indexed && this->recordingFeedback()) {
        this->generateError(NGL_INVALID_OPERATION,
                            "indices while a transform feedback records");
        return false;
    }

    return true;
}

JSWebGLRenderingContext::Feedback *JSWebGLRenderingContext::recordingFeedback()
{
    if (m_Feedbacks.empty()) {
        return nullptr;
    }

    GLint name = 0;

    GL_CALL(this, GetIntegerv(GL_TRANSFORM_FEEDBACK_BINDING, &name));

    auto found = m_Feedbacks.find(static_cast<GLuint>(name));

    return found == m_Feedbacks.end() || found->second.paused ? nullptr
                                                              : &found->second;
}

bool JSWebGLRenderingContext::feedbackTakes(GLenum mode,
                                            int64_t count,
                                            int64_t instances)
{
    Feedback *feedback = this->recordingFeedback();

    /* Nothing records, or OpenGL refuses the draw itself */
    if (!feedback || mode != feedback->mode || count <= 0 || instances <= 0) {
        return true;
    }

    uint64_t vertices = static_cast<uint64_t>(count);

    if (mode == GL_LINES) {
        vertices -= vertices % 2;
    } else if (mode == GL_TRIANGLES) {
        vertices -= vertices % 3;
    }

    vertices *= static_cast<uint64_t>(instances);

    if (vertices > feedback->room) {
        this->generateError(NGL_INVALID_OPERATION,
                            "more vertices than the buffers of the transform "
                            "feedback can take");
        return false;
    }

    feedback->room -= vertices;

    return true;
}

void JSWebGLRenderingContext::generateError(GLenum error, const char *why)
{
    static const bool debug = getenv("NIDIUM_WEBGL_DEBUG") != nullptr;

    if (debug) {
        char line[320];
        const char *name = error == NGL_INVALID_ENUM    ? "INVALID_ENUM"
                           : error == NGL_INVALID_VALUE ? "INVALID_VALUE"
                           : error == NGL_INVALID_OPERATION
                               ? "INVALID_OPERATION"
                               : "error";
        int length       = snprintf(line, sizeof(line), "WebGL: %s%s%s\n", name,
                                    why ? " : " : "", why ? why : "");

        if (length > 0) {
            fwrite(line, 1, std::min<size_t>(length, sizeof(line) - 1), stderr);
        }
    }

    if (!m_Error) {
        m_Error = error;
    }
}

void JSWebGLRenderingContext::forgetBuffer(JSWebGLBuffer *buffer)
{
    v8::Local<v8::Object> obj    = buffer->getJSObject();
    WebGLVertexArrayState &state = this->arrayState();

    this->unbindObject(WebGLResource::kBuffer, obj);

    /* The vertex array that is bound. The others keep it : OpenGL does too */
    for (size_t i = 0; i < state.buffers.size(); i++) {
        if (state.buffers[i] == obj) {
            state.buffers[i].reset();
            state.buffered &= ~(1ull << i);
        }
    }

    if (state.elements == obj) {
        state.elements.reset();
    }
}

bool JSWebGLRenderingContext::attribPointer(v8::Isolate *cx,
                                            GLuint index,
                                            GLint size,
                                            GLenum type,
                                            GLsizei stride,
                                            int64_t offset,
                                            bool integer)
{
    GLsizei typeSize = 0;
    bool packed      = false;

    switch (type) {
        case NGL_BYTE:
        case NGL_UNSIGNED_BYTE:
            typeSize = 1;
            break;
        case NGL_SHORT:
        case NGL_UNSIGNED_SHORT:
            typeSize = 2;
            break;
        case NGL_FLOAT:
            typeSize = integer ? 0 : 4;
            break;
        case GL_HALF_FLOAT:
            typeSize = integer ? 0 : 2;
            break;
        case GL_INT:
        case GL_UNSIGNED_INT:
            /* These and the packed ones came with WebGL 2 : OpenGL has them for both */
            typeSize = 4;
            break;
        case GL_INT_2_10_10_10_REV:
        case GL_UNSIGNED_INT_2_10_10_10_REV:
            typeSize = integer ? 0 : 4;
            packed   = true;
            break;
        default:
            break;
    }

    if (!typeSize) {
        this->generateError(NGL_INVALID_ENUM, "the type of an attribute");
        return false;
    }

    if (index >= this->maxAttribs() || size < 1 || size > 4 || stride < 0
        || stride > 255 || offset < 0) {
        this->generateError(
            NGL_INVALID_VALUE,
            "the index, the size, the stride or the offset of an attribute");
        return false;
    }

    v8::Local<v8::Object> buffer
        = this->getBound(WebGLResource::kBuffer, NGL_ARRAY_BUFFER);

    /*
        Without a buffer the offset is an address for OpenGL (which refuses
        it with a vertex array bound, and keeps what the attribute had). As
        WebGL : the stride and the offset are multiples of the size of the
        type.
    */
    if ((buffer.IsEmpty() && offset != 0) || (packed && size != 4)
        || (stride % typeSize) != 0 || (offset % typeSize) != 0) {
        this->generateError(
            NGL_INVALID_OPERATION,
            "the pointer of an attribute : no buffer is bound, or its stride "
            "or offset isn't a multiple of the size of its type");
        return false;
    }

    WebGLVertexArrayState &state = this->arrayState();

    /* Called for each attribute of each thing drawn, mostly with the buffer it has */
    if (!(state.buffers[index] == buffer)) {
        state.buffers[index].set(cx, buffer);
    }

    if (buffer.IsEmpty()) {
        state.buffered &= ~(1ull << index);
    } else {
        state.buffered |= 1ull << index;
    }

    return true;
}

/* Sizes that stop at the most a size can be, for what is compared with the one of an array */
static uint64_t SizeMul(uint64_t a, uint64_t b)
{
    return (a && b > UINT64_MAX / a) ? UINT64_MAX : a * b;
}

static uint64_t SizeAdd(uint64_t a, uint64_t b)
{
    return a > UINT64_MAX - b ? UINT64_MAX : a + b;
}

bool JSWebGLRenderingContext::PixelDataSize(GLenum format,
                                            GLenum type,
                                            GLsizei width,
                                            GLsizei height,
                                            GLsizei depth,
                                            const WebGLPixelStore &store,
                                            uint64_t *size)
{
    uint64_t components = 0, bytes = 0;

    switch (format) {
        case NGL_ALPHA:
        case NGL_LUMINANCE:
        case NGL_DEPTH_COMPONENT:
        case GL_RED:
        case GL_RED_INTEGER:
            components = 1;
            break;
        case NGL_LUMINANCE_ALPHA:
        case GL_RG:
        case GL_RG_INTEGER:
        case GL_DEPTH_STENCIL:
            components = 2;
            break;
        case NGL_RGB:
        case GL_RGB_INTEGER:
        case NGL_SRGB_EXT:
        case GL_BGR:
            components = 3;
            break;
        case NGL_RGBA:
        case GL_RGBA_INTEGER:
        case NGL_SRGB_ALPHA_EXT:
        case GL_BGRA:
            components = 4;
            break;
        default:
            return false;
    }

    switch (type) {
        case NGL_BYTE:
        case NGL_UNSIGNED_BYTE:
            bytes = components;
            break;
        case NGL_SHORT:
        case NGL_UNSIGNED_SHORT:
        case GL_HALF_FLOAT:
        case NGL_HALF_FLOAT_OES:
            bytes = components * 2;
            break;
        case GL_INT:
        case GL_UNSIGNED_INT:
        case NGL_FLOAT:
            bytes = components * 4;
            break;
        /* A pixel in one value */
        case NGL_UNSIGNED_SHORT_5_6_5:
        case NGL_UNSIGNED_SHORT_4_4_4_4:
        case NGL_UNSIGNED_SHORT_5_5_5_1:
            bytes = 2;
            break;
        case GL_UNSIGNED_INT_2_10_10_10_REV:
        case GL_UNSIGNED_INT_10F_11F_11F_REV:
        case GL_UNSIGNED_INT_5_9_9_9_REV:
        case GL_UNSIGNED_INT_24_8:
            bytes = 4;
            break;
        case GL_FLOAT_32_UNSIGNED_INT_24_8_REV:
            bytes = 8;
            break;
        default:
            return false;
    }

    if (width < 0 || height < 0 || depth < 0) {
        /* OpenGL refuses it, and reads nothing */
        *size = 0;
        return true;
    }

    /* A row has at most 2^31 pixels of 16 bytes : it's the products of rows that can overflow */
    uint64_t align = store.alignment > 0 ? store.alignment : 4;
    uint64_t row
        = static_cast<uint64_t>(store.rowLength > 0 ? store.rowLength : width)
          * bytes;
    uint64_t stride = (row + align - 1) / align * align;
    uint64_t image
        = SizeMul(store.imageHeight > 0 ? store.imageHeight : height, stride);

    /* What is skipped first */
    uint64_t total = SizeAdd(static_cast<uint64_t>(store.skipPixels) * bytes,
                             SizeAdd(SizeMul(store.skipRows, stride),
                                     SizeMul(store.skipImages, image)));

    if (width > 0 && height > 0 && depth > 0) {
        /* The last row stops at its last pixel */
        total = SizeAdd(total, SizeMul(depth - 1, image));
        total = SizeAdd(total, SizeMul(height - 1, stride));
        total = SizeAdd(total, static_cast<uint64_t>(width) * bytes);
    }

    *size = total;

    return true;
}

/*
    What WebGL does to an array of pixels and OpenGL doesn't :
    UNPACK_FLIP_Y_WEBGL (its last row is the first one) and
    UNPACK_PREMULTIPLY_ALPHA_WEBGL (the colors are multiplied by their alpha,
    for the types the binding of ANGLE does it for : preparePixels() in
    JSWebGL.cpp, change both). Until 2026-12-21 this binding only did them
    to pictures : an array uploaded while one of them was set went as it
    was, so the same application had other textures here than with ANGLE.

    |out| gets the rows that are taken of |data|, one after the other at the
    alignment of |store| : nothing else of |store| is about them then. False
    when there is nothing to copy (no pixel, a format PixelDataSize()
    doesn't have), and the array is given as it is. |data| has the bytes
    PixelDataSize() counts for the same arguments.
*/
bool JSWebGLRenderingContext::UnpackRows(const uint8_t *data,
                                         GLenum format,
                                         GLenum type,
                                         GLsizei width,
                                         GLsizei height,
                                         const WebGLPixelStore &store,
                                         bool flip,
                                         bool premultiply,
                                         std::vector<uint8_t> *out)
{
    WebGLPixelStore one;
    uint64_t pixel = 0;

    one.alignment = 1;

    if (width <= 0 || height <= 0
        || !PixelDataSize(format, type, 1, 1, 1, one, &pixel) || !pixel) {
        return false;
    }

    /*
        The rows as OpenGL would read them : longer than what is taken of
        them, with a part skipped (WebGL 2)
    */
    size_t bytes    = static_cast<size_t>(pixel);
    size_t align    = store.alignment > 0 ? store.alignment : 4;
    size_t rowBytes = static_cast<size_t>(width) * bytes;
    size_t stride   = (rowBytes + align - 1) / align * align;
    size_t given
        = static_cast<size_t>(store.rowLength > 0 ? store.rowLength : width)
          * bytes;
    size_t from    = (given + align - 1) / align * align;
    size_t skipped = static_cast<size_t>(store.skipRows) * from
                     + static_cast<size_t>(store.skipPixels) * bytes;

    out->assign(stride * static_cast<size_t>(height), 0);

    for (GLsizei row = 0; row < height; row++) {
        size_t source = static_cast<size_t>(flip ? height - 1 - row : row);

        memcpy(out->data() + row * stride, data + skipped + source * from,
               rowBytes);
    }

    if (!premultiply) {
        return true;
    }

    for (GLsizei row = 0; row < height; row++) {
        uint8_t *p = out->data() + row * stride;

        if (type == NGL_UNSIGNED_BYTE
            && (format == NGL_RGBA || format == NGL_SRGB_ALPHA_EXT)) {
            for (GLsizei x = 0; x < width; x++, p += 4) {
                unsigned alpha = p[3];

                if (alpha != 255) {
                    p[0] = static_cast<uint8_t>((p[0] * alpha + 127) / 255);
                    p[1] = static_cast<uint8_t>((p[1] * alpha + 127) / 255);
                    p[2] = static_cast<uint8_t>((p[2] * alpha + 127) / 255);
                }
            }
        } else if (type == NGL_UNSIGNED_BYTE
                   && format == NGL_LUMINANCE_ALPHA) {
            for (GLsizei x = 0; x < width; x++, p += 2) {
                p[0] = static_cast<uint8_t>((p[0] * p[1] + 127) / 255);
            }
        } else if (type == NGL_UNSIGNED_SHORT_4_4_4_4) {
            for (GLsizei x = 0; x < width; x++, p += 2) {
                uint16_t value;

                memcpy(&value, p, 2);

                unsigned a = value & 0xf;
                unsigned r = ((value >> 12) & 0xf) * a / 15,
                         g = ((value >> 8) & 0xf) * a / 15,
                         b = ((value >> 4) & 0xf) * a / 15;

                value = static_cast<uint16_t>((r << 12) | (g << 8) | (b << 4)
                                              | a);
                memcpy(p, &value, 2);
            }
        } else if (type == NGL_UNSIGNED_SHORT_5_5_5_1) {
            /* An alpha of one bit : the color, or nothing */
            for (GLsizei x = 0; x < width; x++, p += 2) {
                uint16_t value;

                memcpy(&value, p, 2);

                if ((value & 1) == 0) {
                    value = 0;
                    memcpy(p, &value, 2);
                }
            }
        } else if (type == NGL_FLOAT && format == NGL_RGBA) {
            for (GLsizei x = 0; x < width; x++, p += 16) {
                float values[4];

                memcpy(values, p, 16);
                values[0] *= values[3];
                values[1] *= values[3];
                values[2] *= values[3];
                memcpy(p, values, 16);
            }
        } else {
            /* A format without alpha, or a type WebGL has no array of for it */
            break;
        }
    }

    return true;
}
// }}}

// {{{ JSWebGLActiveInfo Implementation
v8::Local<v8::Object> JSWebGLActiveInfo::createObject(v8::Isolate *cx,
                                          GLint csize,
                                          GLenum ctype,
                                          const char *cname)
{
    v8::Local<v8::Object> obj = JSWebGLActiveInfo::CreateObject(cx, this);

    v8::Local<v8::Value> size;
    v8::Local<v8::Value> type;
    v8::Local<v8::Value> name;

    size = v8::Integer::New(cx, csize);
    type = v8::Number::New(cx, ctype);
    name = JSUtils::NewString(cx, cname);

    JSUtils::DefineProperty(cx, obj, "size", size,
                      JSPROP_READONLY | JSPROP_ENUMERATE | JSPROP_PERMANENT);
    JSUtils::DefineProperty(cx, obj, "type", type,
                      JSPROP_READONLY | JSPROP_ENUMERATE | JSPROP_PERMANENT);
    JSUtils::DefineProperty(cx, obj, "name", name,
                      JSPROP_READONLY | JSPROP_ENUMERATE | JSPROP_PERMANENT);
    return obj;
}
// }}}

// {{{ JSWebGLShader Implementation
void JSWebGLShader::setShaderSource(v8::Local<v8::String> str)
{
    this->freeShaderSource();
    JSAutoByteString source(this->getJSContext(), str);

    m_ShaderData.source = source.ptr() ? strdup(source.ptr()) : nullptr;
    m_Source = m_ShaderData.source ? m_ShaderData.source : "";
}

void JSWebGLShader::freeShaderSource()
{
    if (m_ShaderData.source) {
        free(const_cast<char *>(m_ShaderData.source));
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

bool JSWebGLRenderingContext::JS_getExtension(v8::Isolate *cx, JSCallArgs &args)
{
    v8::Local<v8::String> name;

    args.rval().setNull();

    if (!ConvertArgs(cx, args, 1, &name)) {
        return false;
    }

    JSAutoByteString cname(cx, name);
    if (!cname.ptr()) {
        return false;
    }

    /* The same object each time */
    v8::Local<v8::Object> thisobj = this->getJSObject();
    v8::Local<v8::Value> cacheVal = JSUtils::GetSlot(thisobj, WebGLResource::kSlotExtensions);
    v8::Local<v8::Object> cache;

    if (cacheVal->IsObject()) {
        cache = cacheVal.As<v8::Object>();
    } else {
        cache = JSUtils::NewObject(cx);
        if (cache.IsEmpty()) {
            return false;
        }
        JSUtils::SetSlot(thisobj, WebGLResource::kSlotExtensions, cache);
    }

    v8::Local<v8::Value> ext;
    if (!JSUtils::GetProperty(cx, cache, cname.ptr(), &ext)) {
        return false;
    }

    if (ext->IsObject()) {
        args.rval().set(ext);
        return true;
    }

    v8::Local<v8::Object> obj = JSWebGLExtension::Create(cx, this, cname.ptr());
    if (obj.IsEmpty()) {
        return !JSUtils::IsExceptionPending(cx);
    }

    ext = obj;
    if (!JSUtils::SetProperty(cx, cache, cname.ptr(), ext)) {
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

void JSWebGLRenderingContext::JS_bindAttribLocation(v8::Isolate *cx, JSWebGLProgram &program, GLuint vertex, v8::Local<v8::String> name)
{
    JSAutoByteString cname(cx, name);

    GL_CALL(this, BindAttribLocation(program.id(), vertex,
                                     SHADER_MAPPED_NAME(cname.ptr()).c_str()));
}

void JSWebGLRenderingContext::JS_bindBuffer(v8::Isolate *cx, GLenum target, JSWebGLBuffer *buffer)
{
    if (buffer && buffer->m_WebGLCtx != this) {
        /* Deleted (OpenGL would bind nothing, and what was bound be believed to be) or of another context */
        this->generateError(NGL_INVALID_OPERATION,
                            "a buffer that was deleted, or of another context");
        return;
    }

    if (target == NGL_ELEMENT_ARRAY_BUFFER) {
        /* A binding of the vertex array, not of the context */
        WebGLVertexArrayState &state = this->arrayState();
        v8::Local<v8::Object> obj
            = buffer ? buffer->getJSObject() : v8::Local<v8::Object>();

        if (!(state.elements == obj)) {
            state.elements.set(cx, obj);
        }
    }

    if (buffer == nullptr) {
        this->setBound(WebGLResource::kBuffer, target, v8::Local<v8::Object>());
        GL_CALL(this, BindBuffer(target, 0));

        return;
    }

    buffer->bindTo(target);

    GL_CALL(this, BindBuffer(target, buffer->id()));
}

void JSWebGLRenderingContext::JS_bindFramebuffer(v8::Isolate *cx, GLenum target, JSWebGLFramebuffer *buffer)
{
    if (buffer == nullptr) {
        /*
           Bind to the default framebuffer
       */
        uint32_t fbo = this->getFrameBufferID();
        GL_CALL(this, BindFramebuffer(target, fbo));

        /* FRAMEBUFFER is the two others : what is bound is known by them */
        if (target != GL_READ_FRAMEBUFFER) {
            this->setBound(WebGLResource::kFramebuffer, GL_DRAW_FRAMEBUFFER, v8::Local<v8::Object>());
        }
        if (target != GL_DRAW_FRAMEBUFFER) {
            this->setBound(WebGLResource::kFramebuffer, GL_READ_FRAMEBUFFER, v8::Local<v8::Object>());
        }

        return;
    }

    if (target != GL_READ_FRAMEBUFFER) {
        buffer->bindTo(GL_DRAW_FRAMEBUFFER);
    }
    if (target != GL_DRAW_FRAMEBUFFER) {
        buffer->bindTo(GL_READ_FRAMEBUFFER);
    }

    GL_CALL(this, BindFramebuffer(target, buffer->id()));
}

void JSWebGLRenderingContext::JS_bindRenderbuffer(v8::Isolate *cx, GLenum target, JSWebGLRenderbuffer *buffer)
{
    if (buffer == nullptr) {
        GL_CALL(this, BindRenderbuffer(target, 0));
        this->setBound(WebGLResource::kRenderbuffer, target, v8::Local<v8::Object>());
        return;
    }

    buffer->bindTo(target);

    GL_CALL(this, BindRenderbuffer(target, buffer->id()));
}

void JSWebGLRenderingContext::JS_bindTexture(v8::Isolate *cx, GLenum target, JSWebGLTexture *texture)
{
    if (!texture) {
        GL_CALL(this, BindTexture(target, 0));
        this->setBound(WebGLResource::kTexture, this->textureKey(target),
                       v8::Local<v8::Object>());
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

    GLuint source = this->bindReadFramebuffer(&previous);

    /*
        What is read can be a level of the texture that is written, which
        WebGL allows : the driver of NVIDIA divides by zero in one of its
        threads. Such a copy goes through a texture of its own.
    */
    GLint readBuffer = GL_NONE, kind = GL_NONE, name = 0, bound = 0;

    if (source != 0) {
        GL_CALL(this, GetIntegerv(GL_READ_BUFFER, &readBuffer));
    }

    if (readBuffer != GL_NONE && readBuffer != GL_BACK) {
        GL_CALL(this, GetFramebufferAttachmentParameteriv(
                          GL_READ_FRAMEBUFFER, readBuffer,
                          GL_FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE, &kind));
        if (kind == GL_TEXTURE) {
            GL_CALL(this, GetFramebufferAttachmentParameteriv(
                              GL_READ_FRAMEBUFFER, readBuffer,
                              GL_FRAMEBUFFER_ATTACHMENT_OBJECT_NAME, &name));
            GL_CALL(this, GetIntegerv(target == GL_TEXTURE_2D
                                          ? GL_TEXTURE_BINDING_2D
                                          : GL_TEXTURE_BINDING_CUBE_MAP,
                                      &bound));
        }
    }

    if (name != 0 && name == bound && width > 0 && height > 0) {
        GLuint copy = 0, fbo = 0;
        GLint flat = 0;

        GL_CALL(this, GetIntegerv(GL_TEXTURE_BINDING_2D, &flat));
        GL_CALL(this, GenTextures(1, &copy));
        GL_CALL(this, BindTexture(GL_TEXTURE_2D, copy));
        GL_CALL(this, CopyTexImage2D(GL_TEXTURE_2D, 0, internal, x, y, width,
                                     height, 0));
        GL_CALL(this, BindTexture(GL_TEXTURE_2D, flat));

        GL_CALL(this, GenFramebuffers(1, &fbo));
        GL_CALL(this, BindFramebuffer(GL_READ_FRAMEBUFFER, fbo));
        GL_CALL(this,
                FramebufferTexture2D(GL_READ_FRAMEBUFFER, GL_COLOR_ATTACHMENT0,
                                     GL_TEXTURE_2D, copy, 0));
        GL_CALL(this, CopyTexImage2D(target, level, internal, 0, 0, width,
                                     height, border));

        GL_CALL(this, BindFramebuffer(GL_READ_FRAMEBUFFER, source));
        GL_CALL(this, DeleteFramebuffers(1, &fbo));
        GL_CALL(this, DeleteTextures(1, &copy));
    } else {
        GL_CALL(this, CopyTexImage2D(target, level, internal, x, y, width,
                                     height, border));
    }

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
bool JSWebGLRenderingContext::JS_bufferData(v8::Isolate *cx, JSCallArgs &args)
{
    GLenum target;
    GLenum usage;
    uint32_t srcOffset = 0, length = 0;
    v8::Local<v8::Value> data;

    if (!ConvertArgs(cx, args, 3, &target, &data, &usage, &srcOffset, &length)) {
        return false;
    }

    if (data->IsNumber()) {
        double size = data.As<v8::Number>()->Value();

        if (size < 0 || size > 4294967295.0) {
            JSUtils::ReportError(cx, "Invalid size");
            return false;
        }

        GL_CALL(this, BufferData(target, static_cast<GLsizeiptr>(size), nullptr, usage));

        return true;
    }

    if (!data->IsObject()) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

    WebGLBufferSource src;
    JSUtils::ViewStorage storage;

    if (!ReadWebGLBufferSource(data, &storage, &src)) {
        JSUtils::ReportError(cx, "Invalid argument");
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
bool JSWebGLRenderingContext::JS_bufferSubData(v8::Isolate *cx,
                                               JSCallArgs &args)
{
    GLenum target;
    int64_t dstOffset;
    uint32_t srcOffset = 0, length = 0;

    v8::Local<v8::Object> array;
    if (!ConvertArgs(cx, args, 3, &target, &dstOffset, &array, &srcOffset, &length)) {
        return false;
    }

    if (array.IsEmpty()) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

    WebGLBufferSource src;
    JSUtils::ViewStorage storage;

    if (!ReadWebGLBufferSource(array, &storage, &src)) {
        JSUtils::ReportError(cx, "Invalid argument");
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

bool JSWebGLRenderingContext::JS_compileShader(v8::Isolate *cx,
                                               JSCallArgs &args)
{
    JSWebGLShader *webglShader;
    const char *shaderStr;
    GLint shaderLen;
    GLenum err;

    v8::Local<v8::Object> shader;
    if (!ConvertArgs(cx, args, 1, &shader)) {
        return false;
    }

    webglShader = JSWebGLShader::GetInstance(shader);
    if (!webglShader) {
        JSUtils::ReportError(cx, "Invalid argument");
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
        JSUtils::ReportError(cx, "Failed to source the shader glError = %d", err);
        return false;
    }

    GL_CALL(this, CompileShader(webglShader->id()));

    webglShader->freeShaderSource();
    free((char *)shaderStr);

    return true;
}

bool JSWebGLRenderingContext::JS_createBuffer(v8::Isolate *cx, JSCallArgs &args)
{
    GLuint buffer;

    GL_CALL(this, GenBuffers(1, &buffer));

    JSWebGLBuffer *webglBuffer = new JSWebGLBuffer(buffer, this);
    v8::Local<v8::Object> ret = JSWebGLBuffer::CreateObject(cx, webglBuffer);

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createFramebuffer(v8::Isolate *cx,
                                                   JSCallArgs &args)
{
    GLuint buffer;

    GL_CALL(this, GenFramebuffers(1, &buffer));

    JSWebGLFramebuffer *webglBuffer = new JSWebGLFramebuffer(buffer, this);
    v8::Local<v8::Object> ret = JSWebGLFramebuffer::CreateObject(cx, webglBuffer);

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createRenderbuffer(v8::Isolate *cx,
                                                    JSCallArgs &args)
{
    GLuint buffer;

    GL_CALL(this, GenRenderbuffers(1, &buffer));

    JSWebGLRenderbuffer *webglBuffer = new JSWebGLRenderbuffer(buffer, this);
    v8::Local<v8::Object> ret = JSWebGLRenderbuffer::CreateObject(cx, webglBuffer);

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createProgram(v8::Isolate *cx,
                                               JSCallArgs &args)
{
    GLuint program;

    GL_CALL_RET(this, CreateProgram(), program);

    JSWebGLProgram *webglProgram = new JSWebGLProgram(program, this);
    v8::Local<v8::Object> ret = JSWebGLProgram::CreateObject(cx, webglProgram);

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createShader(v8::Isolate *cx, JSCallArgs &args)
{
    GLenum type;
    GLuint cshader;

    if (!ConvertArgs(cx, args, 1, &type)) {
        return false;
    }

    if (type != NGL_VERTEX_SHADER && type != NGL_FRAGMENT_SHADER) {
        JSUtils::ReportError(cx, "Invalid shader type");
        return false;
    }

    GL_CALL_RET(this, CreateShader(type), cshader);

    JSWebGLShader *webglShader = new JSWebGLShader(type, cshader, this);
    v8::Local<v8::Object> ret = JSWebGLShader::CreateObject(cx, webglShader);

    args.rval().setObjectOrNull(ret);

    return true;
}

bool JSWebGLRenderingContext::JS_createTexture(v8::Isolate *cx,
                                               JSCallArgs &args)
{
    GLuint texture;

    GL_CALL(this, GenTextures(1, &texture));

    JSWebGLTexture *webglTexture = new JSWebGLTexture(texture, this);
    v8::Local<v8::Object> ret = JSWebGLTexture::CreateObject(cx, webglTexture);

    args.rval().setObjectOrNull(ret);

    return true;
}

void JSWebGLRenderingContext::JS_cullFace(GLuint mode)
{
    GL_CALL(this, CullFace(mode));
}

bool JSWebGLRenderingContext::JS_deleteBuffer(v8::Isolate *cx, JSCallArgs &args)
{
    /* WebGL ignores null */
    if (args[0]->IsNullOrUndefined()) {
        return true;
    }

    JSWebGLBuffer *buffer
        = args[0]->IsObject()
              ? JSWebGLBuffer::GetInstance(args[0].As<v8::Object>())
              : nullptr;
    if (!buffer) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

    if (buffer->m_WebGLCtx != this) {
        /* Already deleted : nothing. The buffer of another context : an error */
        if (buffer->m_WebGLCtx) {
            this->generateError(NGL_INVALID_OPERATION,
                                "the buffer of another context");
        }

        return true;
    }

    this->forgetBuffer(buffer);
    buffer->release();

    return true;
}

bool JSWebGLRenderingContext::JS_deleteFramebuffer(v8::Isolate *cx,
                                                   JSCallArgs &args)
{
    /* WebGL ignores null */
    if (args[0]->IsNullOrUndefined()) {
        return true;
    }

    JSWebGLFramebuffer *framebuffer
        = args[0]->IsObject()
              ? JSWebGLFramebuffer::GetInstance(args[0].As<v8::Object>())
              : nullptr;
    if (!framebuffer) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

    if (framebuffer->m_WebGLCtx != this) {
        if (framebuffer->m_WebGLCtx) {
            this->generateError(NGL_INVALID_OPERATION,
                                "the framebuffer of another context");
        }

        return true;
    }

    /*
        Where it's bound OpenGL binds 0, which isn't the framebuffer of the
        canvas here : what was drawn afterwards went nowhere
    */
    GLint draw = 0, read = 0;
    GLuint id = framebuffer->id();

    GL_CALL(this, GetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &draw));
    GL_CALL(this, GetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &read));

    framebuffer->unbind();
    framebuffer->release();

    if (id && static_cast<GLuint>(draw) == id) {
        GL_CALL(this,
                BindFramebuffer(GL_DRAW_FRAMEBUFFER, this->getFrameBufferID()));
    }
    if (id && static_cast<GLuint>(read) == id) {
        GL_CALL(this,
                BindFramebuffer(GL_READ_FRAMEBUFFER, this->getFrameBufferID()));
    }

    return true;
}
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

bool JSWebGLRenderingContext::JS_depthRange(v8::Isolate *cx, JSCallArgs &args)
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
    if (attr >= this->maxAttribs()) {
        this->generateError(NGL_INVALID_VALUE, "the index of an attribute");
        return;
    }

    this->arrayState().enabled &= ~(1ull << attr);

    GL_CALL(this, DisableVertexAttribArray(attr));
}

void JSWebGLRenderingContext::JS_drawArrays(GLenum mode, GLint first, GLsizei count)
{
    if (!this->canDraw(false) || !this->feedbackTakes(mode, count, 1)) {
        return;
    }

    GL_CALL(this, DrawArrays(mode, first, count));
}

bool JSWebGLRenderingContext::JS_drawElements(v8::Isolate *cx, JSCallArgs &args)
{
    GLenum mode;
    GLsizei count;
    GLenum type;
    int64_t offset;

    if (!ConvertArgs(cx, args, 4, &mode, &count, &type, &offset)) {
        return false;
    }

    if (!this->canDraw(true)) {
        return true;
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
    if (attr >= this->maxAttribs()) {
        this->generateError(NGL_INVALID_VALUE, "the index of an attribute");
        return;
    }

    this->arrayState().enabled |= 1ull << attr;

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

v8::Local<v8::Object> JSWebGLRenderingContext::JS_getUniformLocation(v8::Isolate *cx, JSWebGLProgram &program, v8::Local<v8::String> name)
{
    GLint location;
    JSAutoByteString cname(cx, name);

    GL_CALL_RET(this, GetUniformLocation(program.id(),
                                         SHADER_MAPPED_NAME(cname.ptr()).c_str()), location);

    if (location < 0) {
        return v8::Local<v8::Object>();
    }

    return JSWebGLUniformLocation::CreateObject(
        cx, new JSWebGLUniformLocation(location));
}

bool JSWebGLRenderingContext::JS_getShaderPrecisionFormat(v8::Isolate *cx,
                                                          JSCallArgs &args)
{
#define SET_PROP(prop, val) JSUtils::SetProperty(cx, obj, prop, val)
    GLenum shaderType, precisionType;
    GLint crange[2];
    GLint cprecision;

    if (!ConvertArgs(cx, args, 2, &shaderType, &precisionType)) {
        return false;
    }

    v8::Local<v8::Object> obj = JSWebGLShaderPrecisionFormat::CreateObject(
                                 cx, new JSWebGLShaderPrecisionFormat());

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
            JSUtils::ReportError(cx, "Invalid precision specified");
            return false;
    }

    v8::Local<v8::Value> rangeMin = v8::Integer::New(cx, crange[0]);
    v8::Local<v8::Value> rangeMax = v8::Integer::New(cx, crange[1]);
    v8::Local<v8::Value> precision = v8::Integer::New(cx, cprecision);

    SET_PROP("rangeMin", rangeMin);
    SET_PROP("rangeMax", rangeMax);
    SET_PROP("precision", precision);

    args.rval().setObjectOrNull(obj);

    return true;
#undef SET_PROP
}

/* null detaches what is attached, here and for a texture */
void JSWebGLRenderingContext::JS_framebufferRenderbuffer(
    GLenum target,
    GLenum attachement,
    GLenum renderbuffertarget,
    JSWebGLRenderbuffer *renderbuffer)
{
    GL_CALL(this,
            FramebufferRenderbuffer(target, attachement, renderbuffertarget,
                                    renderbuffer ? renderbuffer->id() : 0));
    this->setAttached(target, attachement, renderbuffer);
}

bool JSWebGLRenderingContext::JS_framebufferTexture2D(v8::Isolate *cx,
                                                      JSCallArgs &args)
{
    GLenum target, attachement, textarget;
    GLint level;
    GLuint id = 0;
    JSWebGLTexture *webglTexture = nullptr;

    v8::Local<v8::Object> texture;
    if (!ConvertArgs(cx, args, 5, &target, &attachement, &textarget, &texture, &level)) {
        return false;
    }

    if (!texture.IsEmpty()) {
        webglTexture = JSWebGLTexture::GetInstance(texture);

        if (!webglTexture) {
            JSUtils::ReportError(cx, "Invalid argument");
            return false;
        }

        id = webglTexture->id();
    }

    /* As WebGL : a framebuffer can be incomplete while its attachments are
       given, checkFramebufferStatus() tells */
    GL_CALL(this,
            FramebufferTexture2D(target, attachement, textarget, id, level));
    this->setAttached(target, attachement, webglTexture);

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

bool JSWebGLRenderingContext::JS_getActiveAttrib(v8::Isolate *cx,
                                                 JSCallArgs &args)
{
    JSWebGLProgram *webglProgram;
    char name[2048];
    unsigned int type = 0;
    unsigned int index;
    int size = 0;

    v8::Local<v8::Object> program;
    if (!ConvertArgs(cx, args, 2, &program, &index)) {
        return false;
    }

    webglProgram = JSWebGLProgram::GetInstance(program);
    if (!webglProgram) {
        JSUtils::ReportError(cx, "Invalid argument");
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
    v8::Local<v8::Object> obj = webglActiveInfo->createObject(cx, size, type,
                             SHADER_ORIGINAL_NAME(name).c_str());

    args.rval().setObjectOrNull(obj);

    return true;
}

bool JSWebGLRenderingContext::JS_getActiveUniform(v8::Isolate *cx,
                                                  JSCallArgs &args)
{
    JSWebGLProgram *webglProgram;
    GLuint index;

    char name[2048];
    GLsizei length;
    GLint size;
    GLenum type;

    v8::Local<v8::Object> program;
    if (!ConvertArgs(cx, args, 2, &program, &index)) {
        return false;
    }

    webglProgram = JSWebGLProgram::GetInstance(program);
    if (!webglProgram) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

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
    v8::Local<v8::Object> obj = webglActiveInfo->createObject(cx, size, type,
                             SHADER_ORIGINAL_NAME(name).c_str());

    args.rval().setObjectOrNull(obj);

    return true;
}

int32_t JSWebGLRenderingContext::JS_getAttribLocation(v8::Isolate *cx, JSWebGLProgram &program, v8::Local<v8::String> attr)
{
    GLint location;
    JSAutoByteString cattr(cx, attr);

    GL_CALL_RET(this, GetAttribLocation(program.id(),
                                        SHADER_MAPPED_NAME(cattr.ptr()).c_str()), location);

    return location;
}

bool JSWebGLRenderingContext::JS_getParameter(v8::Isolate *cx, JSCallArgs &args)
{
    GLenum name;
    v8::Local<v8::Value> value;

    if (!ConvertArgs(cx, args, 1, &name)) {
        return false;
    }

    switch (name) {
        // String
        case NGL_VENDOR:
        case NGL_RENDERER:
            value = JSUtils::NewString(cx, "nidium");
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

            v8::Local<v8::String> str = JSUtils::NewString(cx, out.c_str());
            if (str.IsEmpty()) {
                return false;
            }
            value = str;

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
            value = v8::Number::New(cx, uint32_t(i));
            break;
        }
        // Not available in the core profile, see Canvas3DContext::createFBO()
        case NGL_RED_BITS:
        case NGL_GREEN_BITS:
        case NGL_BLUE_BITS:
        case NGL_ALPHA_BITS:
        case NGL_STENCIL_BITS:
            value = v8::Integer::New(cx, 8);
            break;
        case NGL_DEPTH_BITS:
            value = v8::Integer::New(cx, 24);
            break;

#ifndef NIDIUM_WEBGL_ANGLE
        // The limits given to the shader translator (ANGLE has them, as GLES does)
        case NGL_MAX_VERTEX_UNIFORM_VECTORS:
        case NGL_MAX_FRAGMENT_UNIFORM_VECTORS:
        case NGL_MAX_VARYING_VECTORS: {
            const ShBuiltInResources *resources
                = Frontend::Context::GetObject<Frontend::Context>(cx)->getShaderResources();

            value = v8::Integer::New(cx, name == NGL_MAX_VERTEX_UNIFORM_VECTORS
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
                value = v8::Integer::New(cx, i);
                break;
            }
        case NGL_COMPRESSED_TEXTURE_FORMATS: {
            GLint length;
            GLint *textures;
            uint32_t *data;

            GL_CALL(this,
                    GetIntegerv(GL_NUM_COMPRESSED_TEXTURE_FORMATS, &length));
            v8::Local<v8::Object> obj = v8::Uint32Array::New(v8::ArrayBuffer::New(cx, (length) * 4), 0, length);
            textures = (GLint *)malloc(sizeof(GLint) * length);

            if (obj.IsEmpty() || !textures) {
                if (textures != NULL) {
                    free(textures);
                }
                JSUtils::ReportOutOfMemory(cx);
                return false;
            }

            GL_CALL(this, GetIntegerv(GL_COMPRESSED_TEXTURE_FORMATS, textures));

            {
                data = static_cast<uint32_t *>(JSUtils::ViewData(obj));
            }
            memcpy(data, textures, length * sizeof(GLint));
            free(textures);

            value = JSUtils::ObjectOrNullValue(cx, obj);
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
            value = v8::Number::New(cx, i_double);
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
            value = v8::Number::New(cx, f);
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
            value = v8::Boolean::New(cx, b);
            break;
        }

        // bool, WebGL-specific
        case NGL_UNPACK_FLIP_Y_WEBGL:
            value = v8::Boolean::New(cx, this->hasFlag(Canvas3DContext::kUNPACK_FLIP_Y_WEBGL_Flag));
            break;
        case NGL_UNPACK_PREMULTIPLY_ALPHA_WEBGL:
            value = v8::Boolean::New(cx, this->hasFlag(
                Canvas3DContext::kUNPACK_PREMULTIPLY_ALPHA_WEBGL_Flag));
            break;

        // uint, WebGL-specific
        case NGL_UNPACK_COLORSPACE_CONVERSION_WEBGL:
            value = v8::Integer::NewFromUnsigned(cx, m_ColorspaceConversion);
            break;

        // Complex values
        case NGL_DEPTH_RANGE:              // 2 floats
        case NGL_ALIASED_POINT_SIZE_RANGE: // 2 floats
        case NGL_ALIASED_LINE_WIDTH_RANGE: // 2 floats
        {
            GLfloat fv[2] = { 0 };
            v8::Local<v8::Object> obj = v8::Float32Array::New(v8::ArrayBuffer::New(cx, (2) * 4), 0, 2);
            float *data;

            if (obj.IsEmpty()) {
                JSUtils::ReportOutOfMemory(cx);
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

            {
                data = static_cast<float *>(JSUtils::ViewData(obj));
            }
            memcpy(data, fv, 2 * sizeof(float));
            value = JSUtils::ObjectOrNullValue(cx, obj);
            break;
        }

        case NGL_COLOR_CLEAR_VALUE: // 4 floats
        case NGL_BLEND_COLOR:       // 4 floats
        {
            GLfloat fv[4] = { 0 };
            v8::Local<v8::Object> obj = v8::Float32Array::New(v8::ArrayBuffer::New(cx, (4) * 4), 0, 4);
            float *data;

            if (obj.IsEmpty()) {
                JSUtils::ReportOutOfMemory(cx);
                return false;
            }

            GL_CALL(this, GetFloatv(name, fv));

            {
                data = static_cast<float *>(JSUtils::ViewData(obj));
            }
            memcpy(data, fv, 4 * sizeof(GLfloat));
            value = JSUtils::ObjectOrNullValue(cx, obj);
            break;
        }

        case NGL_MAX_VIEWPORT_DIMS: // 2 ints
        {
            GLint iv[2] = { 0 };
            v8::Local<v8::Object> obj = v8::Int32Array::New(v8::ArrayBuffer::New(cx, (2) * 4), 0, 2);
            int32_t *data;

            if (obj.IsEmpty()) {
                JSUtils::ReportOutOfMemory(cx);
                return false;
            }

            GL_CALL(this, GetIntegerv(name, iv));

            {
                data = static_cast<int32_t *>(JSUtils::ViewData(obj));
            }
            memcpy(data, iv, 2 * sizeof(GLint));
            value = JSUtils::ObjectOrNullValue(cx, obj);
            break;
        }

        case NGL_SCISSOR_BOX: // 4 ints
        case NGL_VIEWPORT:    // 4 ints
        {
            GLint iv[4] = { 0 };
            v8::Local<v8::Object> obj = v8::Int32Array::New(v8::ArrayBuffer::New(cx, (4) * 4), 0, 4);
            int32_t *data;

            if (obj.IsEmpty()) {
                JSUtils::ReportOutOfMemory(cx);
                return false;
            }

            GL_CALL(this, GetIntegerv(name, iv));
            {
                data = static_cast<int32_t *>(JSUtils::ViewData(obj));
            }
            memcpy(data, iv, 4 * sizeof(GLint));
            value = JSUtils::ObjectOrNullValue(cx, obj);
            break;
        }

        case NGL_COLOR_WRITEMASK: // 4 bools
        {
            GLboolean gl_bv[4] = { 0 };

            GL_CALL(this, GetBooleanv(name, gl_bv));
            v8::Local<v8::Object> obj = JSUtils::NewArray(cx, 4);
            if (obj.IsEmpty()) {
                JSUtils::ReportOutOfMemory(cx);
                return false;
            }
            size_t i;
            for (i = 0; i < 4; i++) {
                v8::Local<v8::Value> bVal = v8::Boolean::New(cx, (bool)gl_bv[i]);
                JSUtils::SetElement(cx, obj, static_cast<uint32_t>(i), bVal);
            }
            value = JSUtils::ObjectOrNullValue(cx, obj);
            break;
        }

        // The objects bound with a single target
        case NGL_CURRENT_PROGRAM:
        case NGL_VERTEX_ARRAY_BINDING: {
            v8::Local<v8::Object> thisobj = this->getJSObject();
            value = JSUtils::GetSlot(thisobj, name == NGL_CURRENT_PROGRAM
                                                  ? WebGLResource::kProgram
                                                  : WebGLResource::kVertexArray);
            if (!value->IsObject()) {
                value = v8::Null(cx);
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

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getProgramParameter(JSWebGLProgram &program, GLenum param)
{
    v8::Isolate *cx = m_Cx;
    GLint status;

    if (param == NGL_COMPLETION_STATUS_KHR) {
        return v8::Boolean::New(cx, true);
    }

    GL_CALL(this, GetProgramiv(program.id(), param, &status));

    switch (param) {
        case GL_DELETE_STATUS:
        case GL_LINK_STATUS:
        case GL_VALIDATE_STATUS:
            return v8::Boolean::New(cx, (bool)(GLboolean)status);
        default:
            return v8::Integer::New(cx, status);
    }
}

v8::Local<v8::String> JSWebGLRenderingContext::JS_getProgramInfoLog(v8::Isolate *cx, JSWebGLProgram &program)
{
    GLsizei max = 0;
    GLsizei length = 0;
    GLchar *clog;

    GL_CALL(this, GetProgramiv(program.id(), GL_INFO_LOG_LENGTH, &max));

    if (max <= 0) {
        return v8::String::Empty(cx);
    }

    clog = (GLchar *)malloc(max);
    GL_CALL(this, GetProgramInfoLog(program.id(), max, &length, clog));
    v8::Local<v8::String> log = JSUtils::NewStringLatin1(cx, clog, length);
    free(clog);

    return log;
}

v8::Local<v8::Value> JSWebGLRenderingContext::JS_getShaderParameter(JSWebGLShader &shader, GLenum pname)
{
    v8::Isolate *cx = m_Cx;
    GLint param = 0;

    if (pname == NGL_COMPILE_STATUS && shader.m_TranslateFailed) {
        return v8::Boolean::New(cx, false);
    }

    if (pname == NGL_COMPLETION_STATUS_KHR) {
        return v8::Boolean::New(cx, true);
    }

    GL_CALL(this, GetShaderiv(shader.id(), pname, &param));

    switch (pname) {
        case NGL_COMPILE_STATUS:
        case NGL_DELETE_STATUS:
            return v8::Boolean::New(cx, param != 0);
        default:
            return v8::Integer::New(cx, param);
    }
}

v8::Local<v8::String> JSWebGLRenderingContext::JS_getShaderInfoLog(v8::Isolate *cx, JSWebGLShader &shader)
{
    GLsizei length = 0;
    GLsizei max = 0;
    GLchar *clog;

    if (shader.m_TranslateFailed) {
        return JSUtils::NewString(cx, shader.m_TranslateLog.c_str());
    }

    GL_CALL(this, GetShaderiv(shader.id(), GL_INFO_LOG_LENGTH, &max));

    if (max <= 0) {
        return v8::String::Empty(cx);
    }

    clog = (GLchar *)malloc(max);
    GL_CALL(this, GetShaderInfoLog(shader.id(), max, &length, clog));
    v8::Local<v8::String> log = JSUtils::NewStringLatin1(cx, clog, length);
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

bool JSWebGLRenderingContext::JS_pixelStorei(v8::Isolate *cx, JSCallArgs &args)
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
            /*
                Nothing is converted either way, which is what both values
                allow. It threw "Not implemented" : three.js sets it before
                each texture it uploads.
            */
            if (value != GL_NONE
                && static_cast<GLenum>(value) != NGL_BROWSER_DEFAULT_WEBGL) {
                this->generateError(NGL_INVALID_VALUE,
                                    "UNPACK_COLORSPACE_CONVERSION_WEBGL is "
                                    "NONE or BROWSER_DEFAULT_WEBGL");
                break;
            }
            m_ColorspaceConversion = static_cast<GLenum>(value);
            break;
        default: {
            /* What texImage2D() and readPixels() need to know how much of an array is used */
            bool valid = value >= 0;

            switch (param) {
                case NGL_UNPACK_ALIGNMENT:
                case NGL_PACK_ALIGNMENT:
                    if ((valid = (value == 1 || value == 2 || value == 4
                                  || value == 8))) {
                        (param == NGL_PACK_ALIGNMENT ? m_Pack : m_Unpack)
                            .alignment = value;
                    }
                    break;
                case GL_UNPACK_ROW_LENGTH:
                case GL_PACK_ROW_LENGTH:
                    if (valid) {
                        (param == GL_PACK_ROW_LENGTH ? m_Pack : m_Unpack)
                            .rowLength = value;
                    }
                    break;
                case GL_UNPACK_SKIP_PIXELS:
                case GL_PACK_SKIP_PIXELS:
                    if (valid) {
                        (param == GL_PACK_SKIP_PIXELS ? m_Pack : m_Unpack)
                            .skipPixels = value;
                    }
                    break;
                case GL_UNPACK_SKIP_ROWS:
                case GL_PACK_SKIP_ROWS:
                    if (valid) {
                        (param == GL_PACK_SKIP_ROWS ? m_Pack : m_Unpack)
                            .skipRows = value;
                    }
                    break;
                case GL_UNPACK_IMAGE_HEIGHT:
                    if (valid) {
                        m_Unpack.imageHeight = value;
                    }
                    break;
                case GL_UNPACK_SKIP_IMAGES:
                    if (valid) {
                        m_Unpack.skipImages = value;
                    }
                    break;
                default:
                    valid = true;
                    break;
            }

            if (!valid) {
                this->generateError(NGL_INVALID_VALUE,
                                    "the value of a pixel store parameter");
                break;
            }

            GL_CALL(this, PixelStorei(param, value));
            break;
        }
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

void JSWebGLRenderingContext::JS_shaderSource(JSWebGLShader &shader, v8::Local<v8::String> source)
{
    shader.setShaderSource(source);
}

bool JSWebGLRenderingContext::JS_texImage2D(v8::Isolate *cx, JSCallArgs &args)
{
    return this->texImage(cx, args, 2, false);
}


void JSWebGLRenderingContext::JS_texParameteri(GLuint target, GLuint pname, GLuint param)
{
    GL_CALL(this, TexParameteri(target, pname, param));
}

// {{{ Helpers for uniformXXX, uniformMatrixXXX, vertexAttribXXX
static JSWebGLUniformLocation *NGL_uniformLocation(v8::Isolate *cx,
                                                   v8::Local<v8::Value> val)
{
    JSWebGLUniformLocation *webglLocation = nullptr;

    if (val->IsObject()) {
        v8::Local<v8::Object> location = val.As<v8::Object>();
        webglLocation = JSWebGLUniformLocation::GetInstance(location);
    }

    if (!webglLocation) {
        JSUtils::ReportError(cx, "Invalid argument");
    }

    return webglLocation;
}

/*
    Gives the content of |val| : a typed array of the right type, or a plain
    array that is converted to one. |holder| owns the data, or |storage| when
    it's a small array (JSUtils::ReadView()) : the caller must not run JS
    until it's done with it.
*/
template <typename T, typename IsFn, typename NewFn>
static bool NGL_arrayData(v8::Isolate *cx, v8::Local<v8::Value> val,
                          v8::Local<v8::Object> *holder,
                          JSUtils::ViewStorage *storage, T **data,
                          GLsizei *length, const char *typeName, IsFn isType,
                          NewFn newFromArray)
{
    bool isarray = false;

    if (val->IsObject()) {
        v8::Local<v8::Object> array = val.As<v8::Object>();

        if (isType(array)) {
            *holder = array;
        } else {
            if (!JSUtils::IsArrayObject(cx, array, &isarray)) {
                return false;
            }
            if (isarray) {
                *holder = newFromArray(cx, array);
                if (holder->IsEmpty()) {
                    return false;
                }
            }
        }
    }

    if (holder->IsEmpty()) {
        JSUtils::ReportError(cx, "Array is not a %s array", typeName);
        return false;
    }

    *data   = reinterpret_cast<T *>(JSUtils::ReadView(*holder, storage).data());
    *length = static_cast<GLsizei>(holder->As<v8::TypedArray>()->Length());

    return true;
}

static bool NGL_floatArray(v8::Isolate *cx, v8::Local<v8::Value> val,
                           v8::Local<v8::Object> *holder,
                           JSUtils::ViewStorage *storage, GLfloat **data,
                           GLsizei *length)
{
    return NGL_arrayData(cx, val, holder, storage, data, length, "Float32",
        [](v8::Local<v8::Object> obj) { return obj->IsFloat32Array(); },
        [](v8::Isolate *cx, v8::Local<v8::Object> arr) {
            return JSUtils::NewTypedArrayFrom<v8::Float32Array>(cx, arr);
        });
}

static bool NGL_intArray(v8::Isolate *cx, v8::Local<v8::Value> val,
                         v8::Local<v8::Object> *holder,
                         JSUtils::ViewStorage *storage, GLint **data,
                         GLsizei *length)
{
    return NGL_arrayData(cx, val, holder, storage, data, length, "Int32",
        [](v8::Local<v8::Object> obj) { return obj->IsInt32Array(); },
        [](v8::Isolate *cx, v8::Local<v8::Object> arr) {
            return JSUtils::NewTypedArrayFrom<v8::Int32Array>(cx, arr);
        });
}

/*
    The srcOffset and srcLength of WebGL 2, arguments |index| and |index| + 1 :
    the part of the array to use. False (with an error) if it's out of it.
*/
template <typename T>
static bool NGL_subRange(v8::Isolate *cx, JSCallArgs &args, unsigned index,
                         T **data, GLsizei *length)
{
    uint32_t offset = 0, count = 0;

    if (args.length() > index && !JSUtils::ToUint32(cx, args[index], &offset)) {
        return false;
    }
    if (args.length() > index + 1 && !JSUtils::ToUint32(cx, args[index + 1], &count)) {
        return false;
    }

    if (offset > static_cast<uint32_t>(*length)
        || (count && count > static_cast<uint32_t>(*length) - offset)) {
        JSUtils::ReportError(cx, "Invalid srcOffset or srcLength");
        return false;
    }

    *data += offset;
    *length = count ? count : *length - offset;

    return true;
}

bool NGL_uniformxf(Canvas3DContext *glctx,
                   v8::Isolate *cx,
                   JSCallArgs &args,
                   int nb)
{
    double v[4] = { 0., 0., 0., 0. };

    if (nb < 1 || nb > 4 || args.length() < static_cast<unsigned>(nb) + 1) {
        JSUtils::ReportError(cx, "uniform%df() needs %d arguments", nb, nb + 1);
        return false;
    }

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args[0]->IsNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args[0]);
    if (!webglLocation) {
        return false;
    }

    for (int i = 0; i < nb; i++) {
        if (!JSUtils::ToNumber(cx, args[i + 1], &v[i])) {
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
                    v8::Isolate *cx,
                    JSCallArgs &args,
                    int nb)
{
    GLsizei length;
    GLfloat *carray;
    v8::Local<v8::Object> holder;
    JSUtils::ViewStorage storage;

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args.get(0)->IsNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation
        || !NGL_floatArray(cx, args.get(1), &holder, &storage, &carray, &length)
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
                   v8::Isolate *cx,
                   JSCallArgs &args,
                   int nb)
{
    int32_t v[4] = { 0, 0, 0, 0 };

    if (nb < 1 || nb > 4 || args.length() < static_cast<unsigned>(nb) + 1) {
        JSUtils::ReportError(cx, "uniform%di() needs %d arguments", nb, nb + 1);
        return false;
    }

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args[0]->IsNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args[0]);
    if (!webglLocation) {
        return false;
    }

    for (int i = 0; i < nb; i++) {
        if (!JSUtils::ToInt32(cx, args[i + 1], &v[i])) {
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
                    v8::Isolate *cx,
                    JSCallArgs &args,
                    int nb)
{
    GLsizei length;
    GLint *carray;
    v8::Local<v8::Object> holder;
    JSUtils::ViewStorage storage;

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args.get(0)->IsNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation
        || !NGL_intArray(cx, args.get(1), &holder, &storage, &carray, &length)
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
                          v8::Isolate *cx,
                          JSCallArgs &args,
                          int nb)
{
    GLsizei length;
    GLfloat *carray;
    v8::Local<v8::Object> holder;
    JSUtils::ViewStorage storage;

    /* WebGL ignores a null location (a uniform the program doesn't use) */

    if (args.get(0)->IsNullOrUndefined()) {

        return true;

    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation) {
        return false;
    }

    GLboolean transpose = JSUtils::ToBoolean(cx, args.get(1));

    if (!NGL_floatArray(cx, args.get(2), &holder, &storage, &carray, &length)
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
                        v8::Isolate *cx,
                        JSCallArgs &args,
                        int nb)
{
    GLuint index;
    double v[4] = { 0., 0., 0., 0. };

    if (nb < 1 || nb > 4 || args.length() < static_cast<unsigned>(nb) + 1) {
        JSUtils::ReportError(cx, "vertexAttrib%df() needs %d arguments", nb,
                           nb + 1);
        return false;
    }

    if (!JSUtils::ToUint32(cx, args[0], &index)) {
        return false;
    }

    for (int i = 0; i < nb; i++) {
        if (!JSUtils::ToNumber(cx, args[i + 1], &v[i])) {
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
                         v8::Isolate *cx,
                         JSCallArgs &args,
                         int nb)
{
    GLuint index;
    GLfloat *carray;
    GLsizei length;
    v8::Local<v8::Object> holder;
    JSUtils::ViewStorage storage;

    if (!args.get(0)->IsNumber()) {
        JSUtils::ReportError(cx, "Invalid argument");
        return false;
    }

    if (!JSUtils::ToUint32(cx, args[0], &index)
        || !NGL_floatArray(cx, args.get(1), &holder, &storage, &carray, &length)) {
        return false;
    }

    if (length < nb) {
        JSUtils::ReportError(cx, "vertexAttrib%dfv() needs an array of %d values",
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
static bool NGL_uintArray(v8::Isolate *cx, v8::Local<v8::Value> val,
                          v8::Local<v8::Object> *holder,
                          JSUtils::ViewStorage *storage, GLuint **data,
                          GLsizei *length)
{
    return NGL_arrayData(cx, val, holder, storage, data, length, "Uint32",
        [](v8::Local<v8::Object> obj) { return obj->IsUint32Array(); },
        [](v8::Isolate *cx, v8::Local<v8::Object> arr) {
            return JSUtils::NewTypedArrayFrom<v8::Uint32Array>(cx, arr);
        });
}

static bool NGL_uniformxui(Canvas3DContext *glctx, v8::Isolate *cx,
                           JSCallArgs &args, int nb)
{
    uint32_t v[4] = { 0, 0, 0, 0 };

    if (args.length() < static_cast<unsigned>(nb) + 1) {
        JSUtils::ReportError(cx, "uniform%dui() needs %d arguments", nb, nb + 1);
        return false;
    }

    if (args[0]->IsNullOrUndefined()) {
        return true;
    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args[0]);
    if (!webglLocation) {
        return false;
    }

    for (int i = 0; i < nb; i++) {
        if (!JSUtils::ToUint32(cx, args[i + 1], &v[i])) {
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

static bool NGL_uniformxuiv(Canvas3DContext *glctx, v8::Isolate *cx,
                            JSCallArgs &args, int nb)
{
    GLsizei length;
    GLuint *carray;
    v8::Local<v8::Object> holder;
    JSUtils::ViewStorage storage;

    if (args.get(0)->IsNullOrUndefined()) {
        return true;
    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation
        || !NGL_uintArray(cx, args.get(1), &holder, &storage, &carray, &length)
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
static bool NGL_uniformMatrixCxR(Canvas3DContext *glctx, v8::Isolate *cx,
                                 JSCallArgs &args, int cols, int rows)
{
    GLsizei length;
    GLfloat *carray;
    v8::Local<v8::Object> holder;
    JSUtils::ViewStorage storage;

    if (args.get(0)->IsNullOrUndefined()) {
        return true;
    }

    JSWebGLUniformLocation *webglLocation = NGL_uniformLocation(cx, args.get(0));
    if (!webglLocation) {
        return false;
    }

    GLboolean transpose = JSUtils::ToBoolean(cx, args.get(1));

    if (!NGL_floatArray(cx, args.get(2), &holder, &storage, &carray, &length)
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
    bool JSWebGLRenderingContext::JS_##NAME(v8::Isolate *cx, JSCallArgs &args) \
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

bool JSWebGLRenderingContext::JS_vertexAttribI4iv(v8::Isolate *cx, JSCallArgs &args)
{
    GLuint index;
    GLint *carray;
    GLsizei length;
    v8::Local<v8::Object> holder;
    JSUtils::ViewStorage storage;

    if (!JSUtils::ToUint32(cx, args.get(0), &index)
        || !NGL_intArray(cx, args.get(1), &holder, &storage, &carray, &length)
        || !NGL_subRange(cx, args, 2, &carray, &length)) {
        return false;
    }

    if (length < 4) {
        JSUtils::ReportError(cx, "vertexAttribI4iv() needs an array of 4 values");
        return false;
    }

    GL_CALL(this, VertexAttribI4iv(index, carray));

    return true;
}

bool JSWebGLRenderingContext::JS_vertexAttribI4uiv(v8::Isolate *cx, JSCallArgs &args)
{
    GLuint index;
    GLuint *carray;
    GLsizei length;
    v8::Local<v8::Object> holder;
    JSUtils::ViewStorage storage;

    if (!JSUtils::ToUint32(cx, args.get(0), &index)
        || !NGL_uintArray(cx, args.get(1), &holder, &storage, &carray, &length)
        || !NGL_subRange(cx, args, 2, &carray, &length)) {
        return false;
    }

    if (length < 4) {
        JSUtils::ReportError(cx, "vertexAttribI4uiv() needs an array of 4 values");
        return false;
    }

    GL_CALL(this, VertexAttribI4uiv(index, carray));

    return true;
}
#endif
// }}}

bool JSWebGLRenderingContext::JS_uniform1f(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxf(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_uniform1fv(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxfv(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_uniform1i(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxi(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_uniform1iv(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxiv(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_uniform2f(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxf(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniform2fv(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxfv(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniform2i(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxi(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniform2iv(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxiv(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniform3f(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxf(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniform3fv(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxfv(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniform3i(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxi(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniform3iv(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxiv(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniform4f(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxf(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_uniform4fv(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxfv(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_uniform4i(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxi(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_uniform4iv(v8::Isolate *cx, JSCallArgs &args)
{
    return NGL_uniformxiv(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_uniformMatrix2fv(v8::Isolate *cx,
                                                  JSCallArgs &args)
{
    return NGL_uniformMatrixxfv(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_uniformMatrix3fv(v8::Isolate *cx,
                                                  JSCallArgs &args)
{
    return NGL_uniformMatrixxfv(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_uniformMatrix4fv(v8::Isolate *cx,
                                                  JSCallArgs &args)
{
    return NGL_uniformMatrixxfv(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_vertexAttrib1f(v8::Isolate *cx,
                                                JSCallArgs &args)
{
    return NGL_vertexAttribxf(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_vertexAttrib1fv(v8::Isolate *cx,
                                                 JSCallArgs &args)
{
    return NGL_vertexAttribxfv(this, cx, args, 1);
}

bool JSWebGLRenderingContext::JS_vertexAttrib2f(v8::Isolate *cx,
                                                JSCallArgs &args)
{
    return NGL_vertexAttribxf(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_vertexAttrib2fv(v8::Isolate *cx,
                                                 JSCallArgs &args)
{
    return NGL_vertexAttribxfv(this, cx, args, 2);
}

bool JSWebGLRenderingContext::JS_vertexAttrib3f(v8::Isolate *cx,
                                                JSCallArgs &args)
{
    return NGL_vertexAttribxf(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_vertexAttrib3fv(v8::Isolate *cx,
                                                 JSCallArgs &args)
{
    return NGL_vertexAttribxfv(this, cx, args, 3);
}

bool JSWebGLRenderingContext::JS_vertexAttrib4f(v8::Isolate *cx,
                                                JSCallArgs &args)
{
    return NGL_vertexAttribxf(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_vertexAttrib4fv(v8::Isolate *cx,
                                                 JSCallArgs &args)
{
    return NGL_vertexAttribxfv(this, cx, args, 4);
}

bool JSWebGLRenderingContext::JS_vertexAttribPointer(v8::Isolate *cx,
                                                     JSCallArgs &args)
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

    if (type == NGL_HALF_FLOAT_OES) {
        type = GL_HALF_FLOAT;
    }

    if (!this->attribPointer(cx, attr, size, type, stride, offset, false)) {
        return true;
    }

    GL_CALL(this, VertexAttribPointer(attr, size, type, (GLboolean)normalized,
                                      stride, (void *)(intptr_t)offset));

    return true;
}

void JSWebGLRenderingContext::JS_useProgram(v8::Isolate *cx, JSWebGLProgram *program)
{
    if (!program) {
        v8::Local<v8::Object> thisobj = this->getJSObject();
        JSWebGLProgram::Unbind(thisobj, WebGLResource::kProgram);
        GL_CALL(this, UseProgram(0));
        return;
    }

    program->bind();

    GL_CALL(this, UseProgram(program->id()));
}

void JSWebGLRenderingContext::JS_viewport(GLint x, GLint y, GLint w, GLint h)
{
    /* Pixels of the framebuffer, as in the binding of ANGLE (WebGLContext::viewport()) */
    GL_CALL(this, Viewport(x, y, w, h));
}

uint32_t JSWebGLRenderingContext::JS_getError()
{
    GLenum err;

    if (m_Error) {
        /* The one of the binding (generateError()) : the call that made it didn't reach OpenGL */
        err     = m_Error;
        m_Error = 0;

        return err;
    }

    GL_CALL_RET(this, GetError(), err);

    return err;
}

void JSWebGLRenderingContext::JS_swapBuffer()
{
}

#ifndef NIDIUM_WEBGL_ANGLE
/* Key of the template of WebGL2RenderingContext (NidiumLocalContext::getTemplate()) */
static JSClass g_WebGL2Key = { "WebGL2RenderingContext", 0 };

static void WebGLIllegalConstructor(const v8::FunctionCallbackInfo<v8::Value> &info)
{
    JSUtils::ThrowTypeError(info.GetIsolate(), "Illegal constructor");
}

/* The constructor of WebGL2RenderingContext in the current context */
static v8::Local<v8::Function> WebGL2Constructor(v8::Isolate *cx)
{
    v8::Local<v8::FunctionTemplate> tpl2
        = NidiumLocalContext::Get()->getTemplate(&g_WebGL2Key);
    v8::Local<v8::Function> ctor2;

    if (tpl2.IsEmpty()
        || !tpl2->GetFunction(cx->GetCurrentContext()).ToLocal(&ctor2)) {
        return v8::Local<v8::Function>();
    }

    return ctor2;
}
#endif

void JSWebGLRenderingContext::RegisterObject(v8::Isolate *cx)
{
    v8::Local<v8::Value> ctor;
    v8::Local<v8::Object> obj = JSWebGLRenderingContext::ExposeClass<0>(
                cx, "WebGLRenderingContext",
                NIDIUM_JSCLASS_HAS_SLOTS(WebGLResource::kSlots));

    if (obj.IsEmpty() || !JSUtils::GetProperty(cx, obj, "constructor", &ctor)
        || !ctor->IsObject()) {
        return;
    }

    JSUtils::DefineConstDoubles(cx, obj, JSWebGLRenderingContext::ListConstDoubles());
    JSUtils::DefineConstDoubles(cx, ctor.As<v8::Object>(),
                          JSWebGLRenderingContext::ListConstDoubles());

#ifndef NIDIUM_WEBGL_ANGLE
    /*
        WebGL2RenderingContext : objects of the same native class, made by the
        template of WebGLRenderingContext (its methods accept them), whose
        prototype is the one of this constructor : the methods and the
        constants of both versions.
    */
    NidiumLocalContext *nlc           = NidiumLocalContext::Get();
    v8::Local<v8::Context> context    = cx->GetCurrentContext();
    v8::Local<v8::FunctionTemplate> tpl2 = nlc->getTemplate(&g_WebGL2Key);

    if (tpl2.IsEmpty()) {
        v8::Local<v8::FunctionTemplate> tpl = nlc->getTemplate(GetJSClass());
        v8::Local<v8::Signature> sig        = v8::Signature::New(cx, tpl);

        tpl2 = v8::FunctionTemplate::New(cx, WebGLIllegalConstructor);
        tpl2->SetClassName(JSUtils::Name(cx, g_WebGL2Key.name));

        v8::Local<v8::ObjectTemplate> pt = tpl2->PrototypeTemplate();

        for (const JSPropertySpec *ps = ListProperties(); ps && ps->name; ps++) {
            v8::Local<v8::FunctionTemplate> setter;

            if (ps->setter) {
                setter = v8::FunctionTemplate::New(
                    cx, ps->setter, v8::Local<v8::Value>(), sig, 1,
                    v8::ConstructorBehavior::kThrow);
            }

            pt->SetAccessorProperty(
                JSUtils::Name(cx, ps->name),
                v8::FunctionTemplate::New(cx, ps->getter, v8::Local<v8::Value>(),
                                          sig, 0, v8::ConstructorBehavior::kThrow),
                setter, v8::DontDelete);
        }

        /* A method of WebGL 2 replaces the one of WebGL 1 with the same name */
        std::set<std::string> names;
        std::vector<const JSFunctionSpec *> methods;

        for (const JSFunctionSpec *fs = ListMethods2(); fs->name; fs++) {
            if (names.insert(fs->name).second) {
                methods.push_back(fs);
            }
        }
        for (const JSFunctionSpec *fs = ListMethods(); fs->name; fs++) {
            if (names.insert(fs->name).second) {
                methods.push_back(fs);
            }
        }

        for (const JSFunctionSpec *fs : methods) {
            v8::Local<v8::String> fname = JSUtils::Name(cx, fs->name);

            /* The name of a method is the data of its function (ClassMapper) */
            pt->Set(fname,
                    v8::FunctionTemplate::New(cx, fs->call, fname, sig, fs->nargs,
                                              v8::ConstructorBehavior::kThrow),
                    v8::DontDelete);
        }

        nlc->addTemplate(&g_WebGL2Key, tpl2);
    }

    v8::Local<v8::Function> ctor2;
    v8::Local<v8::Value> proto2;

    if (!tpl2->GetFunction(context).ToLocal(&ctor2)
        || context->Global()
               ->DefineOwnProperty(context, JSUtils::Name(cx, g_WebGL2Key.name),
                                   ctor2, v8::DontEnum)
               .IsNothing()
        || !ctor2->Get(context, JSUtils::Name(cx, "prototype")).ToLocal(&proto2)
        || !proto2->IsObject()) {
        return;
    }

    JSUtils::DefineConstDoubles(cx, proto2.As<v8::Object>(), ListConstDoubles());
    JSUtils::DefineConstDoubles(cx, proto2.As<v8::Object>(), ListConstDoubles2());
    JSUtils::DefineConstDoubles(cx, ctor2, ListConstDoubles());
    JSUtils::DefineConstDoubles(cx, ctor2, ListConstDoubles2());
#endif
}

v8::Local<v8::Object> JSWebGLRenderingContext::CreateContext(v8::Isolate *cx,
                                                 CanvasHandler *handler,
                                                 int width,
                                                 int height,
                                                 Interface::UIInterface *ui,
                                                 int version,
                                                 v8::Local<v8::Object> attributes)
{
    bool antialias = true;

    if (!attributes.IsEmpty()) {
        v8::Local<v8::Value> val;

        if (!JSUtils::GetProperty(cx, attributes, "antialias", &val)) {
            return v8::Local<v8::Object>();
        }
        if (!val->IsUndefined()) {
            antialias = JSUtils::ToBoolean(cx, val);
        }
    }

    JSWebGLRenderingContext *ctx = new JSWebGLRenderingContext(
        handler, cx, width, height, ui, version, antialias ? 4 : 0);

    ctx->m_Antialias = antialias;

    handler->setContext(static_cast<Canvas3DContext *>(ctx));

    v8::Local<v8::Object> ret = JSWebGLRenderingContext::CreateObject(cx, ctx);

#ifndef NIDIUM_WEBGL_ANGLE
    if (version == 2 && !ret.IsEmpty()) {
        v8::Local<v8::Context> context = cx->GetCurrentContext();
        v8::Local<v8::Function> ctor2  = WebGL2Constructor(cx);
        v8::Local<v8::Value> proto2;

        if (ctor2.IsEmpty()
            || !ctor2->Get(context, JSUtils::Name(cx, "prototype")).ToLocal(&proto2)
            || ret->SetPrototype(context, proto2).IsNothing()) {
            return v8::Local<v8::Object>();
        }
    }
#endif

    return ret;
}

void JSWebGLRenderingContext::RegisterAllObjects(v8::Isolate *cx)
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
