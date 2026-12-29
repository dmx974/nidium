/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#ifndef binding_jswebgllegacy_h__
#define binding_jswebgllegacy_h__

#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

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
class WebGLResource;

// {{{ WebGLVertexArrayState, WebGLPixelStore
/*
    What a vertex array has that OpenGL neither keeps alive nor checks for
    the binding : the buffer of each attribute and the one of its indices,
    and which attributes are enabled. A buffer that only a vertex array used
    was collected and its name deleted, which unbinds it from the vertex
    array that is bound : the attribute is then a pointer of the client,
    null, that the driver reads when something is drawn. The context has the
    state of the default vertex array, each WebGLVertexArrayObject its own.
*/
struct WebGLVertexArrayState
{
    /* The most attributes the masks can tell */
    static constexpr GLuint kMaxAttribs = 64;

    std::vector<JSHeap<v8::Object>> buffers;
    JSHeap<v8::Object> elements;
    /* Bit |i| : the attribute |i| is enabled, has a buffer */
    uint64_t enabled = 0, buffered = 0;

    void trace(JSTracer *trc) const
    {
        for (const auto &buffer : buffers) {
            buffer.trace(trc);
        }

        elements.trace(trc);
    }
};

/* What pixelStorei() set of where the pixels of an array are */
struct WebGLPixelStore
{
    GLint alignment = 4, rowLength = 0, skipPixels = 0, skipRows = 0;
    GLint imageHeight = 0, skipImages = 0;
};
// }}}

