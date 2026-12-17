/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jswebgllegacy_h__
#define binding_jswebgllegacy_h__

#include <string>

#include "Binding/ClassMapper.h"

#include "Graphics/GLHeader.h"

#include "Graphics/CanvasContext.h"
#include "Graphics/Canvas3DContext.h"
#include "Graphics/CanvasHandler.h"
#include "Graphics/GLContext.h"
#include "WebGL_Types.h"

namespace Nidium {
namespace Binding {

// {{{ WebGL Classes declaration
class JSWebGLBuffer;
class JSWebGLFramebuffer;
class JSWebGLProgram;
class JSWebGLRenderbuffer;
class JSWebGLShader;
class JSWebGLTexture;
class JSWebGLVertexArrayObject;
class JSWebGLQuery;
class JSWebGLSampler;
class JSWebGLSync;
class JSWebGLTransformFeedback;

// {{{ JSWebGLRenderingContext
class JSWebGLRenderingContext : public ClassMapper<JSWebGLRenderingContext>,
                                public Graphics::Canvas3DContext
{
public:
    /* The context keeps its canvas alive */
    void jsTrace(class JSTracer *trc) override
    {
        this->traceHandler(trc);
    }

    /*
        |version| : 1 for "webgl", 2 for "webgl2". |samples| of the default
        framebuffer : 0 without antialiasing.
    */
    JSWebGLRenderingContext(Graphics::CanvasHandler *handler,
                            struct JSContext *cx,
                            int width,
                            int height,
                            Interface::UIInterface *ui,
                            int version = 1,
                            int samples = 4)
        : Graphics::Canvas3DContext(handler, cx, width, height, ui,
                                    [version, samples]() {
                                        Graphics::WebGLAttributes a;
                                        a.antialias = (samples != 0);
                                        a.version   = version;
                                        return a;
                                    }()),
          m_Version(version) {}
    ~JSWebGLRenderingContext();
    static void RegisterObject(JSContext *cx);
    static void RegisterAllObjects(JSContext *cx);
	static JSFunctionSpec *ListMethods();
	static JSPropertySpec *ListProperties();
	static NidiumConstDoubleSpec *ListConstDoubles();
    JSObject *getJSInstance() override {
        return this->getJSObject();
    }

    /*
        The JS object of a new context : a WebGLRenderingContext, or a
        WebGL2RenderingContext for |version| 2 (the same native class, with
        another prototype). |attributes| : the second argument of
        getContext(), or null.
    */
    static JSObject *CreateContext(JSContext *cx,
                                   Graphics::CanvasHandler *handler,
                                   int width,
                                   int height,
                                   Interface::UIInterface *ui,
                                   int version,
                                   JS::HandleObject attributes);

    int version() const
    {
        return m_Version;
    }

    /* The methods of WebGL 2 that WebGL 1 doesn't have */
    static JSFunctionSpec *ListMethods2();
    static NidiumConstDoubleSpec *ListConstDoubles2();

    /*
        Calls of the extensions, see JSWebGLExtension. Public : the
        extensions forward their methods to them.
    */
    void JS_drawArraysInstanced(GLenum mode, GLint first, GLsizei count, GLsizei instances);
    void JS_drawElementsInstanced(GLenum mode, GLsizei count, GLenum type, int64_t offset, GLsizei instances);
    void JS_vertexAttribDivisor(GLuint index, GLuint divisor);
    JSObject *JS_createVertexArray(JSContext *cx);
    void JS_deleteVertexArray(JSContext *cx, JSWebGLVertexArrayObject *vao);
    bool JS_isVertexArray(JSWebGLVertexArrayObject *vao);
    void JS_bindVertexArray(JSContext *cx, JSWebGLVertexArrayObject *vao);
    NIDIUM_DECL_JSCALL(drawBuffers);
    JSObject *JS_createQuery(JSContext *cx);
    void JS_deleteQuery(JSWebGLQuery *query);
    bool JS_isQuery(JSWebGLQuery *query);
    void JS_beginQuery(GLenum target, JSWebGLQuery &query);
    void JS_endQuery(GLenum target);
    JS::Value JS_getQuery(JSContext *cx, GLenum target, GLenum pname);
    JS::Value JS_getQueryParameter(JSWebGLQuery &query, GLenum pname);
    void JS_queryCounter(JSWebGLQuery &query, GLenum target);

protected:
	bool JS_isContextLost();
	uint32_t JS_checkFramebufferStatus(GLenum target);
	NIDIUM_DECL_JSCALL(getExtension);
	void JS_activeTexture(GLuint texture);
	void JS_attachShader(JSWebGLProgram &program, JSWebGLShader &shader);
	void JS_bindAttribLocation(JSContext *cx, JSWebGLProgram &program, GLuint vertex, JS::HandleString name);
	void JS_bindBuffer(JSContext *cx, GLenum target, JSWebGLBuffer *buffer);
	void JS_bindRenderbuffer(JSContext *cx, GLenum target, JSWebGLRenderbuffer *buffer);
	void JS_bindFramebuffer(JSContext *cx, GLenum target, JSWebGLFramebuffer *buffer);
	void JS_bindTexture(JSContext *cx, GLenum target, JSWebGLTexture *texture);
	void JS_copyTexImage2D(GLenum target, GLint level, GLenum internalFormat, GLint x, GLint y, GLsizei width, GLsizei height, GLint border);
	void JS_copyTexSubImage2D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint x, GLint y, GLsizei width, GLsizei height);
	void JS_blendEquation(GLuint mode);
	void JS_blendEquationSeparate(GLuint modeRGB, GLenum modeAlpha);
	void JS_blendFunc(GLenum sfactor, GLuint dfactor);
	void JS_blendFuncSeparate(GLuint srcRGB, GLuint dstRGB, GLenum srcAlpha, GLenum dstAlpha);
	NIDIUM_DECL_JSCALL(bufferData);
	NIDIUM_DECL_JSCALL(bufferSubData);
	void JS_clear(GLbitfield bits);
	void JS_clearColor(double r, double g, double b, double a);
	void JS_clearDepth(double clampd);
	void JS_clearStencil(GLint s);
	void JS_colorMask(std::optional<bool> red, std::optional<bool> green, std::optional<bool> blue, std::optional<bool> alpha);
	NIDIUM_DECL_JSCALL(compileShader);
	NIDIUM_DECL_JSCALL(createBuffer);
	NIDIUM_DECL_JSCALL(createFramebuffer);
	NIDIUM_DECL_JSCALL(createRenderbuffer);
	NIDIUM_DECL_JSCALL(createProgram);
	NIDIUM_DECL_JSCALL(createShader);
	NIDIUM_DECL_JSCALL(createTexture);
	void JS_cullFace(GLuint mode);
	NIDIUM_DECL_JSCALL(deleteBuffer);
	NIDIUM_DECL_JSCALL(deleteFramebuffer);
	NIDIUM_DECL_JSCALL(deleteProgram);
	NIDIUM_DECL_JSCALL(deleteRenderbuffer);
	NIDIUM_DECL_JSCALL(deleteShader);
	NIDIUM_DECL_JSCALL(deleteTexture);
	void JS_depthFunc(GLenum func);
	void JS_depthMask(bool flag);
	NIDIUM_DECL_JSCALL(depthRange);
	void JS_detachShader(JSWebGLProgram &program, JSWebGLShader &shader);
	void JS_disable(GLenum cap);
	void JS_disableVertexAttribArray(GLuint attr);
	void JS_drawArrays(GLenum mode, GLint first, GLsizei count);
	NIDIUM_DECL_JSCALL(drawElements);
	void JS_enable(GLuint bits);
	void JS_enableVertexAttribArray(GLuint attr);
	void JS_finish();
	void JS_flush();
	JSObject * JS_getUniformLocation(JSContext *cx, JSWebGLProgram &program, JS::HandleString name);
	NIDIUM_DECL_JSCALL(getShaderPrecisionFormat);
	void JS_framebufferRenderbuffer(GLenum target, GLenum attachement, GLenum renderbuffertarget, JSWebGLRenderbuffer &renderbuffer);
	NIDIUM_DECL_JSCALL(framebufferTexture2D);
	void JS_frontFace(GLuint mode);
	void JS_generateMipmap(GLenum target);
	NIDIUM_DECL_JSCALL(getActiveAttrib);
	NIDIUM_DECL_JSCALL(getActiveUniform);
	int32_t JS_getAttribLocation(JSContext *cx, JSWebGLProgram &program, JS::HandleString attr);
	NIDIUM_DECL_JSCALL(getParameter);
	JS::Value JS_getProgramParameter(JSWebGLProgram &program, GLenum param);
	JSString * JS_getProgramInfoLog(JSContext *cx, JSWebGLProgram &program);
	JS::Value JS_getShaderParameter(JSWebGLShader &shader, GLenum pname);
	JSString * JS_getShaderInfoLog(JSContext *cx, JSWebGLShader &shader);
	void JS_lineWidth(double width);
	void JS_linkProgram(JSWebGLProgram &program);
	NIDIUM_DECL_JSCALL(pixelStorei);
	void JS_renderbufferStorage(GLenum target, GLenum internalFormat, GLsizei width, GLsizei height);
	void JS_scissor(GLint x, GLint y, GLsizei width, GLsizei height);
	void JS_shaderSource(JSWebGLShader &shader, JS::HandleString source);
	NIDIUM_DECL_JSCALL(texImage2D);
	void JS_texParameteri(GLuint target, GLuint pname, GLuint param);
	NIDIUM_DECL_JSCALL(uniform1f);
	NIDIUM_DECL_JSCALL(uniform1fv);
	NIDIUM_DECL_JSCALL(uniform1i);
	NIDIUM_DECL_JSCALL(uniform1iv);
	NIDIUM_DECL_JSCALL(uniform2f);
	NIDIUM_DECL_JSCALL(uniform2fv);
	NIDIUM_DECL_JSCALL(uniform2i);
	NIDIUM_DECL_JSCALL(uniform2iv);
	NIDIUM_DECL_JSCALL(uniform3f);
	NIDIUM_DECL_JSCALL(uniform3fv);
	NIDIUM_DECL_JSCALL(uniform3i);
	NIDIUM_DECL_JSCALL(uniform3iv);
	NIDIUM_DECL_JSCALL(uniform4f);
	NIDIUM_DECL_JSCALL(uniform4fv);
	NIDIUM_DECL_JSCALL(uniform4i);
	NIDIUM_DECL_JSCALL(uniform4iv);
	NIDIUM_DECL_JSCALL(uniformMatrix2fv);
	NIDIUM_DECL_JSCALL(uniformMatrix3fv);
	NIDIUM_DECL_JSCALL(uniformMatrix4fv);
	NIDIUM_DECL_JSCALL(vertexAttrib1f);
	NIDIUM_DECL_JSCALL(vertexAttrib1fv);
	NIDIUM_DECL_JSCALL(vertexAttrib2f);
	NIDIUM_DECL_JSCALL(vertexAttrib2fv);
	NIDIUM_DECL_JSCALL(vertexAttrib3f);
	NIDIUM_DECL_JSCALL(vertexAttrib3fv);
	NIDIUM_DECL_JSCALL(vertexAttrib4f);
	NIDIUM_DECL_JSCALL(vertexAttrib4fv);
	NIDIUM_DECL_JSCALL(vertexAttribPointer);
	void JS_viewport(GLint x, GLint y, GLint w, GLint h);
	void JS_useProgram(JSContext *cx, JSWebGLProgram *program);
	uint32_t JS_getError();
	void JS_swapBuffer();

