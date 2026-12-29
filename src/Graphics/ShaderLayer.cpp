/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/
#include "Graphics/ShaderLayer.h"

#include <math.h>
#include <stddef.h>
#include <stdlib.h>

#include <vector>

#include "include/core/SkSurface.h"

#include "Core/Utils.h"
#include "Graphics/ANGLEContext.h"
#include "Graphics/CanvasContext.h"
#include "Graphics/NativeDevice.h"
#include "Graphics/SkiaContext.h"
#include "Graphics/SkiaGPU.h"

#include <angle_entry_points.h>

#include <ctype.h>
#include <string.h>

#include <algorithm>
#include <string>
#include <unordered_set>
#include <utility>

#include "include/core/SkCanvas.h"
#include "include/core/SkPaint.h"
#include "include/core/SkSurface.h"

/* As the GLState */
#define SHADER_LAYER_GRID_RESOLUTION 4
/* The room for the vertices out of the canvas grows by steps, in pixels */
#define SHADER_LAYER_OUTSET_STEP 64
/* What a texture can have : 16384, 8192 in the simulator of iOS */
#define SHADER_LAYER_MAX_SIZE ANGLEContext::MaxSize()

namespace Nidium {
namespace Graphics {

static const char *g_VertexShader
    = "attribute vec4 Position;\n"
      "attribute vec2 TexCoordIn;\n"
      "attribute vec2 Modifier;\n"
      "varying vec2 n_TexCoord;\n"
      "uniform vec2 u_modifierScale;\n"
      "uniform vec2 u_layerScale;\n"
      "uniform vec2 u_layerOffset;\n"
      "void main(void) {\n"
      "    vec2 inCanvas = Position.xy + Modifier * u_modifierScale;\n"
      "    gl_Position = vec4(inCanvas * u_layerScale + u_layerOffset, Position.zw);\n"
      "    n_TexCoord = TexCoordIn;\n"
      "}";

static const char *g_PassThroughFragment
    = "precision mediump float;\n"
      "uniform sampler2D n_texture;\n"
      "varying vec2 n_TexCoord;\n"
      "void main(void) {\n"
      "    gl_FragColor = texture2D(n_texture, n_TexCoord.xy);\n"
      "}";

/*
    What comes before the shader of the application, as with OpenGL : its
    main() is only called for the pixels inside the padding of the canvas,
    with a gl_FragCoord relative to it.
    GLES has no border for the textures : reading out of the canvas gives
    transparent pixels through _nm_texture2D().
*/
static const char *g_FragmentPrologue
    = "precision mediump float;\n"
      "uniform sampler2D n_texture;\n"
      "uniform vec2 n_Position;\n"
      "uniform vec2 n_Resolution;\n"
      "uniform float n_Padding;\n"
      /*
          What the window shows under the canvas and around it. n_BackdropRect :
          where, in pixels of the window from its bottom left ; n_BackdropCoord :
          the current fragment in it. _nm_BackdropMap : from a pixel of the
          framebuffer to one of the window. Its edge is repeated out of it, as
          with OpenGL : setShader() gives its reads to _nm_backdrop2D().
      */
      "uniform sampler2D n_backdrop;\n"
      "uniform vec4 n_BackdropRect;\n"
      "uniform vec4 _nm_BackdropMap;\n"
      "vec2 n_BackdropCoord;\n"
      "vec4 _nm_backdrop2D(sampler2D s, vec2 uv) {\n"
      "    return texture2D(s, uv);\n"
      "}\n"
      "vec4 _nm_backdrop2D(sampler2D s, vec2 uv, float bias) {\n"
      "    return texture2D(s, uv, bias);\n"
      "}\n"
      "varying vec2 n_TexCoord;\n"
      "vec4 _nm_gl_FragCoord;\n"
      "bool _nm_outside(vec2 uv) {\n"
      "    return uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.;\n"
      "}\n"
      "vec4 _nm_texture2D(sampler2D s, vec2 uv) {\n"
      "    return _nm_outside(uv) ? vec4(0.) : texture2D(s, uv);\n"
      "}\n"
      "vec4 _nm_texture2D(sampler2D s, vec2 uv, float bias) {\n"
      "    return _nm_outside(uv) ? vec4(0.) : texture2D(s, uv, bias);\n"
      "}\n"
      "void user_redefined_main(void);\n"
      "void main(void) {\n"
      "_nm_gl_FragCoord = vec4(gl_FragCoord.x-n_Position.x-n_Padding, "
      "gl_FragCoord.y-n_Position.y-n_Padding, gl_FragCoord.wz);\n"
      "if (_nm_gl_FragCoord.x+n_Padding < n_Padding ||\n"
      "    _nm_gl_FragCoord.x > n_Resolution.x ||\n"
      "    _nm_gl_FragCoord.y+n_Padding < n_Padding ||\n"
      "    _nm_gl_FragCoord.y > n_Resolution.y) {\n"
      "     gl_FragColor = texture2D(n_texture, n_TexCoord.xy);\n"
      "} else {\n"
      "    n_BackdropCoord = (gl_FragCoord.xy * _nm_BackdropMap.xy + _nm_BackdropMap.zw"
      " - n_BackdropRect.xy) / n_BackdropRect.zw;\n"
      "    user_redefined_main();\n"
      "}\n"
      "}\n"
      "#define main user_redefined_main\n"
      "#define gl_FragCoord _nm_gl_FragCoord\n"
      "#define texture2D _nm_texture2D\n";

static uint32_t Compile(uint32_t type, const char *sources[], int count)
{
    GLuint shader = GL_CreateShader(type);

    GL_ShaderSource(shader, count, sources, nullptr);
    GL_CompileShader(shader);

    GLint compiled = GL_FALSE;
    GL_GetShaderiv(shader, GL_COMPILE_STATUS, &compiled);

    if (!compiled) {
        char message[4096] = "";

        GL_GetShaderInfoLog(shader, sizeof(message), nullptr, message);
        ndm_logf(NDM_LOG_ERROR, "ShaderLayer", "Shader error : %s", message);
        GL_DeleteShader(shader);

        return 0;
    }

    return shader;
}

/* The ones there are */
static std::unordered_set<ShaderLayer *> g_Layers;

ShaderLayer::ShaderLayer()
{
    g_Layers.insert(this);
}

std::shared_ptr<ShaderLayer> ShaderLayer::Create()
{
    std::shared_ptr<ShaderLayer> layer = std::make_shared<ShaderLayer>();

    return layer->start() ? layer : nullptr;
}

void ShaderLayer::DropDevice()
{
    for (ShaderLayer *layer : g_Layers) {
        layer->drop();
    }
}

void ShaderLayer::drop()
{
    delete m_ANGLE;

    /* Its image is another one, whatever its content is */
    m_ANGLE = nullptr;
    m_Dirty = true;
    m_DrawCount++;

    m_Program             = 0;
    m_Buffers[0]          = 0;
    m_Buffers[1]          = 0;
    m_ContentTexture      = nullptr;
    m_BackdropTexture     = 0;
    m_BackdropFramebuffer = 0;
    m_BackdropSize[0]     = 0;
    m_BackdropSize[1]     = 0;
    m_BackdropUnder       = 0;
    m_BackdropGiven       = false;
    m_BackdropSurface     = nullptr;
#ifdef NIDIUM_GRAPHITE
    m_Source         = nullptr;
    m_SourceTexture  = nullptr;
    m_BackdropShared = nullptr;
#endif
}

void ShaderLayer::keepUniform(int location, int components, bool integer, const void *values, int count)
{
    const int32_t *from = static_cast<const int32_t *>(values);
    Uniform *uniform    = nullptr;

    for (Uniform &known : m_Values) {
        if (known.location == location) {
            uniform = &known;
            break;
        }
    }

    if (!uniform) {
        m_Values.push_back({ location, components, integer, {} });
        uniform = &m_Values.back();
    }

    uniform->components = components;
    uniform->integer    = integer;

    /* An array that is given in part keeps the rest */
    const size_t size = static_cast<size_t>(count) * components;

    if (uniform->values.size() < size) {
        uniform->values.resize(size);
    }

    std::copy(from, from + size, uniform->values.begin());
}

bool ShaderLayer::start()
{
    /* Resized by render() */
    m_ANGLE = ANGLEContext::Create(1, 1, true);

    if (!m_ANGLE || !m_ANGLE->makeCurrent()) {
        delete m_ANGLE;
        m_ANGLE = nullptr;

        return false;
    }

    if (!m_Grid) {
        m_Grid = CanvasContext::BuildVerticesStripe(SHADER_LAYER_GRID_RESOLUTION);
    }

    Vertices *grid = m_Grid;

    m_IndexCount = grid->nindices;

    /* GLES 2 : 16 bits indices */
    std::vector<uint16_t> indices(grid->indices, grid->indices + grid->nindices);

    GL_GenBuffers(2, m_Buffers);

    GL_BindBuffer(GL_ARRAY_BUFFER, m_Buffers[0]);
    GL_BufferData(GL_ARRAY_BUFFER, sizeof(Vertex) * grid->nvertices, grid->vertices,
                  GL_DYNAMIC_DRAW);

    GL_BindBuffer(GL_ELEMENT_ARRAY_BUFFER, m_Buffers[1]);
    GL_BufferData(GL_ELEMENT_ARRAY_BUFFER, sizeof(uint16_t) * indices.size(),
                  indices.data(), GL_STATIC_DRAW);

    /* The context draws nothing else : its state is set once */
    GL_EnableVertexAttribArray(CanvasContext::SH_ATTR_POSITION);
    GL_EnableVertexAttribArray(CanvasContext::SH_ATTR_TEXCOORD);
    GL_EnableVertexAttribArray(CanvasContext::SH_ATTR_MODIFIER);

    GL_VertexAttribPointer(CanvasContext::SH_ATTR_POSITION, 3, GL_FLOAT, GL_FALSE,
                           sizeof(Vertex), nullptr);
    GL_VertexAttribPointer(CanvasContext::SH_ATTR_TEXCOORD, 2, GL_FLOAT, GL_FALSE,
                           sizeof(Vertex),
                           reinterpret_cast<const void *>(offsetof(Vertex, TexCoord)));
    GL_VertexAttribPointer(CanvasContext::SH_ATTR_MODIFIER, 2, GL_FLOAT, GL_FALSE,
                           sizeof(Vertex),
                           reinterpret_cast<const void *>(offsetof(Vertex, Modifier)));

    GL_Disable(GL_BLEND);
    GL_Disable(GL_DEPTH_TEST);
    GL_Disable(GL_CULL_FACE);
    GL_ClearColor(0, 0, 0, 0);

    if (m_Fragment.empty()) {
        return this->link(&g_PassThroughFragment, 1);
    }

    /* A device that was lost : the same shader has its uniforms at the same locations */
    const char *sources[] = { g_FragmentPrologue, m_Fragment.c_str() };

    if (!this->link(sources, 2)) {
        return false;
    }

    for (const Uniform &uniform : m_Values) {
        const GLsizei count   = static_cast<GLsizei>(uniform.values.size() / uniform.components);
        const GLint *integers = uniform.values.data();
        const GLfloat *floats = reinterpret_cast<const GLfloat *>(integers);

        switch (uniform.integer ? -uniform.components : uniform.components) {
            case 1: GL_Uniform1fv(uniform.location, count, floats); break;
            case 2: GL_Uniform2fv(uniform.location, count, floats); break;
            case 3: GL_Uniform3fv(uniform.location, count, floats); break;
            case 4: GL_Uniform4fv(uniform.location, count, floats); break;
            case -1: GL_Uniform1iv(uniform.location, count, integers); break;
            case -2: GL_Uniform2iv(uniform.location, count, integers); break;
            case -3: GL_Uniform3iv(uniform.location, count, integers); break;
            case -4: GL_Uniform4iv(uniform.location, count, integers); break;
        }
    }

    return true;
}

ShaderLayer::~ShaderLayer()
{
    g_Layers.erase(this);

    /* Its objects go with the context */
    delete m_ANGLE;

    if (m_Grid) {
        free(m_Grid->vertices);
        free(m_Grid->indices);
        free(m_Grid);
    }
}

bool ShaderLayer::makeCurrent()
{
    /* A uniform, the program or a vertex is about to change */
    m_Dirty = true;

    return this->ready() && m_ANGLE->makeCurrent();
}

bool ShaderLayer::link(const char *fragment[], int count)
{
    uint32_t vertexShader   = Compile(GL_VERTEX_SHADER, &g_VertexShader, 1);
    uint32_t fragmentShader = Compile(GL_FRAGMENT_SHADER, fragment, count);

    if (!vertexShader || !fragmentShader) {
        GL_DeleteShader(vertexShader);
        GL_DeleteShader(fragmentShader);

        return false;
    }

    GLuint program = GL_CreateProgram();

    GL_AttachShader(program, vertexShader);
    GL_AttachShader(program, fragmentShader);

    GL_BindAttribLocation(program, CanvasContext::SH_ATTR_POSITION, "Position");
    GL_BindAttribLocation(program, CanvasContext::SH_ATTR_TEXCOORD, "TexCoordIn");
    GL_BindAttribLocation(program, CanvasContext::SH_ATTR_MODIFIER, "Modifier");

    GL_LinkProgram(program);

    /* Kept by the program */
    GL_DeleteShader(vertexShader);
    GL_DeleteShader(fragmentShader);

    GLint linked = GL_FALSE;
    GL_GetProgramiv(program, GL_LINK_STATUS, &linked);

    if (!linked) {
        char message[1024] = "";

        GL_GetProgramInfoLog(program, sizeof(message), nullptr, message);
        ndm_logf(NDM_LOG_ERROR, "ShaderLayer", "Program error : %s", message);
        GL_DeleteProgram(program);

        return false;
    }

    if (m_Program) {
        GL_DeleteProgram(m_Program);
    }

    m_Program = program;

    /* The only one of the context : the uniforms can be set at any time */
    GL_UseProgram(program);

    m_Uniforms.resolution    = GL_GetUniformLocation(program, "n_Resolution");
    m_Uniforms.position      = GL_GetUniformLocation(program, "n_Position");
    m_Uniforms.padding       = GL_GetUniformLocation(program, "n_Padding");
    m_Uniforms.modifierScale = GL_GetUniformLocation(program, "u_modifierScale");
    m_Uniforms.layerScale    = GL_GetUniformLocation(program, "u_layerScale");
    m_Uniforms.layerOffset   = GL_GetUniformLocation(program, "u_layerOffset");
    m_Uniforms.backdrop      = GL_GetUniformLocation(program, "n_backdrop");
    m_Uniforms.backdropRect  = GL_GetUniformLocation(program, "n_BackdropRect");
    m_Uniforms.backdropMap   = GL_GetUniformLocation(program, "_nm_BackdropMap");

    if (m_Uniforms.backdrop != -1) {
        /* The canvas is on the unit 0 */
        GL_Uniform1i(m_Uniforms.backdrop, 1);
    }

    /* Nothing was given to this program yet */
    m_BackdropGiven = false;

    return true;
}

bool ShaderLayer::setShader(const char *source)
{
    if (!this->makeCurrent()) {
        return false;
    }

    /*
        texture2D() is the one of the prologue for the shader, which gives
        nothing out of a texture : the backdrop is read as it is
    */
    std::string text(source);
    const char *sampler = "n_backdrop";
    auto named = [](char c) {
        return isalnum(static_cast<unsigned char>(c)) || c == '_';
    };

    for (size_t at = text.find("texture2D"); at != std::string::npos;
         at = text.find("texture2D", at + 1)) {
        size_t next = at + strlen("texture2D");

        if (at > 0 && named(text[at - 1])) {
            continue;
        }

        while (next < text.size() && isspace(static_cast<unsigned char>(text[next]))) {
            next++;
        }

        if (next >= text.size() || text[next] != '(') {
            continue;
        }

        for (next++; next < text.size() && isspace(static_cast<unsigned char>(text[next]));) {
            next++;
        }

        if (text.compare(next, strlen(sampler), sampler) != 0
            || (next + strlen(sampler) < text.size() && named(text[next + strlen(sampler)]))) {
            continue;
        }

        text.replace(at, strlen("texture2D"), "_nm_backdrop2D");
    }

    const char *sources[] = { g_FragmentPrologue, text.c_str() };

    if (!this->link(sources, 2)) {
        return false;
    }

    m_Fragment = std::move(text);
    /* The uniforms of the one before */
    m_Values.clear();

    return true;
}

void ShaderLayer::setVertexDeformation(uint32_t vertex, float x, float y)
{
    if (!m_Grid || vertex >= m_Grid->nvertices || !this->makeCurrent()) {
        return;
    }

    float modifier[2] = { x, y };

    /* Kept to know where the vertices are, see updateOutsets() */
    m_Grid->vertices[vertex].Modifier[0] = x;
    m_Grid->vertices[vertex].Modifier[1] = y;

    GL_BindBuffer(GL_ARRAY_BUFFER, m_Buffers[0]);
    GL_BufferSubData(GL_ARRAY_BUFFER,
                     sizeof(Vertex) * vertex + offsetof(Vertex, Modifier),
                     sizeof(modifier), modifier);
}

void ShaderLayer::updateOutsets(int width, int height, float windowWidth,
                                float windowHeight)
{
    /*
        Where the vertices are, the canvas being -1..1 : a deformation is
        relative to the window (1 is half of it), as with OpenGL
    */
    float scaleX = windowWidth / width, scaleY = windowHeight / height;
    float minX = -1, maxX = 1, minY = -1, maxY = 1;

    for (uint32_t i = 0; i < m_Grid->nvertices; i++) {
        const Vertex &vertex = m_Grid->vertices[i];
        float x = vertex.Position[0] + vertex.Modifier[0] * scaleX;
        float y = vertex.Position[1] + vertex.Modifier[1] * scaleY;

        minX = nidium_min(minX, x);
        maxX = nidium_max(maxX, x);
        minY = nidium_min(minY, y);
        maxY = nidium_max(maxY, y);
    }

    /* In pixels. The y axis goes up */
    float needed[4] = { (-1 - minX) / 2 * width, (maxY - 1) / 2 * height,
                        (maxX - 1) / 2 * width, (-1 - minY) / 2 * height };

    if (needed[0] <= 0 && needed[1] <= 0 && needed[2] <= 0 && needed[3] <= 0) {
        /* Nothing out of the canvas (anymore) */
        m_Outsets[0] = m_Outsets[1] = m_Outsets[2] = m_Outsets[3] = 0;

        return;
    }

    for (int i = 0; i < 4; i++) {
        /* What is further than the size of the window isn't in it */
        bool horizontal = i == 0 || i == 2;
        float most = nidium_min(horizontal ? windowWidth : windowHeight,
                                (SHADER_LAYER_MAX_SIZE - (horizontal ? width : height)) / 2);
        int outset = static_cast<int>(ceilf(nidium_clamp(needed[i], 0.f, nidium_max(most, 0.f))));

        /*
            Vertices are moved at each frame : the IOSurface isn't created
            again each time, it only grows, and by steps
        */
        if (outset > m_Outsets[i]) {
            m_Outsets[i] = nidium_min(
                (outset + SHADER_LAYER_OUTSET_STEP - 1) / SHADER_LAYER_OUTSET_STEP
                    * SHADER_LAYER_OUTSET_STEP,
                static_cast<int>(nidium_max(most, 0.f)));
        }
    }
}

bool ShaderLayer::hasBackdrop(const Backdrop &backdrop) const
{
    return backdrop.under != 0 && backdrop.under == m_BackdropUnder && m_BackdropTexture
           && m_BackdropSize[0] == backdrop.rect.width()
           && m_BackdropSize[1] == backdrop.rect.height();
}

bool ShaderLayer::samePlace(const Backdrop *backdrop) const
{
    if (!backdrop || !this->readsBackdrop()) {
        return true;
    }

    return m_BackdropGiven && m_BackdropRect == backdrop->rect && m_BackdropAt == backdrop->at
           && m_BackdropWindow == backdrop->windowSize;
}

SkISize ShaderLayer::measure(SkSurface *content, float padding, float windowWidth,
                             float windowHeight, SkIPoint *origin)
{
    if (!content) {
        return SkISize::MakeEmpty();
    }

    bool sameGeometry = !m_Dirty && m_Geometry[0] == padding && m_Geometry[1] == windowWidth
                        && m_Geometry[2] == windowHeight;

    if (!sameGeometry) {
        /* As render() will : it only grows */
        this->updateOutsets(content->width(), content->height(), windowWidth, windowHeight);
    }

    origin->set(-m_Outsets[0], -m_Outsets[1]);

    return SkISize::Make(content->width() + m_Outsets[0] + m_Outsets[2],
                         content->height() + m_Outsets[1] + m_Outsets[3]);
}

bool ShaderLayer::pending(SkSurface *content, float padding, float windowWidth,
                          float windowHeight, const Backdrop *backdrop)
{
    SkIPoint origin;

    if (!this->ready()) {
        return false;
    }

#ifdef NIDIUM_GRAPHITE
    if (content && !this->hasSource(content)) {
        /* render() makes it */
        return m_Program != 0;
    }

    void *texture = content ? m_SourceTexture : nullptr;
#else
    void *texture = NativeDevice::TextureOf(content);
#endif

    if (!texture || !m_Program) {
        return false;
    }

    SkISize size = this->measure(content, padding, windowWidth, windowHeight, &origin);

    if (m_Dirty || m_Geometry[0] != padding || m_Geometry[1] != windowWidth
        || m_Geometry[2] != windowHeight || texture != m_ContentTexture
        || content->generationID() != m_ContentVersion || m_ANGLE->width() != size.width()
        || m_ANGLE->height() != size.height()) {
        return true;
    }

    if (!backdrop || !this->readsBackdrop()) {
        return false;
    }

    return !this->samePlace(backdrop) || (!backdrop->rect.isEmpty() && !this->hasBackdrop(*backdrop));
}

sk_sp<SkImage> ShaderLayer::render(SkSurface *content, float padding,
                                   float windowWidth, float windowHeight,
                                   SkIPoint *origin, const Backdrop *backdrop)
{
    if (!this->ready()) {
        return nullptr;
    }

    SkiaGPU *gr = SkiaContext::GetGrContext();
#ifdef NIDIUM_GRAPHITE
    /* Graphite doesn't give the texture of its surfaces : the canvas is copied in one ANGLE has */
    if (gr && content && !this->hasSource(content)) {
        m_Source         = NativeDevice::MakeSharedSurface(gr, content->width(), content->height(), &m_SourceTexture);
        m_ContentTexture = nullptr;
    }

    void *texture = m_Source ? m_SourceTexture : nullptr;
#else
    /* Also has Skia draw what the canvas still waits for */
    void *texture = NativeDevice::TextureOf(content);
#endif

    if (!gr || !texture || !m_Program) {
        return nullptr;
    }

    if (!this->readsBackdrop()) {
        backdrop = nullptr;
    }

    int width  = content->width();
    int height = content->height();

    bool sameGeometry = !m_Dirty && m_Geometry[0] == padding && m_Geometry[1] == windowWidth
                        && m_Geometry[2] == windowHeight;

    if (!sameGeometry) {
        this->updateOutsets(width, height, windowWidth, windowHeight);
    }

    /* The canvas and what is drawn around it */
    int layerWidth  = width + m_Outsets[0] + m_Outsets[2];
    int layerHeight = height + m_Outsets[1] + m_Outsets[3];

    origin->set(-m_Outsets[0], -m_Outsets[1]);

    /* Changes each time something is drawn on the canvas */
    uint32_t version = content->generationID();
    bool sameContent = texture == m_ContentTexture && version == m_ContentVersion;
    bool sameSize    = m_ANGLE->width() == layerWidth && m_ANGLE->height() == layerHeight;
    /* The window is read : it shows something else under the canvas, or nobody knows what */
    bool reads = backdrop && backdrop->window && !backdrop->rect.isEmpty()
                 && !this->hasBackdrop(*backdrop);

    if (sameContent && sameSize && sameGeometry && !reads && this->samePlace(backdrop)) {
        /* Nothing changed since the last frame : what was drawn is still right */
        return m_ANGLE->image();
    }

    /*
        ANGLE has its own queue of commands : the GPU has to run the ones of
        Skia that draw the canvas first. They were, if the content is the one
        of the last frame.
    */
#ifdef NIDIUM_GRAPHITE
    if (!sameContent) {
        SkCanvas *copy = m_Source->getCanvas();
        SkPaint paint;

        /* The first row of a texture of OpenGL is the bottom of the picture */
        paint.setBlendMode(SkBlendMode::kSrc);
        copy->save();
        copy->translate(0, height);
        copy->scale(1, -1);
        copy->drawImage(ImageOfSurface(content), 0, 0, SkSamplingOptions(), &paint);
        copy->restore();
    }
#endif
    uint64_t drawn = sameContent ? 0 : NativeDevice::SignalWhenDrawn(gr, content);
    void *under    = nullptr;

    if (reads) {
        const int w = backdrop->rect.width(), h = backdrop->rect.height();

        if (!m_BackdropSurface || m_BackdropSurface->width() != w
            || m_BackdropSurface->height() != h) {
#ifdef NIDIUM_GRAPHITE
            m_BackdropSurface = NativeDevice::MakeSharedSurface(gr, w, h, &m_BackdropShared);
#else
            m_BackdropSurface = backdrop->window->makeSurface(
                backdrop->window->imageInfo().makeWH(w, h));
#endif
        }

        /* The window itself when it can be a texture, or a copy of this part */
#ifdef NIDIUM_GRAPHITE
        sk_sp<SkImage> image = ImageOfSurface(backdrop->window);
#else
        sk_sp<SkImage> image = backdrop->window->makeTemporaryImage();
#endif
        SkRect from          = SkRect::Make(backdrop->rect);

        if (!image) {
            image = CopyOfSurface(backdrop->window, &backdrop->rect);
            from  = SkRect::MakeIWH(w, h);
        }

        if (m_BackdropSurface && image) {
            SkCanvas *canvas = m_BackdropSurface->getCanvas();
            SkPaint paint;

            paint.setBlendMode(SkBlendMode::kSrc);

            /* The first row of a texture of OpenGL is the bottom of the picture */
            canvas->save();
            canvas->resetMatrix();
            canvas->translate(0, h);
            canvas->scale(1, -1);
            canvas->drawImageRect(image, from, SkRect::MakeIWH(w, h), SkSamplingOptions(),
                                  &paint, SkCanvas::kStrict_SrcRectConstraint);
            canvas->restore();

            /* Nothing else is drawn on the window while it's read */
            image.reset();

#ifdef NIDIUM_GRAPHITE
            under = m_BackdropShared;
#else
            under = NativeDevice::TextureOf(m_BackdropSurface.get());
#endif

            if (under) {
                uint64_t copied = NativeDevice::SignalWhenDrawn(gr, m_BackdropSurface.get());

                /* Signaled in their order : the last one is after the others */
                drawn = copied ? copied : drawn;
            }
        }
    }

    if (!m_ANGLE->makeCurrent()) {
        return nullptr;
    }

    if (!sameSize && !m_ANGLE->setSize(layerWidth, layerHeight)) {
        return nullptr;
    }

    m_DrawCount++;

    m_ContentTexture = texture;
    m_ContentVersion = version;
    m_Geometry[0]    = padding;
    m_Geometry[1]    = windowWidth;
    m_Geometry[2]    = windowHeight;
    m_Dirty          = false;

    if (drawn) {
        m_ANGLE->waitEvent(NativeDevice::Event(), drawn);
    }

    uint32_t source = m_ANGLE->wrapTexture(texture);

    if (!source) {
        return nullptr;
    }

    if (under) {
        const int w = backdrop->rect.width(), h = backdrop->rect.height();
        uint32_t copy = m_ANGLE->wrapTexture(under, 1);

        if (copy) {
            if (!m_BackdropTexture) {
                GL_GenTextures(1, &m_BackdropTexture);
                GL_GenFramebuffers(1, &m_BackdropFramebuffer);
            }

            GL_BindFramebuffer(GL_FRAMEBUFFER, m_BackdropFramebuffer);
            GL_FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, copy, 0);

            GL_ActiveTexture(GL_TEXTURE1);
            GL_BindTexture(GL_TEXTURE_2D, m_BackdropTexture);

            if (m_BackdropSize[0] != w || m_BackdropSize[1] != h) {
                GL_TexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE,
                              nullptr);
                GL_TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
                GL_TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
                GL_TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
                GL_TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);

                m_BackdropSize[0] = w;
                m_BackdropSize[1] = h;
            }