// {{{ JSWebGLRenderingContext
class JSWebGLRenderingContext : public ClassMapper<JSWebGLRenderingContext>,
                                public Graphics::Canvas3DContext
{
public:
    /* The context keeps its canvas alive, and what is bound */
    void jsTrace(JSTracer *trc) override
    {
        this->traceHandler(trc);

        for (auto &bound : m_Bound) {
            bound.second.trace(trc);
        }

        for (auto &indexed : m_IndexedBuffers) {
            indexed.second.trace(trc);
        }

        m_DefaultArray.trace(trc);
    }

    /*
        |version| : 1 for "webgl", 2 for "webgl2". |samples| of the default
        framebuffer : 0 without antialiasing.
    */
    JSWebGLRenderingContext(Graphics::CanvasHandler *handler,
                            v8::Isolate *cx,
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

    /*
        The objects of this context that still exist. They are finalized in any
        order, the context included : the one that goes first tells the others
        (WebGLResource::release(), JSWebGLSync::release()).
    */
    std::unordered_set<WebGLResource *> m_Resources;
    std::unordered_set<JSWebGLSync *> m_Syncs;

    /*
        The objects bound to a target (WebGLResource::bindTo()), by type of
        resource and key (the target, with the unit for a texture) : the
        context keeps what is bound alive, as WebGL says. An empty |obj|
        unbinds.
    */
    void setBound(int type, GLenum key, v8::Local<v8::Object> obj);
    v8::Local<v8::Object> getBound(int type, GLenum key) const;
    /*
        What is attached to the framebuffer bound to |target| (a texture or a
        renderbuffer) and the buffer bound at an |index| of |target| : kept
        by the framebuffer, the transform feedback or the context, as WebGL
        says. Collected, its name was deleted, and OpenGL took it out of
        where it was used. Null, or an object that was deleted, is nothing.
    */
    void setAttached(GLenum target, GLenum attachment, WebGLResource *resource);
    void setIndexedBuffer(GLenum target, GLuint index, JSWebGLBuffer *buffer);
    /* |obj| isn't bound anymore, to any target (a texture : of any unit) */
    void unbindObject(int type, v8::Local<v8::Object> obj);

    /*
        An error of the binding itself, for what OpenGL would do instead of
        refusing (read at an address that isn't one). getError() gives it
        before the ones of OpenGL, and NIDIUM_WEBGL_DEBUG=1 writes it on
        stderr with |why| when it's made.
    */
    void generateError(GLenum error, const char *why = nullptr);

    /* The state of the vertex array that is bound */
    WebGLVertexArrayState &arrayState();
    /* MAX_VERTEX_ATTRIBS (WebGLVertexArrayState::kMaxAttribs at most) */
    GLuint maxAttribs();

    /*
        The vertex array that is bound, null for the default one. It's kept
        by a slot of the context, and tells when it goes.
    */
    JSWebGLVertexArrayObject *m_VertexArray = nullptr;

    static void RegisterObject(v8::Isolate *cx);
    static void RegisterAllObjects(v8::Isolate *cx);
	static JSFunctionSpec *ListMethods();
	static JSPropertySpec *ListProperties();
	static NidiumConstDoubleSpec *ListConstDoubles();
    v8::Local<v8::Object> getJSInstance() override {
        return this->getJSObject();
    }

    /*
        The JS object of a new context : a WebGLRenderingContext, or a
        WebGL2RenderingContext for |version| 2 (the same native class, with
        another prototype). |attributes| : the second argument of
        getContext(), or null.
    */
    static v8::Local<v8::Object> CreateContext(v8::Isolate *cx,
                                   Graphics::CanvasHandler *handler,
                                   int width,
                                   int height,
                                   Interface::UIInterface *ui,
                                   int version,
                                   v8::Local<v8::Object> attributes);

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
    v8::Local<v8::Object> JS_createVertexArray(v8::Isolate *cx);
    void JS_deleteVertexArray(v8::Isolate *cx, JSWebGLVertexArrayObject *vao);
    bool JS_isVertexArray(JSWebGLVertexArrayObject *vao);
    void JS_bindVertexArray(v8::Isolate *cx, JSWebGLVertexArrayObject *vao);
    NIDIUM_DECL_JSCALL(drawBuffers);
    v8::Local<v8::Object> JS_createQuery(v8::Isolate *cx);
    void JS_deleteQuery(JSWebGLQuery *query);
    bool JS_isQuery(JSWebGLQuery *query);
    void JS_beginQuery(GLenum target, JSWebGLQuery &query);
    void JS_endQuery(GLenum target);
    v8::Local<v8::Value> JS_getQuery(v8::Isolate *cx, GLenum target, GLenum pname);
    v8::Local<v8::Value> JS_getQueryParameter(JSWebGLQuery &query, GLenum pname);
    void JS_queryCounter(JSWebGLQuery &query, GLenum target);

protected:
	bool JS_isContextLost();
	uint32_t JS_checkFramebufferStatus(GLenum target);
	NIDIUM_DECL_JSCALL(getExtension);
	void JS_activeTexture(GLuint texture);
	void JS_attachShader(JSWebGLProgram &program, JSWebGLShader &shader);
	void JS_bindAttribLocation(v8::Isolate *cx, JSWebGLProgram &program, GLuint vertex, v8::Local<v8::String> name);
	void JS_bindBuffer(v8::Isolate *cx, GLenum target, JSWebGLBuffer *buffer);
	void JS_bindRenderbuffer(v8::Isolate *cx, GLenum target, JSWebGLRenderbuffer *buffer);
	void JS_bindFramebuffer(v8::Isolate *cx, GLenum target, JSWebGLFramebuffer *buffer);
	void JS_bindTexture(v8::Isolate *cx, GLenum target, JSWebGLTexture *texture);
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
	v8::Local<v8::Object> JS_getUniformLocation(v8::Isolate *cx, JSWebGLProgram &program, v8::Local<v8::String> name);
	NIDIUM_DECL_JSCALL(getShaderPrecisionFormat);
	void JS_framebufferRenderbuffer(GLenum target, GLenum attachement, GLenum renderbuffertarget, JSWebGLRenderbuffer *renderbuffer);
	NIDIUM_DECL_JSCALL(framebufferTexture2D);
	void JS_frontFace(GLuint mode);
	void JS_generateMipmap(GLenum target);
	NIDIUM_DECL_JSCALL(getActiveAttrib);
	NIDIUM_DECL_JSCALL(getActiveUniform);
	int32_t JS_getAttribLocation(v8::Isolate *cx, JSWebGLProgram &program, v8::Local<v8::String> attr);
	NIDIUM_DECL_JSCALL(getParameter);
	v8::Local<v8::Value> JS_getProgramParameter(JSWebGLProgram &program, GLenum param);
	v8::Local<v8::String> JS_getProgramInfoLog(v8::Isolate *cx, JSWebGLProgram &program);
	v8::Local<v8::Value> JS_getShaderParameter(JSWebGLShader &shader, GLenum pname);
	v8::Local<v8::String> JS_getShaderInfoLog(v8::Isolate *cx, JSWebGLShader &shader);
	void JS_lineWidth(double width);
	void JS_linkProgram(JSWebGLProgram &program);
	NIDIUM_DECL_JSCALL(pixelStorei);
	void JS_renderbufferStorage(GLenum target, GLenum internalFormat, GLsizei width, GLsizei height);
	void JS_scissor(GLint x, GLint y, GLsizei width, GLsizei height);
	void JS_shaderSource(JSWebGLShader &shader, v8::Local<v8::String> source);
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
	void JS_useProgram(v8::Isolate *cx, JSWebGLProgram *program);
	uint32_t JS_getError();
	void JS_swapBuffer();

	// WebGL 1, completed
	NIDIUM_DECL_JSGETTER(drawingBufferWidth);
	NIDIUM_DECL_JSGETTER(drawingBufferHeight);
	NIDIUM_DECL_JSGETTER(canvas);
	v8::Local<v8::Object> JS_getContextAttributes(v8::Isolate *cx);
	v8::Local<v8::Object> JS_getSupportedExtensions(v8::Isolate *cx);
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
	v8::Local<v8::Value> JS_getTexParameter(GLenum target, GLenum pname);
	v8::Local<v8::Value> JS_getBufferParameter(GLenum target, GLenum pname);
	v8::Local<v8::Value> JS_getRenderbufferParameter(GLenum target, GLenum pname);
	v8::Local<v8::Value> JS_getFramebufferAttachmentParameter(GLenum target, GLenum attachment, GLenum pname);
	v8::Local<v8::Value> JS_getVertexAttrib(v8::Isolate *cx, GLuint index, GLenum pname);
	double JS_getVertexAttribOffset(GLuint index, GLenum pname);
	void JS_validateProgram(JSWebGLProgram &program);
	v8::Local<v8::String> JS_getShaderSource(v8::Isolate *cx, JSWebGLShader &shader);
	v8::Local<v8::Object> JS_getAttachedShaders(v8::Isolate *cx, JSWebGLProgram &program);
	bool JS_isBuffer(v8::Local<v8::Value> obj);
	bool JS_isFramebuffer(v8::Local<v8::Value> obj);
	bool JS_isProgram(v8::Local<v8::Value> obj);
	bool JS_isRenderbuffer(v8::Local<v8::Value> obj);
	bool JS_isShader(v8::Local<v8::Value> obj);
	bool JS_isTexture(v8::Local<v8::Value> obj);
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
	void JS_invalidateFramebuffer(GLenum target, v8::Local<v8::Value> attachments);
	void JS_invalidateSubFramebuffer(GLenum target, v8::Local<v8::Value> attachments, GLint x, GLint y, GLsizei width, GLsizei height);
	void JS_readBuffer(GLenum src);
	v8::Local<v8::Value> JS_getInternalformatParameter(v8::Isolate *cx, GLenum target, GLenum internalformat, GLenum pname);
	void JS_renderbufferStorageMultisample(GLenum target, GLsizei samples, GLenum internalformat, GLsizei width, GLsizei height);
	void JS_texStorage2D(GLenum target, GLsizei levels, GLenum internalformat, GLsizei width, GLsizei height);
#if defined(_WIN32) && !defined(NIDIUM_WEBGL_ANGLE)
	bool JS_importSharedTexture2D(v8::Isolate *cx, JSCallArgs &args);
#endif
	void JS_texStorage3D(GLenum target, GLsizei levels, GLenum internalformat, GLsizei width, GLsizei height, GLsizei depth);
	NIDIUM_DECL_JSCALL(texImage3D);
	NIDIUM_DECL_JSCALL(texSubImage3D);
	void JS_copyTexSubImage3D(GLenum target, GLint level, GLint xoffset, GLint yoffset, GLint zoffset, GLint x, GLint y, GLsizei width, GLsizei height);
	NIDIUM_DECL_JSCALL(compressedTexImage3D);
	NIDIUM_DECL_JSCALL(compressedTexSubImage3D);
	int32_t JS_getFragDataLocation(v8::Isolate *cx, JSWebGLProgram &program, v8::Local<v8::String> name);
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
	v8::Local<v8::Object> JS_createSampler(v8::Isolate *cx);
	void JS_deleteSampler(JSWebGLSampler *sampler);
	bool JS_isSampler(JSWebGLSampler *sampler);
	void JS_bindSampler(GLuint unit, JSWebGLSampler *sampler);
	void JS_samplerParameteri(JSWebGLSampler &sampler, GLenum pname, GLint param);
	void JS_samplerParameterf(JSWebGLSampler &sampler, GLenum pname, double param);
	v8::Local<v8::Value> JS_getSamplerParameter(JSWebGLSampler &sampler, GLenum pname);
	v8::Local<v8::Object> JS_fenceSync(v8::Isolate *cx, GLenum condition, GLbitfield flags);
	bool JS_isSync(JSWebGLSync *sync);
	void JS_deleteSync(JSWebGLSync *sync);
	uint32_t JS_clientWaitSync(JSWebGLSync &sync, GLbitfield flags, double timeout);
	void JS_waitSync(JSWebGLSync &sync, GLbitfield flags, double timeout);
	v8::Local<v8::Value> JS_getSyncParameter(JSWebGLSync &sync, GLenum pname);
	v8::Local<v8::Object> JS_createTransformFeedback(v8::Isolate *cx);
	void JS_deleteTransformFeedback(JSWebGLTransformFeedback *tf);
	bool JS_isTransformFeedback(JSWebGLTransformFeedback *tf);
	void JS_bindTransformFeedback(GLenum target, JSWebGLTransformFeedback *tf);
	void JS_beginTransformFeedback(GLenum primitiveMode);
	void JS_endTransformFeedback();
	void JS_pauseTransformFeedback();
	void JS_resumeTransformFeedback();
	NIDIUM_DECL_JSCALL(transformFeedbackVaryings);
	v8::Local<v8::Object> JS_getTransformFeedbackVarying(v8::Isolate *cx, JSWebGLProgram &program, GLuint index);
	void JS_bindBufferBase(GLenum target, GLuint index, JSWebGLBuffer *buffer);
	void JS_bindBufferRange(GLenum target, GLuint index, JSWebGLBuffer *buffer, int64_t offset, int64_t size);
	v8::Local<v8::Value> JS_getIndexedParameter(v8::Isolate *cx, GLenum target, GLuint index);
	NIDIUM_DECL_JSCALL(getUniformIndices);
	NIDIUM_DECL_JSCALL(getActiveUniforms);
	uint32_t JS_getUniformBlockIndex(v8::Isolate *cx, JSWebGLProgram &program, v8::Local<v8::String> name);
	v8::Local<v8::Value> JS_getActiveUniformBlockParameter(v8::Isolate *cx, JSWebGLProgram &program, GLuint index, GLenum pname);
	v8::Local<v8::String> JS_getActiveUniformBlockName(v8::Isolate *cx, JSWebGLProgram &program, GLuint index);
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
	bool getParameter2(v8::Isolate *cx, GLenum name, v8::Local<v8::Value> *value);

	/* Uploads |pixels|, or a TexImageSource (Image, Canvas) */
	bool texImage(v8::Isolate *cx, JSCallArgs &args, int dims, bool sub);

	/*
	    The object bound (getParameter(ARRAY_BUFFER_BINDING)...) : the one
	    whose id OpenGL gives for |binding|, among the ones bound to a target
	    (bindTo()). |key| is the target looked at first. Null if none.
	*/
	v8::Local<v8::Value> boundObject(v8::Isolate *cx, int type, GLenum binding, GLenum key);

	/* The key of a texture bound to |target| : the target and the unit */
	GLenum textureKey(GLenum target) const
	{
	    return target + (m_ActiveUnit << 16);
	}

	/*
	    False, with an INVALID_OPERATION, when a draw would read what isn't
	    there : an attribute that is enabled and has no buffer, indices
	    without a buffer for them
	*/
	bool canDraw(bool indexed);
	/*
	    A transform feedback that records (WebGL 2), by the name of its object
	    (0 : the one of the context) : what its buffers can still take, in
	    vertices. OpenGL records what fits and drops the rest, where WebGL
	    says the draw is an error, and its driver doesn't take a number of
	    vertices that overflows.
	*/
	struct Feedback {
		bool paused   = false;
		GLenum mode   = 0;
		uint64_t room = 0;
	};
	/* The one that records now, if any */
	Feedback *recordingFeedback();
	/* Whether it has room for a draw, which is then counted */
	bool feedbackTakes(GLenum mode, int64_t count, int64_t instances);
	/* The vertices the buffers bound for the feedback of the current program take */
	uint64_t feedbackRoom();
	std::unordered_map<GLuint, Feedback> m_Feedbacks;

	/* |buffer| is deleted : not bound anymore, where OpenGL unbinds it */
	void forgetBuffer(JSWebGLBuffer *buffer);

	/*
	    vertexAttribPointer() and vertexAttribIPointer() : checks what WebGL
	    refuses (false, with its error) and records the buffer of the
	    attribute
	*/
	bool attribPointer(v8::Isolate *cx, GLuint index, GLint size, GLenum type, GLsizei stride, int64_t offset, bool integer);

	/*
	    The bytes OpenGL reads or writes for |width| x |height| x |depth|
	    pixels, with what pixelStorei() set, the ones it skips first
	    included. False for a format or a type WebGL doesn't have.
	*/
	static bool PixelDataSize(GLenum format, GLenum type, GLsizei width, GLsizei height, GLsizei depth, const WebGLPixelStore &store, uint64_t *size);

	/*
	    The rows of an array of pixels as WebGL gives them to OpenGL when
	    UNPACK_FLIP_Y_WEBGL or UNPACK_PREMULTIPLY_ALPHA_WEBGL is set, in
	    |out|. False when the array is to be given as it is.
	*/
	static bool UnpackRows(const uint8_t *data, GLenum format, GLenum type, GLsizei width, GLsizei height, const WebGLPixelStore &store, bool flip, bool premultiply, std::vector<uint8_t> *out);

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
	static uint64_t BoundKey(int type, GLenum key)
	{
	    return (static_cast<uint64_t>(type) << 32) | key;
	}

	std::unordered_map<uint64_t, JSHeap<v8::Object>> m_Bound;
	/* By target and index : but the ones of a transform feedback, which has its own */
	std::unordered_map<uint64_t, JSHeap<v8::Object>> m_IndexedBuffers;

	/* The state of the vertex array bound when the application binds none */
	WebGLVertexArrayState m_DefaultArray;
	GLuint m_MaxAttribs = 0;
	GLenum m_Error      = 0;
	WebGLPixelStore m_Unpack, m_Pack;
	/* UNPACK_COLORSPACE_CONVERSION_WEBGL : BROWSER_DEFAULT_WEBGL */
	GLenum m_ColorspaceConversion = 0x9244;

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
          m_WebGLCtx(webglCtx), m_Type(type)
    {
        webglCtx->m_Resources.insert(this);
    }

    ~WebGLResource();

    virtual v8::Local<v8::Object> getJSObject() = 0;

    /*
        Deletes the object of OpenGL now (delete*() of WebGL, or the end of
        the object or of its context) and forgets the context : the first
        call does it, the others nothing
    */
    void release();

    GLuint id() const
    {
        return m_GlIdentifier;
    }

    void bind();
    void bindTo(GLenum target);
    void unbind();
    void static Unbind(v8::Local<v8::Object> JSGLCtx, ResourceType type);

    GLuint m_GlIdentifier;
    v8::Isolate *m_JSCx;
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
        static void RegisterObject(v8::Isolate *cx) { \
            JS##NAME::ExposeClass<0>(cx, #NAME);    \
        }                                           \
    };

#define NIDIUM_WEBGL_DECL_RESOURCE_CLASS(NAME, TYPE)                   \
    class JS##NAME : public ClassMapper<JS##NAME>, public WebGLResource   \
    {                                               \
    public:                                         \
        JS##NAME(GLuint id, JSWebGLRenderingContext *webglCtx) : \
            WebGLResource(id, TYPE, webglCtx) {} \
        static void RegisterObject(v8::Isolate *cx) { \
            JS##NAME::ExposeClass<0>(cx, #NAME,     \
                NIDIUM_JSCLASS_HAS_SLOTS(1));       \
        }                                           \
        virtual v8::Local<v8::Object> getJSObject() override { \
            return ClassMapper<JS##NAME>::getJSObject(); \
        } \
    };