	// WebGL 1, completed
	NIDIUM_DECL_JSGETTER(drawingBufferWidth);
	NIDIUM_DECL_JSGETTER(drawingBufferHeight);
	NIDIUM_DECL_JSGETTER(canvas);
	JSObject *JS_getContextAttributes(JSContext *cx);
	JSObject *JS_getSupportedExtensions(JSContext *cx);
	void JS_blendColor(double r, double g, double b, double a);
	void JS_hint(GLenum target, GLenum mode);
	bool JS_isEnabled(GLenum cap);
	void JS_polygonOffset(double factor, double units);
	void JS_sampleCoverage(double value, bool invert);
	void JS_stencilFunc(GLenum func, GLint ref, GLuint mask);
	void JS_stencilFuncSeparate(GLenum face, GLenum func, GLint ref, GLuint mask);
	void JS_stencilMask(GLuint mask);
	void JS_stencilMaskSeparate(GLenum face, GLuint mask);
	void JS_stencilOp(GLenum fail, GLenum zfail, GLenum zpass);
	void JS_stencilOpSeparate(GLenum face, GLenum fail, GLenum zfail, GLenum zpass);
	void JS_texParameterf(GLenum target, GLenum pname, double param);
	JS::Value JS_getTexParameter(GLenum target, GLenum pname);
	JS::Value JS_getBufferParameter(GLenum target, GLenum pname);
	JS::Value JS_getRenderbufferParameter(GLenum target, GLenum pname);
	JS::Value JS_getFramebufferAttachmentParameter(GLenum target, GLenum attachment, GLenum pname);
	JS::Value JS_getVertexAttrib(JSContext *cx, GLuint index, GLenum pname);
	double JS_getVertexAttribOffset(GLuint index, GLenum pname);
	void JS_validateProgram(JSWebGLProgram &program);
	JSString *JS_getShaderSource(JSContext *cx, JSWebGLShader &shader);
	JSObject *JS_getAttachedShaders(JSContext *cx, JSWebGLProgram &program);
	bool JS_isBuffer(JS::HandleValue obj);
	bool JS_isFramebuffer(JS::HandleValue obj);
	bool JS_isProgram(JS::HandleValue obj);
	bool JS_isRenderbuffer(JS::HandleValue obj);
	bool JS_isShader(JS::HandleValue obj);
	bool JS_isTexture(JS::HandleValue obj);
	NIDIUM_DECL_JSCALL(texSubImage2D);
	NIDIUM_DECL_JSCALL(readPixels);
	NIDIUM_DECL_JSCALL(compressedTexImage2D);
	NIDIUM_DECL_JSCALL(compressedTexSubImage2D);
	NIDIUM_DECL_JSCALL(getUniform);