            /* A texture of its own : the mipmaps make a cheap blur, texture2D(n_backdrop, uv, bias) */
            GL_CopyTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
            GL_GenerateMipmap(GL_TEXTURE_2D);

            GL_ActiveTexture(GL_TEXTURE0);

            m_BackdropUnder = backdrop->under;
        }
    }

    GL_BindFramebuffer(GL_FRAMEBUFFER, 0);
    GL_Viewport(0, 0, layerWidth, layerHeight);
    GL_Clear(GL_COLOR_BUFFER_BIT);

    GL_ActiveTexture(GL_TEXTURE0);
    GL_BindTexture(GL_TEXTURE_2D, source);
    GL_TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    GL_TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    GL_TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    GL_TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);

    if (m_Uniforms.resolution != -1) {
        GL_Uniform2f(m_Uniforms.resolution, width - padding * 2, height - padding * 2);
    }

    if (m_Uniforms.position != -1) {
        /* Where the canvas is in the framebuffer, from its bottom */
        GL_Uniform2f(m_Uniforms.position, m_Outsets[0], m_Outsets[3]);
    }

    if (m_Uniforms.padding != -1) {
        GL_Uniform1f(m_Uniforms.padding, padding);
    }

    if (m_Uniforms.modifierScale != -1) {
        /* The deformations are relative to the window, as with OpenGL */
        GL_Uniform2f(m_Uniforms.modifierScale, windowWidth / width, windowHeight / height);
    }

    if (backdrop) {
        const SkIRect &rect = backdrop->rect;
        /* Counted from the bottom of the window, as gl_FragCoord is */
        const float windowBottom = static_cast<float>(backdrop->windowSize.height());

        if (m_Uniforms.backdropRect != -1) {
            if (rect.isEmpty()) {
                /* Nothing of it is in the window */
                GL_Uniform4f(m_Uniforms.backdropRect, 0, 0, 1, 1);
            } else {
                GL_Uniform4f(m_Uniforms.backdropRect, rect.left(), windowBottom - rect.bottom(),
                             rect.width(), rect.height());
            }
        }

        if (m_Uniforms.backdropMap != -1) {
            /* A pixel of the canvas is one of the window, unless the canvas is transformed */
            const float scaleX = backdrop->at.width() / width;
            const float scaleY = backdrop->at.height() / height;

            GL_Uniform4f(m_Uniforms.backdropMap, scaleX, scaleY,
                         backdrop->at.left() - m_Outsets[0] * scaleX,
                         windowBottom - backdrop->at.bottom() - m_Outsets[3] * scaleY);
        }

        m_BackdropGiven  = true;
        m_BackdropRect   = rect;
        m_BackdropAt     = backdrop->at;
        m_BackdropWindow = backdrop->windowSize;
    }

    /* The canvas is a part of the framebuffer : -1..1 of the canvas to the one of the layer */
    GL_Uniform2f(m_Uniforms.layerScale, static_cast<float>(width) / layerWidth,
                 static_cast<float>(height) / layerHeight);
    GL_Uniform2f(m_Uniforms.layerOffset,
                 (2.f * m_Outsets[0] + width) / layerWidth - 1,
                 (2.f * m_Outsets[3] + height) / layerHeight - 1);

    GL_BindBuffer(GL_ARRAY_BUFFER, m_Buffers[0]);
    GL_BindBuffer(GL_ELEMENT_ARRAY_BUFFER, m_Buffers[1]);
    GL_DrawElements(GL_TRIANGLE_STRIP, m_IndexCount, GL_UNSIGNED_SHORT, nullptr);

    /* Scheduled before what Skia does next with the image */
    m_ANGLE->flush();

    return m_ANGLE->image();
}

} // namespace Graphics
} // namespace Nidium