/* The objects something keeps, by where they are used */
using KeptObjects = std::unordered_map<uint64_t, JSHeap<v8::Object>>;

/* |resource| under |key|, or nothing there (null, or deleted : its name is 0) */
inline void KeepObject(v8::Isolate *cx, KeptObjects &kept, uint64_t key, WebGLResource *resource)
{
    if (resource && resource->id()) {
        kept[key].set(cx, resource->getJSObject());
    } else {
        kept.erase(key);
    }
}

/* An object that keeps others : by attachment for a framebuffer, by index for a transform feedback */
#define NIDIUM_WEBGL_DECL_KEEPER_CLASS(NAME, TYPE)                     \
    class JS##NAME : public ClassMapper<JS##NAME>, public WebGLResource   \
    {                                               \
    public:                                         \
        JS##NAME(GLuint id, JSWebGLRenderingContext *webglCtx) : \
            WebGLResource(id, TYPE, webglCtx) {} \
        static void RegisterObject(v8::Isolate *cx) { \
            JS##NAME::ExposeClass<0>(cx, #NAME,     \
                NIDIUM_JSCLASS_HAS_SLOTS(1));       \
        }                                           \
        virtual v8::Local<v8::Object> getJSObject() override { \
            return ClassMapper<JS##NAME>::getJSObject(); \
        } \
        void jsTrace(JSTracer *trc) override { \
            for (auto &kept : m_Kept) { \
                kept.second.trace(trc); \
            } \
        } \
        KeptObjects m_Kept; \
    };

NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLBuffer, WebGLResource::kBuffer)
NIDIUM_WEBGL_DECL_KEEPER_CLASS(WebGLFramebuffer, WebGLResource::kFramebuffer)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLProgram, WebGLResource::kProgram)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLRenderbuffer, WebGLResource::kRenderbuffer)
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLTexture, WebGLResource::kTexture)
// {{{ JSWebGLVertexArrayObject
class JSWebGLVertexArrayObject
    : public ClassMapper<JSWebGLVertexArrayObject>
    , public WebGLResource
{
public:
    JSWebGLVertexArrayObject(GLuint id, JSWebGLRenderingContext *webglCtx)
        : WebGLResource(id, WebGLResource::kVertexArray, webglCtx)
    {
    }
    ~JSWebGLVertexArrayObject();

    static void RegisterObject(v8::Isolate *cx)
    {
        JSWebGLVertexArrayObject::ExposeClass<0>(cx, "WebGLVertexArrayObject",
                                                 NIDIUM_JSCLASS_HAS_SLOTS(1));
    }

    virtual v8::Local<v8::Object> getJSObject() override
    {
        return ClassMapper<JSWebGLVertexArrayObject>::getJSObject();
    }

    /* A vertex array keeps the buffers of its attributes and of its indices */
    void jsTrace(JSTracer *trc) override
    {
        m_State.trace(trc);
    }

    WebGLVertexArrayState m_State;
    /* Not a vertex array before it's bound once (isVertexArray()), as OpenGL ES says */
    bool m_Used = false;
};
// }}}
// {{{ JSWebGLQuery
class JSWebGLQuery
    : public ClassMapper<JSWebGLQuery>
    , public WebGLResource
{
public:
    JSWebGLQuery(GLuint id, JSWebGLRenderingContext *webglCtx)
        : WebGLResource(id, WebGLResource::kQuery, webglCtx)
    {
    }

    static void RegisterObject(v8::Isolate *cx)
    {
        JSWebGLQuery::ExposeClass<0>(cx, "WebGLQuery",
                                     NIDIUM_JSCLASS_HAS_SLOTS(1));
    }

    virtual v8::Local<v8::Object> getJSObject() override
    {
        return ClassMapper<JSWebGLQuery>::getJSObject();
    }

    /*
        m_Target is what it was first used for (TIMESTAMP_EXT for a counter),
        and stays so : NONE until then, when it isn't a query yet (isQuery()).
    */

    /* Begun and not ended */
    bool m_Active = false;
    /* The turn of the loop it ended in : its result comes in another one */
    uint64_t m_EndTurn = 0;
    /* The last turn its result was asked in : what a turn is answered doesn't change */
    uint64_t m_AskedTurn = 0;
    bool m_Available     = false;
};
// }}}
NIDIUM_WEBGL_DECL_RESOURCE_CLASS(WebGLSampler, WebGLResource::kSampler)
NIDIUM_WEBGL_DECL_KEEPER_CLASS(WebGLTransformFeedback, WebGLResource::kTransformFeedback)
// {{{ JSWebGLSync
class JSWebGLSync : public ClassMapper<JSWebGLSync>
{
public:
    JSWebGLSync(void *sync, JSWebGLRenderingContext *webglCtx)
        : m_Sync(sync), m_WebGLCtx(webglCtx)
    {
        webglCtx->m_Syncs.insert(this);
    }
    virtual ~JSWebGLSync();