	// WebGL 2
	NIDIUM_DECL_JSCALL(getBufferSubData);
	void JS_copyBufferSubData(GLenum readTarget, GLenum writeTarget, int64_t readOffset, int64_t writeOffset, int64_t size);
	void JS_blitFramebuffer(GLint srcX0, GLint srcY0, GLint srcX1, GLint srcY1, GLint dstX0, GLint dstY0, GLint dstX1, GLint dstY1, GLbitfield mask, GLenum filter);
	void JS_framebufferTextureLayer(GLenum target, GLenum attachment, JSWebGLTexture *texture, GLint level, GLint layer);
	void JS_invalidateFramebuffer(GLenum target, JS::HandleValue attachments);
	void JS_invalidateSubFramebuffer(GLenum target, JS::HandleValue attachments, GLint x, GLint y, GLsizei width, GLsizei height);
	void JS_readBuffer(GLenum src);
	JS::Value JS_getInternalformatParameter(JSContext *cx, GLenum target, GLenum internalformat, GLenum pname);
	void JS_renderbufferStorageMultisample(GLenum target, GLsizei samples, GLenum internalformat, GLsizei width, GLsizei height);
	void JS_texStorage2D(GLenum target, GLsizei levels, GLenum internalformat, GLsizei width, GLsizei height);
#if defined(_WIN32) && !defined(NIDIUM_WEBGL_ANGLE)
	bool JS_importSharedTexture2D(JSContext *cx, JS::CallArgs &args);
#endif
	void JS_texStorage3D(GLenum target, GLsizei levels, GLenum internalformat, GLsizei width, GLsizei height, GLsizei depth);
	NIDIUM_DECL_JSCALL(texImage3D);
	NIDIUM_DECL_JSCALL(texSubImage3D);
	void JS_copyTexSubImage3D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint zoffset, GLint x, GLint y, GLsizei width, GLsizei height);
	NIDIUM_DECL_JSCALL(compressedTexImage3D);
	NIDIUM_DECL_JSCALL(compressedTexSubImage3D);
	int32_t JS_getFragDataLocation(JSContext *cx, JSWebGLProgram &program, JS::HandleString name);
	NIDIUM_DECL_JSCALL(uniform1ui);
	NIDIUM_DECL_JSCALL(uniform2ui);
	NIDIUM_DECL_JSCALL(uniform3ui);
	NIDIUM_DECL_JSCALL(uniform4ui);
	NIDIUM_DECL_JSCALL(uniform1uiv);
	NIDIUM_DECL_JSCALL(uniform2uiv);
	NIDIUM_DECL_JSCALL(uniform3uiv);
	NIDIUM_DECL_JSCALL(uniform4uiv);
	NIDIUM_DECL_JSCALL(uniformMatrix2x3fv);
	NIDIUM_DECL_JSCALL(uniformMatrix3x2fv);
	NIDIUM_DECL_JSCALL(uniformMatrix2x4fv);
	NIDIUM_DECL_JSCALL(uniformMatrix4x2fv);
	NIDIUM_DECL_JSCALL(uniformMatrix3x4fv);
	NIDIUM_DECL_JSCALL(uniformMatrix4x3fv);
	void JS_vertexAttribI4i(GLuint index, GLint x, GLint y, GLint z, GLint w);
	void JS_vertexAttribI4ui(GLuint index, GLuint x, GLuint y, GLuint z, GLuint w);
	NIDIUM_DECL_JSCALL(vertexAttribI4iv);
	NIDIUM_DECL_JSCALL(vertexAttribI4uiv);
	void JS_vertexAttribIPointer(GLuint index, GLint size, GLenum type, GLsizei stride, int64_t offset);
	void JS_drawRangeElements(GLenum mode, GLuint start, GLuint end, GLsizei count, GLenum type, int64_t offset);
	NIDIUM_DECL_JSCALL(clearBufferfv);
	NIDIUM_DECL_JSCALL(clearBufferiv);
	NIDIUM_DECL_JSCALL(clearBufferuiv);
	void JS_clearBufferfi(GLenum buffer, GLint drawbuffer, double depth, GLint stencil);
	JSObject *JS_createSampler(JSContext *cx);
	void JS_deleteSampler(JSWebGLSampler *sampler);
	bool JS_isSampler(JSWebGLSampler *sampler);
	void JS_bindSampler(GLuint unit, JSWebGLSampler *sampler);
	void JS_samplerParameteri(JSWebGLSampler &sampler, GLenum pname, GLint param);
	void JS_samplerParameterf(JSWebGLSampler &sampler, GLenum pname, double param);
	JS::Value JS_getSamplerParameter(JSWebGLSampler &sampler, GLenum pname);
	JSObject *JS_fenceSync(JSContext *cx, GLenum condition, GLbitfield flags);
	bool JS_isSync(JSWebGLSync *sync);
	void JS_deleteSync(JSWebGLSync *sync);
	uint32_t JS_clientWaitSync(JSWebGLSync &sync, GLbitfield flags, double timeout);
	void JS_waitSync(JSWebGLSync &sync, GLbitfield flags, double timeout);
	JS::Value JS_getSyncParameter(JSWebGLSync &sync, GLenum pname);
	JSObject *JS_createTransformFeedback(JSContext *cx);
	void JS_deleteTransformFeedback(JSWebGLTransformFeedback *tf);
	bool JS_isTransformFeedback(JSWebGLTransformFeedback *tf);
	void JS_bindTransformFeedback(GLenum target, JSWebGLTransformFeedback *tf);
	void JS_beginTransformFeedback(GLenum primitiveMode);
	void JS_endTransformFeedback();
	void JS_pauseTransformFeedback();
	void JS_resumeTransformFeedback();
	NIDIUM_DECL_JSCALL(transformFeedbackVaryings);
	JSObject *JS_getTransformFeedbackVarying(JSContext *cx, JSWebGLProgram &program, GLuint index);
	void JS_bindBufferBase(GLenum target, GLuint index, JSWebGLBuffer *buffer);
	void JS_bindBufferRange(GLenum target, GLuint index, JSWebGLBuffer *buffer, int64_t offset, int64_t size);
	JS::Value JS_getIndexedParameter(JSContext *cx, GLenum target, GLuint index);
	NIDIUM_DECL_JSCALL(getUniformIndices);
	NIDIUM_DECL_JSCALL(getActiveUniforms);
	uint32_t JS_getUniformBlockIndex(JSContext *cx, JSWebGLProgram &program, JS::HandleString name);
	JS::Value JS_getActiveUniformBlockParameter(JSContext *cx, JSWebGLProgram &program, GLuint index, GLenum pname);
	JSString *JS_getActiveUniformBlockName(JSContext *cx, JSWebGLProgram &program, GLuint index);
	void JS_uniformBlockBinding(JSWebGLProgram &program, GLuint index, GLuint binding);

public:
	/*
	    The framebuffer to read from : the one bound, or the default one
	    resolved (it's multisampled). Rebind |previous| after.
	*/
	GLuint bindReadFramebuffer(GLint *previous);
	/* Binds again what bindReadFramebuffer() replaced */
	void restoreReadFramebuffer(GLint previous);

	/* Texture formats of WebGL that OpenGL doesn't have, see texImage2D() */
	void convertTexFormat(GLenum target, GLint *internalFormat, GLenum *format, GLenum *type);

	/*
	    getParameter() of what WebGL 1 doesn't have : null (and no error,
	    as WebGL) for an unknown name
	*/
	bool getParameter2(JSContext *cx, GLenum name, JS::MutableHandleValue value);

	/* Uploads |pixels|, or a TexImageSource (Image, Canvas) */
	bool texImage(JSContext *cx, JS::CallArgs &args, int dims, bool sub);

	/*
	    The object bound (getParameter(ARRAY_BUFFER_BINDING)...) : the one
	    whose id OpenGL gives for |binding|, among the ones bound to a target
	    (bindTo()). |key| is the target looked at first. Null if none.
	*/
	JS::Value boundObject(JSContext *cx, int type, GLenum binding, GLenum key);

	/* The key of a texture bound to |target| : the target and the unit */
	GLenum textureKey(GLenum target) const
	{
	    return target + (m_ActiveUnit << 16);
	}

	/* getAttachedShaders() : the program keeps the shaders attached to it */
	void trackAttachedShader(JSWebGLProgram &program, JSWebGLShader &shader, bool attached);

	/*
	    blitFramebuffer() into the canvas when it's multisampled : OpenGL only
	    copies between framebuffers with the same samples and rectangles
	    there, so the colors go through single sampled framebuffers (|i| 0 :
	    the source resolved, 1 : the destination scaled)
	*/
	uint32_t blitTarget(int i, int width, int height);

private:
	int m_Version;
	/* The unit of activeTexture(), from 0 */
	GLuint m_ActiveUnit = 0;
	struct
	{
	    uint32_t fbo = 0, renderbuffer = 0;
	    int width = 0, height = 0;
	} m_BlitTargets[2];
	bool m_PreserveDrawingBuffer = true;
	bool m_Antialias = true;
};
// }}}
// {{{ WebGLResource
class WebGLResource
{
public:
    enum ResourceType
    {
        kTexture,
        kProgram,
        kShader,
        kBuffer,
        kFramebuffer,
        kRenderbuffer,
        kVertexArray,
        kQuery,
        kSampler,
        kTransformFeedback,
        kResources_end
    };