    static void RegisterObject(v8::Isolate *cx) {
        JSWebGLSync::ExposeClass<0>(cx, "WebGLSync");
    }

    /* Deletes the sync object and forgets the context, see WebGLResource */
    void release();

    /* A GLsync */
    void *m_Sync;
    JSWebGLRenderingContext *m_WebGLCtx;

    /* The turn of the loop it was made in : it isn't signaled before another one */
    uint64_t m_Turn = 0;
    /* It was told signaled once : it stays so */
    bool m_Signaled = false;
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

    static void RegisterObject(v8::Isolate *cx)
    {
        JSWebGLShader::ExposeClass<0>(cx, "WebGLShader");
    }

    void setShaderSource(v8::Local<v8::String> str);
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

    virtual v8::Local<v8::Object> getJSObject() override {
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
    v8::Local<v8::Object> createObject(v8::Isolate *cx, GLint csize, GLenum ctype, const char *cname);
    static void RegisterObject(v8::Isolate *cx) {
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

    static void RegisterObject(v8::Isolate *cx) {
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

    static void RegisterObject(v8::Isolate *cx);

    /* The extension |name| of |ctx|, or null if it doesn't have it */
    static v8::Local<v8::Object> Create(v8::Isolate *cx, JSWebGLRenderingContext *ctx, const char *name);

    /* The names getSupportedExtensions() gives */
    static const char *const *List(int version);

    enum Methods
    {
        kNoMethods,
        kInstancedArrays,
        kVertexArrayObject,
        kDrawBuffers,
        kTimerQuery
    };
    static JSFunctionSpec *Methods(int which);

    void JS_drawArraysInstancedANGLE(GLenum mode, GLint first, GLsizei count, GLsizei instances);
    void JS_drawElementsInstancedANGLE(GLenum mode, GLsizei count, GLenum type, int64_t offset, GLsizei instances);
    void JS_vertexAttribDivisorANGLE(GLuint index, GLuint divisor);
    v8::Local<v8::Object> JS_createVertexArrayOES(v8::Isolate *cx);
    void JS_deleteVertexArrayOES(v8::Isolate *cx, JSWebGLVertexArrayObject *vao);
    bool JS_isVertexArrayOES(JSWebGLVertexArrayObject *vao);
    void JS_bindVertexArrayOES(v8::Isolate *cx, JSWebGLVertexArrayObject *vao);
    NIDIUM_DECL_JSCALL(drawBuffersWEBGL);
    void JS_queryCounterEXT(JSWebGLQuery &query, GLenum target);

    JSWebGLRenderingContext *m_Ctx;
};
// }}}

#undef NIDIUM_GL_NEW_CLASS
// }}}

} // namespace Binding
} // namespace Nidium

#endif