    /* Slot of the context : the extensions it gave (getExtension()) */
    static const int kSlotExtensions = kResources_end;
    static const int kSlots          = kResources_end + 1;

    struct ShaderData
    {
        unsigned int type;
        const char *source;
    };

    WebGLResource(GLuint id,
                  ResourceType type,
                  JSWebGLRenderingContext *webglCtx)
        : m_GlIdentifier(id), m_JSCx(webglCtx->getJSContext()),
          m_WebGLCtx(webglCtx), m_Type(type) {};

    ~WebGLResource();

    virtual JSObject *getJSObject() = 0;

    /* Deletes the object of GL now (delete*() of WebGL) */
    void release();

    GLuint id() const
    {
        return m_GlIdentifier;
    }

    void bind();
    void bindTo(GLenum target);
    void unbind();
    void static Unbind(JS::HandleObject JSGLCtx, ResourceType type);
    void static UnbindFrom(JSContext *cx,
                           JS::HandleObject JSGLCtx,
                           ResourceType type,
                           GLenum target);

    GLuint m_GlIdentifier;
    JSContext *m_JSCx;
    JSWebGLRenderingContext *m_WebGLCtx;
    ResourceType m_Type;

    GLenum m_Target = NGL_NONE;
    bool m_IsBound  = false;
};
// }}}
#define NIDIUM_WEBGL_DECL_CLASS(NAME)                   \
    class JS##NAME : public ClassMapper<JS##NAME>   \
    {                                               \
    public:                                         \
        static void RegisterObject(JSContext *cx) { \
            JS##NAME::ExposeClass<0>(cx, #NAME);    \
        }                                           \
    };

#define NIDIUM_WEBGL_DECL_RESOURCE_CLASS(NAME, TYPE)                   \
    class JS##NAME : public ClassMapper<JS##NAME>, public WebGLResource   \
    {                                               \
    public:                                         \
        JS##NAME(GLuint id, JSWebGLRenderingContext *webglCtx) : \
            WebGLResource(id, TYPE, webglCtx) {} \
        static void RegisterObject(JSContext *cx) { \
            JS##NAME::ExposeClass<0>(cx, #NAME,     \
                NIDIUM_JSCLASS_HAS_SLOTS(1));       \
        }                                           \
        virtual JSObject *getJSObject() override { \
            return ClassMapper<JS##NAME>::getJSObject(); \
        } \
    };

NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLBuffer, WebGLResource::kBuffer)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLFramebuffer, WebGLResource::kFramebuffer)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLProgram, WebGLResource::kProgram)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLRenderbuffer, WebGLResource::kRenderbuffer)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLTexture, WebGLResource::kTexture)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLVertexArrayObject, WebGLResource::kVertexArray)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLQuery, WebGLResource::kQuery)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLSampler, WebGLResource::kSampler)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLTransformFeedback, WebGLResource::kTransformFeedback)
// {{{ JSWebGLSync
class JSWebGLSync : public ClassMapper<JSWebGLSync>
{
public:
    JSWebGLSync(void *sync, JSWebGLRenderingContext *webglCtx)
        : m_Sync(sync), m_WebGLCtx(webglCtx) {}
    virtual ~JSWebGLSync();

    static void RegisterObject(JSContext *cx) {
        JSWebGLSync::ExposeClass<0>(cx, "WebGLSync");
    }

    void release();

    /* A GLsync */
    void *m_Sync;
    JSWebGLRenderingContext *m_WebGLCtx;
};
// }}}
// {{{ JSWebGLShader
class JSWebGLShader : public ClassMapper<JSWebGLShader>,
                      public WebGLResource
{
public:
    JSWebGLShader(GLenum type, GLuint id, JSWebGLRenderingContext *webglCtx) :
        WebGLResource(id, WebGLResource::kShader, webglCtx),
        m_ShaderData({type, NULL }) {}

    virtual ~JSWebGLShader();

    static void RegisterObject(JSContext *cx)
    {
        JSWebGLShader::ExposeClass<0>(cx, "WebGLShader");
    }

    void setShaderSource(JS::HandleString str);
    void freeShaderSource();

    /* The source the application gave last (getShaderSource()) */
    std::string m_Source;
    /* The translator refused the source : its errors, given as the log */
    bool m_TranslateFailed = false;
    std::string m_TranslateLog;

    const char *getShaderSource()
    {
        return m_ShaderData.source;
    }

    Graphics::CanvasContext::shaderType getShaderType()
    {
        return static_cast<Graphics::CanvasContext::shaderType>(m_ShaderData.type);
    }

    virtual JSObject *getJSObject() override {
        return ClassMapper<JSWebGLShader>::getJSObject();
    }
private:
    ShaderData m_ShaderData;
};
// }}}

//NIDIUM_WEBGL_DECL_CLASS(WebGLObject)
// {{{ JSWebGLActiveInfo
class JSWebGLActiveInfo : public ClassMapper<JSWebGLActiveInfo>
{
public:
    /* Small and frequent : not a reason to collect (NidiumJS::maybeGC()) */
    static constexpr bool kCountedForGC = false;
    JSObject *createObject(JSContext *cx, GLint csize, GLenum ctype, const char *cname);
    static void RegisterObject(JSContext *cx) {
        JSWebGLActiveInfo::ExposeClass<0>(cx, "WebGLActiveInfo");
    }
};
// }}}
// {{{ JSWebGLUniformLocation
class JSWebGLUniformLocation : public ClassMapper<JSWebGLUniformLocation>
{
public:
    /* Small and frequent : not a reason to collect (NidiumJS::maybeGC()) */
    static constexpr bool kCountedForGC = false;
    JSWebGLUniformLocation(GLint location) :
        m_Location(location) {};

    GLint get() {
        return m_Location;
    }

    static void RegisterObject(JSContext *cx) {
        JSWebGLUniformLocation::ExposeClass<0>(cx, "WebGLUniformLocation");
    }
private:
    GLint m_Location;
};
// }}}
NIDIUM_WEBGL_DECL_CLASS(WebGLShaderPrecisionFormat)
// {{{ JSWebGLExtension
/*
    What getExtension() returns : its constants and its methods, which call
    the ones of the context (kept alive by the extension, slot 0).
*/
class JSWebGLExtension : public ClassMapper<JSWebGLExtension>
{
public:
    JSWebGLExtension(JSWebGLRenderingContext *ctx) : m_Ctx(ctx) {}

    static void RegisterObject(JSContext *cx);

    /* The extension |name| of |ctx|, or null if it doesn't have it */
    static JSObject *Create(JSContext *cx, JSWebGLRenderingContext *ctx, const char *name);

    /* The names getSupportedExtensions() gives */
    static const char *const *List(int version);

    enum Methods
    {
        kNoMethods,
        kInstancedArrays,
        kVertexArrayObject,
        kDrawBuffers,
        kTimerQuery,
        kLoseContext
    };
    static JSFunctionSpec *Methods(int which);

    void JS_drawArraysInstancedANGLE(GLenum mode, GLint first, GLsizei count, GLsizei instances);
    void JS_drawElementsInstancedANGLE(GLenum mode, GLsizei count, GLenum type, int64_t offset, GLsizei instances);
    void JS_vertexAttribDivisorANGLE(GLuint index, GLuint divisor);
    JSObject *JS_createVertexArrayOES(JSContext *cx);
    void JS_deleteVertexArrayOES(JSContext *cx, JSWebGLVertexArrayObject *vao);
    bool JS_isVertexArrayOES(JSWebGLVertexArrayObject *vao);
    void JS_bindVertexArrayOES(JSContext *cx, JSWebGLVertexArrayObject *vao);
    NIDIUM_DECL_JSCALL(drawBuffersWEBGL);
    void JS_queryCounterEXT(JSWebGLQuery &query, GLenum target);
    void JS_loseContext();
    void JS_restoreContext();

    JSWebGLRenderingContext *m_Ctx;
};
// }}}

#undef NIDIUM_GL_NEW_CLASS
// }}}

} // namespace Binding
} // namespace Nidium

#endif
