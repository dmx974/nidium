/*
   Copyright 2016 Nidium Inc. All rights reserved.
   Use of this source code is governed by a MIT license
   that can be found in the LICENSE file.
*/

// The extensions of WebGL 1, and WebGL 2 (WebGL2RenderingContext)

(function() {

// Pixels are read in device pixels
// Of the window, which is read : a WebGL canvas has one pixel per point unless its context asks for more
const RATIO = window.devicePixelRatio;

function context(version, width, height, attributes) {
    var canvas = new Canvas(width || 16, height || 16);
    return canvas.getContext(version == 2 ? "webgl2" : "webgl", attributes);
}

function program(gl, vertex, fragment) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].forEach(function(source) {
        var shader = gl.createShader(source[0]);
        gl.shaderSource(shader, source[1]);
        gl.compileShader(shader);
        Assert.strictEqual(gl.getShaderParameter(shader, gl.COMPILE_STATUS), true,
            "Shader : " + gl.getShaderInfoLog(shader));
        gl.attachShader(p, shader);
    });
    gl.linkProgram(p);
    Assert.strictEqual(gl.getProgramParameter(p, gl.LINK_STATUS), true, "Link : " + gl.getProgramInfoLog(p));
    gl.useProgram(p);
    return p;
}

// A quad covering the viewport, attribute 0
function quad(gl, p) {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = p ? gl.getAttribLocation(p, "pos") : 0;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
}

function readPixel(gl, x, y, type) {
    var out = type == gl.FLOAT ? new Float32Array(4) : new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, type || gl.UNSIGNED_BYTE, out);
    return Array.from(out);
}

function assertColor(actual, expected, msg, tolerance) {
    for (var i = 0; i < expected.length; i++) {
        Assert(Math.abs(actual[i] - expected[i]) <= (tolerance === undefined ? 3 : tolerance),
            (msg || "color") + " : expected " + expected + " but got " + actual);
    }
}

function noError(gl, msg) {
    Assert.equal(gl.getError(), gl.NO_ERROR, "Unexpected GL error " + (msg || ""));
}

// Calls |done| once the collector took what nothing refers to, native objects included : a texture that is
// only there for this tells
function collected(gl, done) {
    var decoy = new WeakRef(gl.createTexture()), garbage = null, tries = 0, since = 0;
    var timer = setInterval(function() {
        garbage = [];
        for (var i = 0; i < 200000; i++) garbage.push({ i: i });
        if (typeof gc == "function") gc();
        // The native objects are deleted some time after
        if ((!decoy.deref() && ++since > 10) || ++tries > 200) {
            clearInterval(timer);
            garbage = null;
            Assert(since > 0, "nothing was collected");
            done();
        }
    }, 20);
}

/*
    What the GPU of a phone may not have : the simulator of iOS, and the older chips of Apple, don't filter textures
    of 32 bits floats, and the simulator has one sample per pixel whatever is asked (getContextAttributes() tells)
*/
const PHONE = require("OS").platform == "ios";

function everywhere(extension) {
    return !PHONE || extension != "OES_texture_float_linear";
}

// {{{ WebGL 1 : extensions
Tests.register("WebGL extensions : list", function() {
    var gl = context(1);
    var list = gl.getSupportedExtensions();

    ["ANGLE_instanced_arrays", "OES_element_index_uint", "OES_vertex_array_object", "OES_texture_float",
     "OES_texture_float_linear", "OES_texture_half_float", "OES_texture_half_float_linear", "WEBGL_depth_texture",
     "EXT_shader_texture_lod", "OES_standard_derivatives", "EXT_texture_filter_anisotropic", "WEBGL_draw_buffers",
     "EXT_sRGB", "WEBGL_color_buffer_float", "EXT_color_buffer_half_float", "EXT_frag_depth", "EXT_blend_minmax"
    ].filter(everywhere).forEach(function(name) {
        Assert(list.indexOf(name) >= 0, name + " is supported");
        var ext = gl.getExtension(name);
        Assert(ext && typeof ext == "object", name + " gives an object");
        Assert.strictEqual(gl.getExtension(name), ext, name + " gives the same object");
    });

    Assert.strictEqual(gl.getExtension("NOT_an_extension"), null);
    Assert.strictEqual(gl.getExtension("EXT_color_buffer_float"), null, "WebGL 2 only");
    Assert(gl.getExtension("oes_vertex_array_object") !== null, "Names ignore the case");
    noError(gl);
});

/*
    Everything of WebGL counts in pixels of the drawing buffer (the viewport, the scissor, gl_FragCoord,
    readPixels(), the textures an application sizes after its canvas). A canvas of nidium has one per point,
    whatever the display has, unless its context asks for more : until 2026-12-21 it had the pixels of the
    display and gl.viewport() alone was multiplied by them, for the framebuffers of the application too.
*/
Tests.register("WebGL a drawing buffer has one pixel per point, or what its context asks for", function() {
    var viewport = function(gl) { return Array.from(gl.getParameter(gl.VIEWPORT)).join(); };
    var plain = new Canvas(16, 12).getContext("webgl");

    Assert.equal(plain.drawingBufferWidth + "x" + plain.drawingBufferHeight, "16x12", "one pixel per point");
    Assert.equal(viewport(plain), "0,0,16,12");
    plain.viewport(1, 2, 8, 6);
    Assert.equal(viewport(plain), "1,2,8,6", "the viewport is in pixels of the buffer");

    var dense = new Canvas(16, 12).getContext("webgl", { pixelRatio: 3 });

    Assert.equal(dense.drawingBufferWidth + "x" + dense.drawingBufferHeight, "48x36", "three pixels per point");
    Assert.equal(viewport(dense), "0,0,48,36");
    dense.viewport(0, 0, 8, 6);
    Assert.equal(viewport(dense), "0,0,8,6", "in pixels there too");

    var odd = new Canvas(16, 12).getContext("webgl", { pixelRatio: -2 });

    Assert.equal(odd.drawingBufferWidth + "x" + odd.drawingBufferHeight, "16x12", "not a ratio : one");
});

/* Until 2026-12-22 the getContext() of an element only took the type, and what a <canvas> asked for was lost */
Tests.register("WebGL a <canvas> element gets the context it asks for", function() {
    var element = require("Elements").Create("canvas", { width: 16, height: 12 });
    var gl = element.getContext("webgl2", { pixelRatio: 2 });

    Assert.equal(gl.drawingBufferWidth + "x" + gl.drawingBufferHeight, "32x24", "two pixels per point");
});

Tests.register("WebGL ANGLE_instanced_arrays and OES_element_index_uint", function() {
    var gl = context(1, 16, 16);
    var ext = gl.getExtension("ANGLE_instanced_arrays");
    Assert.equal(ext.VERTEX_ATTRIB_ARRAY_DIVISOR_ANGLE, 0x88FE);

    var p = program(gl,
        "attribute vec2 pos; attribute vec2 offset; attribute vec4 color; varying vec4 c;" +
        "void main() { c = color; gl_Position = vec4(pos * 0.5 + offset, 0.0, 1.0); }",
        "precision mediump float; varying vec4 c; void main() { gl_FragColor = c; }");

    // A quad of 4 vertices, drawn with 32 bits indices, once on the left and once on the right
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var pos = gl.getAttribLocation(p, "pos");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, 0, 1, 0, 0, 1, 0.5, 0, 0, 0, 1, 1]), gl.STATIC_DRAW);
    var offset = gl.getAttribLocation(p, "offset"), color = gl.getAttribLocation(p, "color");
    gl.enableVertexAttribArray(offset);
    gl.vertexAttribPointer(offset, 2, gl.FLOAT, false, 24, 0);
    ext.vertexAttribDivisorANGLE(offset, 1);
    gl.enableVertexAttribArray(color);
    gl.vertexAttribPointer(color, 4, gl.FLOAT, false, 24, 8);
    ext.vertexAttribDivisorANGLE(color, 1);

    gl.getExtension("OES_element_index_uint");
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array([0, 1, 2, 1, 3, 2]), gl.STATIC_DRAW);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    ext.drawElementsInstancedANGLE(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0, 2);
    noError(gl, "after drawElementsInstancedANGLE");

    var w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    Assert.equal(w, 16);
    assertColor(readPixel(gl, w / 4, h / 2), [255, 0, 0, 255], "first instance");
    assertColor(readPixel(gl, w * 3 / 4, h / 2), [0, 0, 255, 255], "second instance");

    gl.clear(gl.COLOR_BUFFER_BIT);
    ext.drawArraysInstancedANGLE(gl.TRIANGLE_STRIP, 0, 4, 1);
    assertColor(readPixel(gl, w / 4, h / 2), [255, 0, 0, 255], "drawArraysInstancedANGLE");
    assertColor(readPixel(gl, w * 3 / 4, h / 2), [0, 0, 0, 0], "drawArraysInstancedANGLE, one instance");
    noError(gl);
});

Tests.register("WebGL OES_vertex_array_object", function() {
    var gl = context(1);
    var ext = gl.getExtension("OES_vertex_array_object");
    var p = program(gl, "attribute vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "precision mediump float; uniform vec4 color; void main() { gl_FragColor = color; }");

    var vao = ext.createVertexArrayOES();
    Assert.strictEqual(ext.isVertexArrayOES(vao), false, "not a vertex array before it's bound");
    ext.bindVertexArrayOES(vao);
    Assert.strictEqual(ext.isVertexArrayOES(vao), true, "a vertex array once bound");
    Assert.strictEqual(gl.getParameter(ext.VERTEX_ARRAY_BINDING_OES), vao, "VERTEX_ARRAY_BINDING_OES");
    quad(gl, p);
    ext.bindVertexArrayOES(null);
    Assert.strictEqual(gl.getParameter(ext.VERTEX_ARRAY_BINDING_OES), null, "VERTEX_ARRAY_BINDING_OES");

    // The default one has no attribute enabled : the VAO has them
    gl.uniform4f(gl.getUniformLocation(p, "color"), 0, 1, 0, 1);
    ext.bindVertexArrayOES(vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    assertColor(readPixel(gl, 4, 4), [0, 255, 0, 255], "drawn with the VAO");

    ext.deleteVertexArrayOES(vao);
    Assert.equal(ext.isVertexArrayOES(vao), false);
    Assert.strictEqual(gl.getParameter(ext.VERTEX_ARRAY_BINDING_OES), null, "Deleting the bound VAO unbinds it");
    noError(gl);
});

Tests.register("WebGL OES_texture_float, render to float, depth textures", function() {
    var gl = context(1, 8, 8);
    gl.getExtension("OES_texture_float");
    gl.getExtension("WEBGL_color_buffer_float");
    var depthExt = gl.getExtension("WEBGL_depth_texture");

    // An unsized RGBA texture of floats keeps its values (it would be RGBA8 for OpenGL)
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 8, 8, 0, gl.RGBA, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);

    var depth = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, depth);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_STENCIL, 8, 8, 0, gl.DEPTH_STENCIL, depthExt.UNSIGNED_INT_24_8_WEBGL, null);
    noError(gl, "depth texture");

    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    Assert.equal(gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE, "float framebuffer");

    gl.viewport(0, 0, 8, 8);
    gl.clearColor(2.5, -1, 1000, 0.25);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    assertColor(readPixel(gl, 2, 2, gl.FLOAT), [2.5, -1, 1000, 0.25], "float values", 0.001);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    noError(gl);
});

Tests.register("WebGL OES_texture_half_float, luminance", function() {
    var gl = context(1, 8, 8);
    var half = gl.getExtension("OES_texture_half_float");
    Assert.equal(half.HALF_FLOAT_OES, 0x8D61);

    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // 1.5 in half floats : 0x3E00
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, half.HALF_FLOAT_OES, new Uint16Array([0x3E00, 0, 0x3C00, 0x3C00]));
    noError(gl, "half float texture");

    var p = program(gl, "attribute vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "precision mediump float; uniform sampler2D tex; void main() { gl_FragColor = texture2D(tex, vec2(0.5)) * 0.5; }");
    // Not filtered : that is another extension (OES_texture_half_float_linear), and the texture is black without it
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    quad(gl, p);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    assertColor(readPixel(gl, 2, 2), [191, 0, 128, 128], "half floats sampled");

    // Luminance is red, green and blue
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 1, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, new Uint8Array([200]));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    assertColor(readPixel(gl, 2, 2), [100, 100, 100, 128], "luminance");
    noError(gl);
});

Tests.register("WebGL WEBGL_draw_buffers", function() {
    var gl = context(1, 8, 8);
    var ext = gl.getExtension("WEBGL_draw_buffers");
    Assert(gl.getParameter(ext.MAX_DRAW_BUFFERS_WEBGL) >= 4, "MAX_DRAW_BUFFERS_WEBGL");

    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    var textures = [0, 1].map(function(i) {
        var tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 8, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, ext.COLOR_ATTACHMENT0_WEBGL + i, gl.TEXTURE_2D, tex, 0);
        return tex;
    });
    ext.drawBuffersWEBGL([ext.COLOR_ATTACHMENT0_WEBGL, ext.COLOR_ATTACHMENT1_WEBGL]);
    Assert.equal(gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE);

    var p = program(gl, "attribute vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "#extension GL_EXT_draw_buffers : require\n precision mediump float;" +
        "void main() { gl_FragData[0] = vec4(1.0, 0.0, 0.0, 1.0); gl_FragData[1] = vec4(0.0, 0.0, 1.0, 1.0); }");
    quad(gl, p);
    gl.viewport(0, 0, 8, 8);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    noError(gl, "after drawing");

    // Read each attachment
    [[255, 0, 0, 255], [0, 0, 255, 255]].forEach(function(expected, i) {
        var read = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, read);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, textures[i], 0);
        assertColor(readPixel(gl, 2, 2), expected, "attachment " + i);
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    noError(gl);
});

Tests.register("WebGL shader extensions : derivatives, texture LOD, frag depth", function() {
    var gl = context(1, 8, 8);
    gl.getExtension("OES_standard_derivatives");
    gl.getExtension("EXT_shader_texture_lod");
    gl.getExtension("EXT_frag_depth");

    program(gl, "attribute vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "#extension GL_OES_standard_derivatives : enable\n" +
        "#extension GL_EXT_shader_texture_lod : enable\n" +
        "#extension GL_EXT_frag_depth : enable\n" +
        "precision mediump float; uniform sampler2D tex;" +
        "void main() { float d = fwidth(gl_FragCoord.x); gl_FragColor = texture2DLodEXT(tex, vec2(0.5), 0.0) + vec4(d);" +
        " gl_FragDepthEXT = 0.5; }");
    noError(gl);
});

Tests.register("WebGL EXT_texture_filter_anisotropic, EXT_sRGB, EXT_blend_minmax", function() {
    var gl = context(1, 8, 8);
    var aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    var max = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
    Assert(max >= 2, "MAX_TEXTURE_MAX_ANISOTROPY_EXT : " + max);

    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    Assert.equal(gl.getTexParameter(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT), 4);

    // An sRGB texture is decoded when it's sampled : 188 is ~0.5 linear
    var srgb = gl.getExtension("EXT_sRGB");
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb.SRGB_ALPHA_EXT, 1, 1, 0, srgb.SRGB_ALPHA_EXT, gl.UNSIGNED_BYTE,
        new Uint8Array([188, 188, 188, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    noError(gl, "sRGB texture");
    var p = program(gl, "attribute vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "precision mediump float; uniform sampler2D tex; void main() { gl_FragColor = texture2D(tex, vec2(0.5)); }");
    quad(gl, p);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    assertColor(readPixel(gl, 2, 2), [128, 128, 128, 255], "sRGB decoded", 4);

    var minmax = gl.getExtension("EXT_blend_minmax");
    gl.blendEquation(minmax.MAX_EXT);
    Assert.equal(gl.getParameter(gl.BLEND_EQUATION_RGB), minmax.MAX_EXT);
    gl.blendEquation(gl.FUNC_ADD);
    noError(gl);
});
// }}}

// {{{ WebGL 1 : what it didn't have
Tests.register("WebGL state : stencil, polygon offset, blend color, readPixels, texSubImage2D", function() {
    var gl = context(1, 8, 8);

    gl.stencilFunc(gl.EQUAL, 3, 0xFF);
    Assert.equal(gl.getParameter(gl.STENCIL_FUNC), gl.EQUAL);
    Assert.equal(gl.getParameter(gl.STENCIL_REF), 3);
    gl.stencilOp(gl.KEEP, gl.INCR, gl.REPLACE);
    Assert.equal(gl.getParameter(gl.STENCIL_PASS_DEPTH_PASS), gl.REPLACE);
    gl.stencilMask(0x0F);
    Assert.equal(gl.getParameter(gl.STENCIL_WRITEMASK), 0x0F);
    gl.polygonOffset(1, 2);
    Assert.equal(gl.getParameter(gl.POLYGON_OFFSET_UNITS), 2);
    gl.blendColor(0, 0.5, 1, 1);
    Assert.equal(gl.getParameter(gl.BLEND_COLOR)[2], 1);
    gl.enable(gl.BLEND);
    Assert.strictEqual(gl.isEnabled(gl.BLEND), true);
    gl.disable(gl.BLEND);
    gl.depthRange(0.25, 0.75);
    Assert.equal(gl.getParameter(gl.DEPTH_RANGE)[1], 0.75);
    gl.depthRange(0, 1);
    gl.hint(gl.GENERATE_MIPMAP_HINT, gl.NICEST);
    noError(gl, "state");

    // A location that is undefined is ignored, as null
    gl.uniform1f(undefined, 1);
    gl.uniform4fv(undefined, [1, 2, 3, 4]);
    gl.uniformMatrix4fv(undefined, false, new Float32Array(16));
    gl.uniform1i(null, 1);

    // texSubImage2D, then readPixels through a framebuffer
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(64));
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 1, 1, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([
        10, 20, 30, 40, 10, 20, 30, 40, 10, 20, 30, 40, 10, 20, 30, 40]));
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    var pixels = new Uint8Array(4 * 4 * 4);
    gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    Assert.equal(Array.from(pixels.slice(0, 4)).join(), "0,0,0,0", "outside of the sub image");
    Assert.equal(Array.from(pixels.slice((1 * 4 + 1) * 4, (1 * 4 + 1) * 4 + 4)).join(), "10,20,30,40", "the sub image");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // readPixels of the canvas (multisampled)
    gl.clearColor(0, 1, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    assertColor(readPixel(gl, 1, 1), [0, 255, 0, 255], "canvas");

    var attributes = gl.getContextAttributes();
    Assert.strictEqual(attributes.antialias || PHONE, true);
    Assert.strictEqual(attributes.depth, true);
    Assert.strictEqual(gl.canvas instanceof Canvas, true, "canvas");
    Assert(/^WebGL 1\.0/.test(gl.getParameter(gl.VERSION)), gl.getParameter(gl.VERSION));
    noError(gl);
});

/*
    The context keeps what is bound to a target alive, nothing else refers to
    it : run with NIDIUM_V8_FLAGS="--expose-gc" (or --gc-interval) for the
    collector to come in between.
*/
Tests.registerAsync("WebGL the objects bound live as long as they are bound", function(next) {
    var gl = context(2);

    (function() {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.activeTexture(gl.TEXTURE0);
        gl.bindSampler(2, gl.createSampler());
        gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    })();

    var rounds = 0;
    (function collect() {
        var garbage = [];
        for (var i = 0; i < 20000; i++) garbage.push({ i: i });
        if (typeof gc == "function") gc();
        if (++rounds < 3) {
            setTimeout(collect, 20);
            return;
        }
        Assert.ok(gl.isBuffer(gl.getParameter(gl.ARRAY_BUFFER_BINDING)), "buffer");
        gl.activeTexture(gl.TEXTURE3);
        Assert.ok(gl.isTexture(gl.getParameter(gl.TEXTURE_BINDING_2D)), "texture of unit 3");
        gl.activeTexture(gl.TEXTURE0);
        Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_2D), null, "nothing on unit 0");
        gl.activeTexture(gl.TEXTURE2);
        Assert.ok(gl.isSampler(gl.getParameter(gl.SAMPLER_BINDING)), "sampler of unit 2");
        gl.activeTexture(gl.TEXTURE0);
        Assert.ok(gl.isFramebuffer(gl.getParameter(gl.FRAMEBUFFER_BINDING)), "framebuffer");

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindSampler(2, null);
        gl.activeTexture(gl.TEXTURE2);
        Assert.strictEqual(gl.getParameter(gl.SAMPLER_BINDING), null, "sampler unbound");
        gl.activeTexture(gl.TEXTURE0);
        Assert.strictEqual(gl.getError(), gl.NO_ERROR, "no error");
        next();
    })();
}, 5000);

Tests.register("WebGL getParameter of the objects bound, getAttachedShaders", function() {
    var gl = context(1);

    var buffer = gl.createBuffer(), elements = gl.createBuffer();
    Assert.strictEqual(gl.getParameter(gl.ARRAY_BUFFER_BINDING), null, "ARRAY_BUFFER_BINDING");
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
    Assert.strictEqual(gl.getParameter(gl.ARRAY_BUFFER_BINDING), buffer, "ARRAY_BUFFER_BINDING");
    Assert.strictEqual(gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING), elements, "ELEMENT_ARRAY_BUFFER_BINDING");
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    Assert.strictEqual(gl.getParameter(gl.ARRAY_BUFFER_BINDING), null, "ARRAY_BUFFER_BINDING");

    // Textures : one per unit
    var t0 = gl.createTexture(), t1 = gl.createTexture(), cube = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, t1);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube);
    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_2D), t1, "TEXTURE_BINDING_2D");
    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_CUBE_MAP), cube, "TEXTURE_BINDING_CUBE_MAP");
    gl.activeTexture(gl.TEXTURE0);
    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_2D), t0, "TEXTURE_BINDING_2D");
    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_CUBE_MAP), null, "TEXTURE_BINDING_CUBE_MAP");

    var fb = gl.createFramebuffer(), rb = gl.createRenderbuffer();
    Assert.strictEqual(gl.getParameter(gl.FRAMEBUFFER_BINDING), null, "the canvas");
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    Assert.strictEqual(gl.getParameter(gl.FRAMEBUFFER_BINDING), fb, "FRAMEBUFFER_BINDING");
    Assert.strictEqual(gl.getParameter(gl.RENDERBUFFER_BINDING), rb, "RENDERBUFFER_BINDING");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    Assert.strictEqual(gl.getParameter(gl.FRAMEBUFFER_BINDING), null, "FRAMEBUFFER_BINDING");

    var p = program(gl, "attribute vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "precision mediump float; void main() { gl_FragColor = vec4(1.0); }");
    var shaders = gl.getAttachedShaders(p);
    Assert.equal(shaders.length, 2);
    Assert.equal(gl.getShaderParameter(shaders[0], gl.SHADER_TYPE), gl.VERTEX_SHADER);
    gl.detachShader(p, shaders[0]);
    Assert.equal(gl.getAttachedShaders(p).length, 1);
    Assert.strictEqual(gl.getAttachedShaders(p)[0], shaders[1]);
    noError(gl);
});

/*
    A buffer that only an attribute uses, or only the indices of a vertex
    array : collected, it was deleted, and what was drawn next read at
    address 0 in the driver. As above, the collector has to come in between.
*/
Tests.registerAsync("WebGL a vertex array keeps the buffers of its attributes and of its indices", function(next) {
    var gl = context(1);
    var p = program(gl, "attribute vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "precision mediump float; void main() { gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0); }");
    var loc = gl.getAttribLocation(p, "pos");
    var vao = gl.getExtension("OES_vertex_array_object");
    var second;

    (function() {
        quad(gl, p);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 2, 1, 3]), gl.STATIC_DRAW);

        // The same in a vertex array that isn't the one bound meanwhile
        second = vao.createVertexArrayOES();
        vao.bindVertexArrayOES(second);
        quad(gl, p);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 2, 1, 3]), gl.STATIC_DRAW);
        vao.bindVertexArrayOES(null);
    })();

    Assert.ok(gl.isBuffer(gl.getVertexAttrib(loc, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING)),
        "an attribute tells its buffer");

    function draws(msg) {
        gl.clearColor(1, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
        noError(gl, msg);
        assertColor(readPixel(gl, 8, 8), [0, 255, 0, 255], msg);
    }

    var rounds = 0;
    (function collect() {
        var garbage = [];
        for (var i = 0; i < 20000; i++) garbage.push({ i: i });
        if (typeof gc == "function") gc();
        if (++rounds < 3) {
            setTimeout(collect, 20);
            return;
        }

        draws("the default vertex array");
        Assert.ok(gl.isBuffer(gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING)), "its indices");

        var elements = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING);
        vao.bindVertexArrayOES(second);
        Assert.ok(gl.isBuffer(gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING)), "the indices of another one");
        Assert.notStrictEqual(gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING), elements, "which are its own");
        draws("another vertex array");

        vao.bindVertexArrayOES(null);
        Assert.strictEqual(gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING), elements, "back to the first");
        next();
    })();
}, 5000);

Tests.register("WebGL a draw that would read what isn't there is an error", function() {
    var gl = context(1);
    var p = program(gl, "attribute vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "precision mediump float; void main() { gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0); }");
    var loc = gl.getAttribLocation(p, "pos");

    // OpenGL takes what such an attribute points to for an address of the application
    gl.enableVertexAttribArray(loc);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "an attribute enabled without a buffer");
    Assert.equal(gl.getError(), gl.NO_ERROR, "told once");

    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 8);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "an offset without a buffer");

    quad(gl, p);
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    noError(gl, "with its buffer");
    assertColor(readPixel(gl, 8, 8), [0, 255, 0, 255], "drawn");

    gl.drawElements(gl.TRIANGLES, 3, gl.UNSIGNED_SHORT, 0);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "indices without a buffer");

    // A count that goes past the end of the buffer : nothing is read out of it (and nothing says what is drawn)
    gl.drawArrays(gl.TRIANGLES, 0, 30000);
    gl.getError();
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(0), gl.STATIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.getError();

    // A buffer that is deleted isn't the one of the attribute anymore, nor bound
    var buffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    Assert.strictEqual(gl.getVertexAttrib(loc, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING), buffer);
    gl.deleteBuffer(buffer);
    Assert.strictEqual(gl.getParameter(gl.ARRAY_BUFFER_BINDING), null, "not bound once deleted");
    Assert.strictEqual(gl.getVertexAttrib(loc, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING), null, "nor the one of the attribute");
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "the buffer of the attribute was deleted");
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "a deleted buffer isn't bound");
    gl.deleteBuffer(buffer);
    noError(gl, "deleted twice");

    // Deleting a buffer that was bound once leaves what took its place
    var a = gl.createBuffer(), b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, a);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.deleteBuffer(a);
    Assert.strictEqual(gl.getParameter(gl.ARRAY_BUFFER_BINDING), b, "the buffer that is bound stays");

    var t = gl.createTexture(), u = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.bindTexture(gl.TEXTURE_2D, u);
    gl.deleteTexture(t);
    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_2D), u, "the texture that is bound stays");

    var q = gl.createProgram();
    gl.deleteProgram(q);
    Assert.strictEqual(gl.getParameter(gl.CURRENT_PROGRAM), p, "the program that is used stays");

    // The framebuffer that is bound, deleted : the canvas is drawn in again
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.deleteFramebuffer(fb);
    Assert.strictEqual(gl.getParameter(gl.FRAMEBUFFER_BINDING), null, "the canvas");
    Assert.equal(gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE, "which is complete");
    quad(gl, p);
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    assertColor(readPixel(gl, 8, 8), [0, 255, 0, 255], "drawn in the canvas");
    noError(gl);

    Assert.throws(function() {
        gl.getActiveUniform(null, 0);
    }, "getActiveUniform() of no program");

    // null detaches (it threw)
    var attached = gl.createFramebuffer(), texture = gl.createTexture(), depth = gl.createRenderbuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, attached);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 4, 4);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    Assert.equal(gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE, "a texture and a depth buffer");
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null);
    Assert.equal(gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE, "without the depth buffer");
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    Assert.equal(gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT,
        "without anything");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    noError(gl, "attachments");
});

Tests.register("WebGL pixels : an array too small is an error, not what is next to it", function() {
    var gl = context(1);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4 * 4 * 4 - 1));
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "texImage2D : a byte is missing");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4 * 4 * 4));
    noError(gl, "texImage2D");

    // Rows of 9 bytes start every 12 with the alignment of 4 that is the default : 3 * 12 + 9
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 3, 4, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(44));
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "rows are aligned");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 3, 4, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(45));
    noError(gl, "the last row isn't padded");
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 3, 4, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(36));
    noError(gl, "an alignment of 1");
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 2, 2, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(11));
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "texSubImage2D");
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 2, 2, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(12));
    noError(gl, "texSubImage2D");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 2, 2, 0, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, new Uint16Array(3));
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "a pixel in a value of 16 bits");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 2, 2, 0, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, new Uint16Array(4));
    noError(gl, "a pixel in a value of 16 bits");
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 3);
    Assert.equal(gl.getError(), gl.INVALID_VALUE, "an alignment that isn't one");
    Assert.equal(gl.getParameter(gl.UNPACK_ALIGNMENT), 1, "and changes nothing");

    // A number was an address for OpenGL
    Assert.throws(function() {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, 42);
    }, "pixels that are a number");
    Assert.throws(function() {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, "pixels");
    }, "pixels that are a string");
    noError(gl, "and nothing was asked to OpenGL");

    // readPixels() wrote past the end of the array
    gl.clearColor(0, 1, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    var small = new Uint8Array(4 * 4 * 4 - 1);
    gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, small);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "readPixels : a byte is missing");
    Assert.equal(small[1], 0, "and nothing is written");
    var enough = new Uint8Array(4 * 4 * 4);
    gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, enough);
    noError(gl, "readPixels");
    Assert.equal(enough[61], 255, "the last pixel");

    // three.js sets it before each texture
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    Assert.equal(gl.getParameter(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL), gl.NONE);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    Assert.equal(gl.getParameter(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL), gl.BROWSER_DEFAULT_WEBGL);
    noError(gl);

    var gl2 = context(2);
    gl2.bindTexture(gl2.TEXTURE_2D, gl2.createTexture());
    gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA, 2, 2, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, 0);
    Assert.equal(gl2.getError(), gl2.INVALID_OPERATION, "an offset without a buffer of pixels");
    gl2.readPixels(0, 0, 2, 2, gl2.RGBA, gl2.UNSIGNED_BYTE, 0);
    Assert.equal(gl2.getError(), gl2.INVALID_OPERATION, "readPixels at an offset without a buffer");

    // What is skipped counts : 2 rows of 4 pixels skipped, then 2 rows of 2 of the 4 pixels
    gl2.pixelStorei(gl2.UNPACK_ROW_LENGTH, 4);
    gl2.pixelStorei(gl2.UNPACK_SKIP_ROWS, 2);
    gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA, 2, 2, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, new Uint8Array(4 * 4 * 3 + 7));
    Assert.equal(gl2.getError(), gl2.INVALID_OPERATION, "rows that are skipped");
    gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA, 2, 2, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, new Uint8Array(4 * 4 * 3 + 8));
    noError(gl2, "rows that are skipped");
});

/*
    UNPACK_FLIP_Y_WEBGL and UNPACK_PREMULTIPLY_ALPHA_WEBGL are about an array of pixels as they are about a picture.
    Until 2026-12-21 the binding of the OpenGL of the system only did them to pictures : an application that left one
    of them set had other textures with it than with the binding of ANGLE (a table of floats with something else
    than an opacity in its alpha, in demos/audio/spectral).
*/
Tests.register("WebGL pixels : an array is flipped and multiplied by its alpha when asked, as a picture is", function() {
    var gl = context(1);
    var tex = gl.createTexture();

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());

    // Two rows of two pixels : red and a translucent green, then blue and white
    var pixels = new Uint8Array([
        255, 0, 0, 255,   0, 255, 0, 128,
        0, 0, 255, 255,   255, 255, 255, 255
    ]);

    function upload(flip, premultiply, sub) {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
        if (sub) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        }
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        noError(gl, "an array, flipped " + flip + ", premultiplied " + premultiply);
    }

    upload(false, false);
    assertColor(readPixel(gl, 0, 0), [255, 0, 0, 255], "as it is : its first row");
    assertColor(readPixel(gl, 1, 0), [0, 255, 0, 128], "as it is : not multiplied", 1);
    assertColor(readPixel(gl, 0, 1), [0, 0, 255, 255], "as it is : its second row");

    upload(true, false);
    assertColor(readPixel(gl, 0, 0), [0, 0, 255, 255], "UNPACK_FLIP_Y_WEBGL : the last row is the first one");
    assertColor(readPixel(gl, 1, 1), [0, 255, 0, 128], "UNPACK_FLIP_Y_WEBGL : the first row is the last one", 1);

    upload(false, true);
    assertColor(readPixel(gl, 1, 0), [0, 128, 0, 128], "UNPACK_PREMULTIPLY_ALPHA_WEBGL", 1);
    assertColor(readPixel(gl, 0, 0), [255, 0, 0, 255], "UNPACK_PREMULTIPLY_ALPHA_WEBGL : an opaque pixel");

    upload(true, true, true);
    assertColor(readPixel(gl, 1, 1), [0, 128, 0, 128], "both, with texSubImage2D", 1);
    assertColor(readPixel(gl, 0, 0), [0, 0, 255, 255], "both, with texSubImage2D : the last row is the first one");
    Assert.equal(pixels[5], 255, "the array of the application is left as it is");

    // Rows that are aligned : three pixels of three bytes start every 12 bytes, and the last row has 9
    var rgb = new Uint8Array(12 + 9);

    rgb.set([255, 0, 0, 255, 0, 0, 255, 0, 0], 0);
    rgb.set([0, 0, 255, 0, 0, 255, 0, 255, 0], 12);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 3, 2, 0, gl.RGB, gl.UNSIGNED_BYTE, rgb);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    noError(gl, "aligned rows, flipped");
    assertColor(readPixel(gl, 2, 0), [0, 255, 0, 255], "aligned rows, flipped : the end of the last row");
    assertColor(readPixel(gl, 2, 1), [255, 0, 0, 255], "aligned rows, flipped : the end of the first row");

    // WebGL 2 : a part of longer rows, and floats
    var gl2 = context(2);
    var tex2 = gl2.createTexture();

    gl2.bindTexture(gl2.TEXTURE_2D, tex2);
    gl2.bindFramebuffer(gl2.FRAMEBUFFER, gl2.createFramebuffer());

    // Rows of 3 pixels, of which the last two are taken, after a row that is skipped
    var rows = new Uint8Array(3 * 3 * 4);

    rows.set([9, 9, 9, 9, 255, 0, 0, 255, 0, 255, 0, 128], 12);
    rows.set([9, 9, 9, 9, 0, 0, 255, 255, 255, 255, 255, 255], 24);
    gl2.pixelStorei(gl2.UNPACK_ROW_LENGTH, 3);
    gl2.pixelStorei(gl2.UNPACK_SKIP_PIXELS, 1);
    gl2.pixelStorei(gl2.UNPACK_SKIP_ROWS, 1);
    gl2.pixelStorei(gl2.UNPACK_FLIP_Y_WEBGL, true);
    gl2.pixelStorei(gl2.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA, 2, 2, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, rows);
    gl2.framebufferTexture2D(gl2.FRAMEBUFFER, gl2.COLOR_ATTACHMENT0, gl2.TEXTURE_2D, tex2, 0);
    noError(gl2, "a part of longer rows, flipped and premultiplied");
    assertColor(readPixel(gl2, 0, 0), [0, 0, 255, 255], "a part of longer rows : the last row is the first one");
    assertColor(readPixel(gl2, 1, 1), [0, 128, 0, 128], "a part of longer rows : multiplied", 1);
    Assert.equal(gl2.getParameter(gl2.UNPACK_ROW_LENGTH), 3, "UNPACK_ROW_LENGTH is what the application set");
    Assert.equal(gl2.getParameter(gl2.UNPACK_SKIP_PIXELS), 1, "UNPACK_SKIP_PIXELS is what the application set");

    // What is skipped and taken of a row is in the row
    gl2.pixelStorei(gl2.UNPACK_SKIP_PIXELS, 2);
    gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA, 2, 2, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, new Uint8Array(64));
    Assert.equal(gl2.getError(), gl2.INVALID_OPERATION, "two pixels after the second one of a row of three");
    gl2.pixelStorei(gl2.UNPACK_ROW_LENGTH, 0);
    gl2.pixelStorei(gl2.UNPACK_SKIP_PIXELS, 0);
    gl2.pixelStorei(gl2.UNPACK_SKIP_ROWS, 0);

    // The two aren't for a volume, nor for the pixels of a buffer
    gl2.bindTexture(gl2.TEXTURE_3D, gl2.createTexture());
    gl2.texImage3D(gl2.TEXTURE_3D, 0, gl2.RGBA, 2, 2, 1, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, pixels);
    Assert.equal(gl2.getError(), gl2.INVALID_OPERATION, "an array for a volume while they are set");
    gl2.texImage3D(gl2.TEXTURE_3D, 0, gl2.RGBA, 2, 2, 1, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, null);
    noError(gl2, "a volume without pixels while they are set");

    var buffer = gl2.createBuffer();

    gl2.bindBuffer(gl2.PIXEL_UNPACK_BUFFER, buffer);
    gl2.bufferData(gl2.PIXEL_UNPACK_BUFFER, pixels, gl2.STATIC_DRAW);
    gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA, 2, 2, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, 0);
    Assert.equal(gl2.getError(), gl2.INVALID_OPERATION, "the pixels of a buffer while they are set");
    gl2.pixelStorei(gl2.UNPACK_FLIP_Y_WEBGL, false);
    gl2.pixelStorei(gl2.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA, 2, 2, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, 0);
    noError(gl2, "the pixels of a buffer");
    gl2.bindBuffer(gl2.PIXEL_UNPACK_BUFFER, null);

    // The images that are skipped are the ones of a volume : a 2D texture takes its array from its start
    gl2.pixelStorei(gl2.UNPACK_SKIP_IMAGES, 1);
    gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA, 2, 2, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, pixels);
    noError(gl2, "UNPACK_SKIP_IMAGES and a 2D texture");
    gl2.pixelStorei(gl2.UNPACK_SKIP_IMAGES, 0);
    gl2.framebufferTexture2D(gl2.FRAMEBUFFER, gl2.COLOR_ATTACHMENT0, gl2.TEXTURE_2D, tex2, 0);
    assertColor(readPixel(gl2, 0, 0), [255, 0, 0, 255], "UNPACK_SKIP_IMAGES and a 2D texture : its first pixel");

    // Floats : what a table has in its alpha multiplies the rest, when asked
    if (gl2.getExtension("EXT_color_buffer_float")) {
        var table = new Float32Array([0.5, 1, 2, 0.5]);

        gl2.pixelStorei(gl2.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA32F, 1, 1, 0, gl2.RGBA, gl2.FLOAT, table);
        gl2.pixelStorei(gl2.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl2.framebufferTexture2D(gl2.FRAMEBUFFER, gl2.COLOR_ATTACHMENT0, gl2.TEXTURE_2D, tex2, 0);
        noError(gl2, "floats, premultiplied");
        assertColor(readPixel(gl2, 0, 0, gl2.FLOAT), [0.25, 0.5, 1, 0.5], "floats, premultiplied", 0.001);

        gl2.texImage2D(gl2.TEXTURE_2D, 0, gl2.RGBA32F, 1, 1, 0, gl2.RGBA, gl2.FLOAT, table);
        assertColor(readPixel(gl2, 0, 0, gl2.FLOAT), [0.5, 1, 2, 0.5], "floats, as they are", 0.001);
    }

    noError(gl2, "end");
});

Tests.register("WebGL shader errors are in the log", function() {
    var gl = context(1);
    var shader = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(shader, "void main() { undefinedFunction(); }");
    gl.compileShader(shader);
    Assert.strictEqual(gl.getShaderParameter(shader, gl.COMPILE_STATUS), false);
    Assert(/undefinedFunction/.test(gl.getShaderInfoLog(shader)), "log : " + gl.getShaderInfoLog(shader));
    Assert.equal(gl.getShaderSource(shader), "void main() { undefinedFunction(); }");
});
// }}}

// {{{ WebGL 2
Tests.register("WebGL2 context", function() {
    var canvas = new Canvas(8, 8);
    var gl = canvas.getContext("webgl2");

    Assert(gl instanceof WebGL2RenderingContext, "a WebGL2RenderingContext");
    Assert(!(gl instanceof WebGLRenderingContext), "not a WebGLRenderingContext");
    Assert.strictEqual(canvas.getContext("webgl2"), gl, "the same context");
    Assert.strictEqual(canvas.getContext("webgl"), null, "a WebGL 1 context of a WebGL 2 canvas");
    Assert.equal(gl.TEXTURE_3D, 0x806F);
    Assert.equal(WebGL2RenderingContext.RGBA16F, 0x881A);
    Assert.equal(gl.COLOR_BUFFER_BIT, 0x4000, "the constants of WebGL 1");
    Assert(/^WebGL 2\.0/.test(gl.getParameter(gl.VERSION)), gl.getParameter(gl.VERSION));
    Assert(/^WebGL GLSL ES 3\.00/.test(gl.getParameter(gl.SHADING_LANGUAGE_VERSION)));
    Assert(gl.getParameter(gl.MAX_DRAW_BUFFERS) >= 4, "MAX_DRAW_BUFFERS");
    Assert(gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) >= 256, "MAX_3D_TEXTURE_SIZE");
    Assert(gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE) >= 16384, "MAX_UNIFORM_BLOCK_SIZE");
    Assert(gl.getParameter(gl.MAX_SAMPLES) >= 4, "MAX_SAMPLES");
    // 32 bits indices : all of them, or all but the one that restarts a primitive (Metal)
    Assert(gl.getParameter(gl.MAX_ELEMENT_INDEX) >= 4294967294, "MAX_ELEMENT_INDEX : " + gl.getParameter(gl.MAX_ELEMENT_INDEX));
    Assert.strictEqual(gl.getParameter(0x1234), null, "unknown parameter");
    gl.getError();

    var list = gl.getSupportedExtensions();
    ["EXT_color_buffer_float", "EXT_texture_filter_anisotropic", "OES_texture_float_linear"].filter(everywhere).forEach(function(name) {
        Assert(list.indexOf(name) >= 0, name);
    });
    Assert.strictEqual(gl.getExtension("OES_vertex_array_object"), null, "WebGL 1 only");
    noError(gl);
});

Tests.register("WebGL2 GLSL ES 3.00, VAO, instancing", function() {
    var gl = context(2, 16, 16);
    var p = program(gl,
        "#version 300 es\n" +
        "layout(location = 0) in vec2 pos; layout(location = 1) in vec4 color; out vec4 c;" +
        "void main() { c = color; gl_Position = vec4(pos * 0.5 + vec2(gl_InstanceID == 0 ? -0.5 : 0.5, 0.0), 0.0, 1.0); }",
        "#version 300 es\n precision highp float; in vec4 c; out vec4 outColor;" +
        "void main() { outColor = c; }");

    var vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    Assert.strictEqual(gl.getParameter(gl.VERTEX_ARRAY_BINDING), vao, "VERTEX_ARRAY_BINDING");
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindVertexArray(vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 2);
    noError(gl, "drawArraysInstanced");

    var w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    assertColor(readPixel(gl, w / 4, h / 2), [255, 0, 0, 255], "instance 0");
    assertColor(readPixel(gl, w * 3 / 4, h / 2), [0, 255, 0, 255], "instance 1");

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array([0, 1, 2, 1, 3, 2]), gl.STATIC_DRAW);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0, 2);
    assertColor(readPixel(gl, w * 3 / 4, h / 2), [0, 255, 0, 255], "drawElementsInstanced");
    gl.bindVertexArray(null);
    noError(gl);
});

Tests.register("WebGL2 uniform buffer objects", function() {
    var gl = context(2, 8, 8);
    var p = program(gl,
        "#version 300 es\n layout(location = 0) in vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "#version 300 es\n precision highp float;" +
        "layout(std140) uniform Material { vec4 color; float scale; } material;" +
        "out vec4 outColor; void main() { outColor = material.color * material.scale; }");

    var index = gl.getUniformBlockIndex(p, "Material");
    Assert.notEqual(index, gl.INVALID_INDEX, "block index");
    Assert.equal(gl.getActiveUniformBlockName(p, index), "Material");
    var size = gl.getActiveUniformBlockParameter(p, index, gl.UNIFORM_BLOCK_DATA_SIZE);
    Assert(size >= 20, "block size : " + size);
    Assert.equal(gl.getProgramParameter(p, gl.ACTIVE_UNIFORM_BLOCKS), 1);

    var indices = gl.getUniformIndices(p, ["Material.color", "Material.scale"]);
    Assert(indices[0] != gl.INVALID_INDEX && indices[1] != gl.INVALID_INDEX, "uniform indices : " + indices);
    var offsets = gl.getActiveUniforms(p, indices, gl.UNIFORM_OFFSET);
    Assert.equal(offsets.join(), "0,16", "std140 offsets");

    gl.uniformBlockBinding(p, index, 2);
    var ubo = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
    gl.bufferData(gl.UNIFORM_BUFFER, new Float32Array([0, 1, 0.5, 1, 0.5, 0, 0, 0]), gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 2, ubo);
    Assert.strictEqual(gl.getParameter(gl.UNIFORM_BUFFER_BINDING), ubo, "UNIFORM_BUFFER_BINDING");
    Assert.equal(gl.getIndexedParameter(gl.UNIFORM_BUFFER_SIZE, 2), 0, "bound without a range");

    quad(gl);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    assertColor(readPixel(gl, 2, 2), [0, 128, 64, 128], "color of the block");

    // bufferSubData and getBufferSubData
    gl.bufferSubData(gl.UNIFORM_BUFFER, 16, new Float32Array([2]));
    var back = new Float32Array(8);
    gl.getBufferSubData(gl.UNIFORM_BUFFER, 0, back);
    Assert.equal(back[4], 2, "getBufferSubData");
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    assertColor(readPixel(gl, 2, 2), [0, 255, 255, 255], "after bufferSubData");
    noError(gl);
});

Tests.register("WebGL2 textures : storage, 3D, arrays, float render targets, MRT", function() {
    var gl = context(2, 8, 8);
    Assert(gl.getExtension("EXT_color_buffer_float"), "EXT_color_buffer_float");

    // MRT : RGBA16F and RGBA32F with texStorage2D
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    var targets = [gl.RGBA16F, gl.RGBA32F].map(function(format, i) {
        var tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, format, 8, 8);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0);
        return tex;
    });
    var depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, 8, 8);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    Assert.equal(gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE, "MRT framebuffer");
    noError(gl, "MRT setup");

    // A 3D texture and a texture array sampled by the shader
    var tex3d = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, tex3d);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 2, 2, 2, 0, gl.RED, gl.UNSIGNED_BYTE,
        new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_3D), tex3d, "TEXTURE_BINDING_3D");
    var array = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, array);
    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_2D_ARRAY), array, "TEXTURE_BINDING_2D_ARRAY");
    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_3D), null, "unit 1");
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 1, 1, 3);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 2, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    noError(gl, "3D textures");

    var p = program(gl,
        "#version 300 es\n layout(location = 0) in vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "#version 300 es\n precision highp float; precision highp sampler3D; precision highp sampler2DArray;" +
        "uniform sampler3D volume; uniform sampler2DArray layers;" +
        "layout(location = 0) out vec4 out0; layout(location = 1) out vec4 out1;" +
        "void main() { out0 = vec4(texture(volume, vec3(0.5, 0.5, 0.75)).r, 0.25, 3.5, 1.0);" +
        " out1 = texture(layers, vec3(0.5, 0.5, 2.0)) * 100.0; }");
    gl.uniform1i(gl.getUniformLocation(p, "volume"), 0);
    gl.uniform1i(gl.getUniformLocation(p, "layers"), 1);
    quad(gl);
    gl.viewport(0, 0, 8, 8);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    noError(gl, "draw MRT");

    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    assertColor(readPixel(gl, 2, 2, gl.FLOAT), [1, 0.25, 3.5, 1], "RGBA16F target, 3D texture", 0.01);
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    assertColor(readPixel(gl, 2, 2, gl.FLOAT), [0, 0, 100, 100], "RGBA32F target, layer 2", 0.01);

    // blitFramebuffer of the float target to an RGBA8 one
    var dst = gl.createFramebuffer();
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst);
    Assert.strictEqual(gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), dst, "DRAW_FRAMEBUFFER_BINDING");
    Assert.strictEqual(gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), fb, "READ_FRAMEBUFFER_BINDING");
    var rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 8, 8);
    gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.blitFramebuffer(0, 0, 8, 8, 0, 0, 8, 8, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst);
    assertColor(readPixel(gl, 2, 2), [255, 64, 255, 255], "blitFramebuffer");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    noError(gl);
});

Tests.register("WebGL2 integers, samplers, queries, sync", function() {
    var gl = context(2, 8, 8);

    // An unsigned integer texture and uniform
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32UI, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_INT, new Uint32Array([1000]));
    var p = program(gl,
        "#version 300 es\n layout(location = 0) in vec2 pos; layout(location = 1) in ivec2 data; flat out ivec2 d;" +
        "void main() { d = data; gl_Position = vec4(pos, 0.0, 1.0); }",
        "#version 300 es\n precision highp float; precision highp usampler2D;" +
        "uniform usampler2D values; uniform uint add; flat in ivec2 d; out vec4 outColor;" +
        "void main() { uint v = texelFetch(values, ivec2(0), 0).r + add; outColor = vec4(float(v) / 2000.0, float(d.x) / 255.0, 0.0, 1.0); }");
    gl.uniform1ui(gl.getUniformLocation(p, "add"), 1000);
    Assert.equal(gl.getUniform(p, gl.getUniformLocation(p, "add")), 1000, "getUniform");
    quad(gl);
    gl.vertexAttribI4i(1, 128, 0, 0, 0);

    // A sampler overrides the parameters of the texture
    var sampler = gl.createSampler();
    gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    Assert.equal(gl.getSamplerParameter(sampler, gl.TEXTURE_MIN_FILTER), gl.NEAREST);
    gl.bindSampler(0, sampler);

    // An occlusion query and a timer around the draw
    var occlusion = gl.createQuery();
    gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, occlusion);
    Assert.strictEqual(gl.getQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, gl.CURRENT_QUERY), occlusion);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
    noError(gl, "draw");

    // Their results come in another turn of the loop : see the test of the queries
    var sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.finish();
    Assert.equal(gl.getSyncParameter(sync, gl.SYNC_STATUS), gl.UNSIGNALED, "sync");
    Assert.equal(gl.clientWaitSync(sync, 0, 0), gl.TIMEOUT_EXPIRED, "clientWaitSync");
    Assert.strictEqual(gl.isSync(sync), true);
    gl.deleteSync(sync);
    Assert.strictEqual(gl.isSync(sync), false);

    Assert.strictEqual(gl.getQueryParameter(occlusion, gl.QUERY_RESULT_AVAILABLE), false);
    assertColor(readPixel(gl, 2, 2), [255, 128, 0, 255], "integer texture, uniform and attribute");

    Assert.strictEqual(gl.getParameter(gl.SAMPLER_BINDING), sampler, "SAMPLER_BINDING");
    gl.bindSampler(0, null);
    Assert.strictEqual(gl.getParameter(gl.SAMPLER_BINDING), null, "SAMPLER_BINDING");
    gl.deleteSampler(sampler);
    Assert.strictEqual(gl.isSampler(sampler), false);
    noError(gl);
});

Tests.registerAsync("WebGL2 queries and sync : what a query is, results that come in another turn of the loop", function(next) {
    var gl = context(2, 8, 8);
    var sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);

    program(gl,
        "#version 300 es\n layout(location = 0) in vec2 pos; void main() { gl_Position = vec4(pos, 0.0, 1.0); }",
        "#version 300 es\n precision highp float; out vec4 outColor; void main() { outColor = vec4(1.0); }");
    quad(gl);

    // Not a query before it's used
    var occlusion = gl.createQuery();
    Assert.strictEqual(gl.isQuery(occlusion), false, "not a query before it's begun");
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, occlusion);
    Assert.strictEqual(gl.isQuery(occlusion), true, "a query once begun");
    noError(gl, "beginQuery");

    // What is refused changes nothing
    var other = gl.createQuery();
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, other);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "a query already runs");
    gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, other);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "one occlusion query at a time");
    Assert.strictEqual(gl.getQuery(gl.ANY_SAMPLES_PASSED, gl.CURRENT_QUERY), occlusion, "the current query stays");
    Assert.strictEqual(gl.isQuery(other), false, "a query that never began");
    gl.getQueryParameter(occlusion, gl.QUERY_RESULT_AVAILABLE);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "the result of a query that runs");

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.endQuery(gl.ANY_SAMPLES_PASSED);
    Assert.strictEqual(gl.getQuery(gl.ANY_SAMPLES_PASSED, gl.CURRENT_QUERY), null, "ended : not current");
    gl.endQuery(gl.ANY_SAMPLES_PASSED);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "no query runs");

    // It keeps the target it was first used with
    gl.beginQuery(gl.TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN, occlusion);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "a query keeps its target");
    Assert.strictEqual(gl.getQuery(gl.TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN, gl.CURRENT_QUERY), null);

    // A query of another context
    var gl2 = context(2, 8, 8);
    gl2.deleteQuery(occlusion);
    Assert.equal(gl2.getError(), gl2.INVALID_OPERATION, "a query of another context");
    Assert.strictEqual(gl.isQuery(occlusion), true, "still a query of its context");
    Assert.strictEqual(gl2.isQuery(occlusion), false, "not a query of the other");

    // One that runs and is deleted is ended : another one can begin
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, other);
    gl.deleteQuery(other);
    Assert.strictEqual(gl.getQuery(gl.ANY_SAMPLES_PASSED, gl.CURRENT_QUERY), null, "deleted : not current");
    Assert.strictEqual(gl.isQuery(other), false, "deleted");
    other = gl.createQuery();
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, other);
    gl.endQuery(gl.ANY_SAMPLES_PASSED);
    noError(gl, "a query begun after one that was deleted while it ran");
    gl.deleteQuery(other);
    gl.deleteQuery(other);
    noError(gl, "deleted twice");

    var timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    var elapsed = null, first = null, second = null;

    if (timer) {
        elapsed = gl.createQuery();
        gl.beginQuery(timer.TIME_ELAPSED_EXT, elapsed);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        noError(gl, "time elapsed");

        gl.beginQuery(timer.TIMESTAMP_EXT, elapsed);
        Assert.equal(gl.getError(), gl.INVALID_ENUM, "a timestamp isn't begun");
        timer.queryCounterEXT(elapsed, timer.TIMESTAMP_EXT);
        Assert.equal(gl.getError(), gl.INVALID_OPERATION, "a timer isn't a timestamp");

        if (gl.getQuery(timer.TIMESTAMP_EXT, timer.QUERY_COUNTER_BITS_EXT) > 0) {
            first  = gl.createQuery();
            second = gl.createQuery();
            // Nothing between them : the second one is still later
            timer.queryCounterEXT(first, timer.TIMESTAMP_EXT);
            timer.queryCounterEXT(second, timer.TIMESTAMP_EXT);
            Assert.strictEqual(gl.isQuery(first), true, "a counter is a query");
            Assert.strictEqual(gl.getQuery(timer.TIMESTAMP_EXT, gl.CURRENT_QUERY), null, "and never the current one");

            // Nanoseconds JS has exactly : the origin of the driver (1970 for some) is too far for a double
            var now = gl.getParameter(timer.TIMESTAMP_EXT);
            Assert(now > 0 && Number.isSafeInteger(now), "TIMESTAMP_EXT : " + now);
        }

        Assert.strictEqual(gl.getParameter(timer.GPU_DISJOINT_EXT), false, "GPU_DISJOINT_EXT");
        noError(gl, "timer queries");
    }

    // Nothing in the turn of the loop the queries ended in, whatever the GPU did meanwhile
    gl.finish();
    Assert.strictEqual(gl.getQueryParameter(occlusion, gl.QUERY_RESULT_AVAILABLE), false, "not in the same turn");
    Assert.strictEqual(gl.getQueryParameter(occlusion, gl.QUERY_RESULT), 0, "no result yet");
    if (elapsed) {
        Assert.strictEqual(gl.getQueryParameter(elapsed, gl.QUERY_RESULT_AVAILABLE), false, "nor the timer");
    }
    Assert.equal(gl.getSyncParameter(sync, gl.SYNC_STATUS), gl.UNSIGNALED, "nor a sync object");
    Assert.equal(gl.clientWaitSync(sync, 0, 0), gl.TIMEOUT_EXPIRED, "clientWaitSync in the same turn");
    noError(gl, "asking early isn't an error");

    var queries = [occlusion, elapsed, first, second].filter(function(query) { return query; });
    var tries   = 0;

    (function check() {
        var ready = queries.every(function(query) {
            return gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE);
        }) && gl.getSyncParameter(sync, gl.SYNC_STATUS) == gl.SIGNALED;

        if (!ready) {
            Assert(++tries < 400, "the results of the queries never came");
            setTimeout(check, 5);
            return;
        }

        Assert(tries > 0, "the results came in a later turn");
        Assert.equal(gl.clientWaitSync(sync, 0, 0), gl.ALREADY_SIGNALED, "a sync object signaled stays so");
        gl.deleteSync(sync);
        Assert.strictEqual(gl.getQueryParameter(occlusion, gl.QUERY_RESULT), 1, "samples passed : a number, 0 or 1");

        if (elapsed) {
            Assert(gl.getQueryParameter(elapsed, gl.QUERY_RESULT) >= 0, "time elapsed");
        }

        if (first) {
            var before = gl.getQueryParameter(first, gl.QUERY_RESULT);
            var after  = gl.getQueryParameter(second, gl.QUERY_RESULT);

            Assert(Number.isSafeInteger(before) && Number.isSafeInteger(after),
                "timestamps JS has exactly : " + before + ", " + after);
            Assert(before > 0 && after > before, "two timestamps in a row : " + before + ", " + after);
        }

        noError(gl, "results");
        next();
    })();
}, 8000);

Tests.register("WebGL2 transform feedback", function() {
    var gl = context(2, 8, 8);
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, "#version 300 es\n layout(location = 0) in float v; out float doubled;" +
        "void main() { doubled = v * 2.0; gl_Position = vec4(0.0); }"],
     [gl.FRAGMENT_SHADER, "#version 300 es\n precision highp float; out vec4 c; void main() { c = vec4(1.0); }"]
    ].forEach(function(source) {
        var shader = gl.createShader(source[0]);
        gl.shaderSource(shader, source[1]);
        gl.compileShader(shader);
        gl.attachShader(p, shader);
    });
    gl.transformFeedbackVaryings(p, ["doubled"], gl.SEPARATE_ATTRIBS);
    gl.linkProgram(p);
    Assert.strictEqual(gl.getProgramParameter(p, gl.LINK_STATUS), true, gl.getProgramInfoLog(p));
    Assert.equal(gl.getTransformFeedbackVarying(p, 0).name, "doubled");
    gl.useProgram(p);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([1, 2, 3, 4]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0);

    var out = gl.createBuffer();
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, 16, gl.STATIC_READ);
    var tf = gl.createTransformFeedback();
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, 4);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);

    var result = new Float32Array(4);
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
    gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, result);
    Assert.equal(Array.from(result).join(), "2,4,6,8", "transform feedback");
    noError(gl);

    // A draw the buffer has no room for is an error and records nothing : OpenGL records what fits
    function recorded() {
        gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
        gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, result);
        gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
        return Array.from(result).join();
    }

    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, new Float32Array(4), gl.STATIC_READ);
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 3]), gl.STATIC_DRAW);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf);
    gl.enable(gl.RASTERIZER_DISCARD);

    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, 3);
    noError(gl, "three vertices of four");
    gl.drawArrays(gl.POINTS, 0, 2);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "two more vertices than the buffer takes");
    gl.drawElements(gl.POINTS, 1, gl.UNSIGNED_SHORT, 0);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "indices while it records");
    // What overflowed 32 bits when multiplied crashed the driver
    gl.drawArraysInstanced(gl.POINTS, 0, 1 << 16, 1 << 16);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "65536 times 65536 vertices");
    gl.pauseTransformFeedback();
    gl.drawElements(gl.POINTS, 1, gl.UNSIGNED_SHORT, 0);
    noError(gl, "indices while it's paused");
    gl.resumeTransformFeedback();
    gl.drawArrays(gl.POINTS, 3, 1);
    noError(gl, "the last vertex");
    gl.deleteTransformFeedback(tf);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "deleted while it records");
    gl.endTransformFeedback();
    Assert.equal(recorded(), "2,4,6,8", "what was recorded");

    // A part of the buffer : what bindBufferRange() gives
    gl.bindBufferRange(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out, 8, 8);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, 3);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "three vertices in a range of two");
    gl.drawArrays(gl.POINTS, 0, 2);
    noError(gl, "two vertices in a range of two");
    gl.endTransformFeedback();
    Assert.equal(recorded(), "2,4,2,4", "what was recorded in the range");

    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    noError(gl, "after the feedbacks");

    // A level of a texture copied from another level of the same one (the driver divided by zero)
    var levels = gl.createTexture(), reader = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, levels);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 8, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(8 * 8 * 4).fill(200));
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, reader);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, levels, 1);
    Assert.equal(gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE, "a level as a framebuffer");
    gl.copyTexImage2D(gl.TEXTURE_2D, 2, gl.RGBA8, 0, 0, 2, 2, 0);
    noError(gl, "a level copied to the next");
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, levels, 2);
    assertColor(readPixel(gl, 1, 1), [200, 200, 200, 200], "the level that was copied");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    noError(gl, "after the copy");
});

Tests.register("WebGL2 shaders : errors, non square matrices, antialias false", function() {
    var gl = context(2, 8, 8, {antialias: false});
    Assert.strictEqual(gl.getContextAttributes().antialias, false);

    var shader = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(shader, "#version 300 es\n in vec2 pos; void main() { gl_Position = pos; }");
    gl.compileShader(shader);
    Assert.strictEqual(gl.getShaderParameter(shader, gl.COMPILE_STATUS), false, "type error");
    Assert(gl.getShaderInfoLog(shader).length > 0, "a log");

    var p = program(gl,
        "#version 300 es\n layout(location = 0) in vec2 pos; uniform mat2x3 m; out vec3 c;" +
        "void main() { c = m * vec2(1.0, 1.0); gl_Position = vec4(pos, 0.0, 1.0); }",
        "#version 300 es\n precision highp float; in vec3 c; out vec4 o; void main() { o = vec4(c, 1.0); }");
    gl.uniformMatrix2x3fv(gl.getUniformLocation(p, "m"), false, new Float32Array([0.5, 0, 0, 0.5, 0, 1]));
    quad(gl);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    assertColor(readPixel(gl, 2, 2), [255, 0, 255, 255], "mat2x3");

    // Without antialiasing the canvas can be the destination of a blit
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
    var rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 8, 8);
    gl.framebufferRenderbuffer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 1, 1]);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, 8, 8, 0, 0, 8, 8, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    noError(gl, "blit to the canvas");
    assertColor(readPixel(gl, 2, 2), [0, 0, 255, 255], "blit to the canvas");
});

Tests.register("WebGL2 blitFramebuffer into an antialiased canvas", function() {
    var gl = context(2, 16, 16);

    if (PHONE && !gl.getContextAttributes().antialias) {
        // No canvas has samples there
        return;
    }

    Assert.strictEqual(gl.getContextAttributes().antialias, true);
    Assert.equal(gl.getParameter(gl.SAMPLES), 4, "the canvas is multisampled");

    function target(samples, color, size) {
        size = size || 16;
        var fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        var rb = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
        if (samples) {
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, size, size);
        } else {
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, size, size);
        }
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
        Assert.equal(gl.checkFramebufferStatus(gl.FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE, "framebuffer " + samples);
        gl.clearBufferfv(gl.COLOR, 0, color);
        return fb;
    }

    function blit(fb, src, dst, filter, msg) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
        gl.blitFramebuffer(src[0], src[1], src[2], src[3], dst[0], dst[1], dst[2], dst[3],
                           gl.COLOR_BUFFER_BIT, filter || gl.NEAREST);
        noError(gl, msg);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // A texture rendered apart, then copied to the canvas (post-processing)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    blit(target(0, [1, 0, 0, 1]), [0, 0, 16, 16], [0, 0, 16, 16], gl.NEAREST, "single sampled, same size");
    assertColor(readPixel(gl, 4, 4), [255, 0, 0, 255], "single sampled, same size");

    // Scaled, into a part of the canvas : the rest is kept
    blit(target(0, [0, 1, 0, 1]), [0, 0, 16, 16], [0, 0, 8, 8], gl.LINEAR, "single sampled, scaled");
    assertColor(readPixel(gl, 2, 2), [0, 255, 0, 255], "single sampled, scaled");
    assertColor(readPixel(gl, 12, 12), [255, 0, 0, 255], "outside of the blit");

    // Multisampled (the common way to antialias a render target) : resolved into the canvas
    blit(target(4, [0, 0, 1, 1]), [0, 0, 16, 16], [0, 0, 16, 16], gl.NEAREST, "multisampled");
    assertColor(readPixel(gl, 4, 4), [0, 0, 255, 255], "multisampled");

    // Other samples, bigger and scaled down (supersampling), flipped
    blit(target(2, [1, 0, 1, 1]), [0, 0, 16, 16], [0, 0, 16, 16], gl.NEAREST, "2 samples");
    assertColor(readPixel(gl, 4, 4), [255, 0, 255, 255], "2 samples");
    var big = target(4, [0, 0, 0, 1], 64);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 32, 64);
    gl.clearBufferfv(gl.COLOR, 0, [1, 1, 1, 1]);
    gl.disable(gl.SCISSOR_TEST);
    blit(big, [0, 0, 64, 64], [16, 0, 0, 16], gl.LINEAR, "4 samples, scaled down and flipped");
    assertColor(readPixel(gl, 12, 8), [255, 255, 255, 255], "flipped : the white half is on the right");
    assertColor(readPixel(gl, 3, 8), [0, 0, 0, 255], "flipped : the black half is on the left");
    blit(target(4, [0, 0, 1, 1]), [0, 0, 16, 16], [0, 0, 16, 16], gl.NEAREST, "4 samples again");

    // Drawing on the canvas after the blit draws over it
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 4, 4);
    gl.clearColor(1, 1, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);
    assertColor(readPixel(gl, 1, 1), [255, 255, 0, 255], "drawn after the blit");
    assertColor(readPixel(gl, 8, 8), [0, 0, 255, 255], "the blit is kept");

    // The bindings are the ones of the application
    Assert.strictEqual(gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), null, "DRAW_FRAMEBUFFER_BINDING");
    noError(gl, "end");

    // And so is the rest of what it set, which a blit doesn't depend on : here the texture is blended
    // nowhere, culled nowhere, and drawn whatever the masks and the viewport say
    var p = program(gl, "#version 300 es\nvoid main() { gl_Position = vec4(0.0); }",
                    "#version 300 es\nprecision mediump float; out vec4 c; void main() { c = vec4(1.0); }");
    var tex = gl.createTexture(), sampler = gl.createSampler(), vao = gl.createVertexArray();
    var cyan = target(4, [0, 1, 1, 1]);
    gl.useProgram(p);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindSampler(0, sampler);
    gl.activeTexture(gl.TEXTURE3);
    gl.viewport(1, 2, 3, 4);
    // Read back in pixels, set in the units of the canvas
    var viewport = Array.from(gl.getParameter(gl.VIEWPORT)).join(",");
    gl.colorMask(true, false, true, false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ZERO, gl.ZERO);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT_AND_BACK);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.NEVER);
    gl.enable(gl.RASTERIZER_DISCARD);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, cyan);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, 16, 16, 0, 0, 16, 16, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    noError(gl, "blit with the state of an application");

    Assert.strictEqual(gl.getParameter(gl.CURRENT_PROGRAM), p, "CURRENT_PROGRAM");
    Assert.strictEqual(gl.getParameter(gl.VERTEX_ARRAY_BINDING), vao, "VERTEX_ARRAY_BINDING");
    Assert.strictEqual(gl.getParameter(gl.ACTIVE_TEXTURE), gl.TEXTURE3, "ACTIVE_TEXTURE");
    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_2D), tex, "TEXTURE_BINDING_2D of the active unit");
    gl.activeTexture(gl.TEXTURE0);
    Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_2D), tex, "TEXTURE_BINDING_2D of the first unit");
    Assert.strictEqual(gl.getParameter(gl.SAMPLER_BINDING), sampler, "SAMPLER_BINDING");
    Assert.equal(Array.from(gl.getParameter(gl.VIEWPORT)).join(","), viewport, "VIEWPORT");
    Assert.equal(gl.getParameter(gl.COLOR_WRITEMASK).join(","), "true,false,true,false", "COLOR_WRITEMASK");
    ["BLEND", "CULL_FACE", "DEPTH_TEST", "RASTERIZER_DISCARD"].forEach(function(name) {
        Assert.strictEqual(gl.isEnabled(gl[name]), true, name);
    });
    Assert.strictEqual(gl.isEnabled(gl.SCISSOR_TEST), false, "SCISSOR_TEST");

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    assertColor(readPixel(gl, 8, 8), [0, 255, 255, 255], "the blit went through all of it");
    noError(gl, "the state of an application");
});

Tests.register("WebGL texImage2D of a 2D canvas : on the GPU when premultiplied, the same pixels", function() {
    var canvas = new Canvas(16, 16);
    // 16 by 16 pixels whatever the display : the texture a canvas gives has its pixels, not its points
    canvas.setSurfaceSize(16, 16);
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 16, 8);
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(0, 8, 16, 8);

    var gl = context(2, 16, 16);
    var fb = gl.createFramebuffer();

    // The texture as the framebuffer read : row 0 is the first row given
    function upload(premultiply, flip, sub) {
        var tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
        if (sub) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 32, 32, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(32 * 32 * 4));
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
        }
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        noError(gl, "upload " + premultiply + " " + flip + " " + sub);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        return tex;
    }

    var red = [255, 0, 0, 255], blue = [0, 0, 255, 255];

    upload(false, false);
    assertColor(readPixel(gl, 4, 2), red, "read by the CPU : row 0 is the top");
    assertColor(readPixel(gl, 4, 13), blue, "read by the CPU : the bottom");

    upload(false, true);
    assertColor(readPixel(gl, 4, 2), blue, "read by the CPU, UNPACK_FLIP_Y_WEBGL : row 0 is the bottom");
    assertColor(readPixel(gl, 4, 13), red, "read by the CPU, UNPACK_FLIP_Y_WEBGL : the top");

    upload(true, false);
    assertColor(readPixel(gl, 4, 2), red, "GPU : row 0 is the top");
    assertColor(readPixel(gl, 4, 13), blue, "GPU : the bottom");

    upload(true, true);
    assertColor(readPixel(gl, 4, 2), blue, "GPU, UNPACK_FLIP_Y_WEBGL : row 0 is the bottom");
    assertColor(readPixel(gl, 4, 13), red, "GPU, UNPACK_FLIP_Y_WEBGL : the top");

    upload(true, false, true);
    assertColor(readPixel(gl, 2, 2), [0, 0, 0, 0], "GPU, texSubImage2D : around");
    assertColor(readPixel(gl, 12, 10), red, "GPU, texSubImage2D : the top at 8, 8");
    assertColor(readPixel(gl, 12, 20), blue, "GPU, texSubImage2D : the bottom");

    // A canvas gives no more than it has : OpenGL read what was after its pixels
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "64 by 64 of a canvas of 16 by 16");

    // The images of a 3D texture are one under the other in it : two of 16 by 8 here
    var layers = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, layers);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, 16, 8, 3);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, 16, 8, 2, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    noError(gl, "two images of a canvas");
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, layers, 0, 0);
    assertColor(readPixel(gl, 4, 4), red, "the first image : the top of the canvas");
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, layers, 0, 1);
    assertColor(readPixel(gl, 4, 4), blue, "the second : under it");
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, 16, 8, 3, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "three images of a canvas that has two");

    // A part of it : the rows are still the ones of the canvas
    ctx.fillStyle = "#00ff00";
    ctx.fillRect(8, 0, 8, 16);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 8, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    noError(gl, "the left half of a canvas");
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D,
        gl.getParameter(gl.TEXTURE_BINDING_2D), 0);
    assertColor(readPixel(gl, 6, 2), red, "the left half : its top");
    assertColor(readPixel(gl, 6, 13), blue, "the left half : its bottom");

    // From where UNPACK_SKIP_PIXELS and UNPACK_SKIP_ROWS say, and upside down when asked
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 8);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 8, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    noError(gl, "the right half of a canvas");
    assertColor(readPixel(gl, 6, 2), [0, 255, 0, 255], "the right half");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 9, 16, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    Assert.equal(gl.getError(), gl.INVALID_OPERATION, "9 columns from the ninth one of a canvas that has 16");
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 12);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 8, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    noError(gl, "the last rows of a canvas upside down");
    assertColor(readPixel(gl, 6, 2), red, "which are its first ones");
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 16, 8);
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(0, 8, 16, 8);

    // Translucent : premultiplied on the GPU, as the pixels read by the CPU are not
    ctx.clearRect(0, 0, 16, 16);
    ctx.fillStyle = "rgba(255, 0, 0, 0.5)";
    ctx.fillRect(0, 0, 16, 16);
    upload(true, false);
    assertColor(readPixel(gl, 4, 4), [128, 0, 0, 128], "GPU, UNPACK_PREMULTIPLY_ALPHA_WEBGL : premultiplied", 2);
    upload(false, false);
    assertColor(readPixel(gl, 4, 4), [255, 0, 0, 128], "read by the CPU : not premultiplied", 2);

    // The bindings of the application are kept
    Assert.strictEqual(gl.getParameter(gl.FRAMEBUFFER_BINDING), fb, "FRAMEBUFFER_BINDING");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    noError(gl, "end");
});

Tests.registerAsync("WebGL2 a part of an image as a texture : its rows, and no more than it has", function(next) {
    var gl = context(2);

    // 4 by 4, red on the left and green on the right (a BMP of 24 bits : BGR, rows of 12 bytes)
    var bmp = new DataView(new ArrayBuffer(54 + 48));
    bmp.setUint16(0, 0x424D);
    bmp.setUint32(2, 102, true);
    bmp.setUint32(10, 54, true);
    bmp.setUint32(14, 40, true);
    bmp.setInt32(18, 4, true);
    bmp.setInt32(22, 4, true);
    bmp.setUint16(26, 1, true);
    bmp.setUint16(28, 24, true);
    for (var y = 0; y < 4; y++) {
        for (var x = 0; x < 4; x++) {
            bmp.setUint8(54 + y * 12 + x * 3 + (x < 2 ? 2 : 1), 255);
        }
    }

    var img = new Image();

    img.onload = function() {
        var tex = gl.createTexture();
        gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
        gl.bindTexture(gl.TEXTURE_2D, tex);

        // Rows of 2 pixels read every 4 : read one after the other, every other row was green
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, img);
        noError(gl, "the left half of an image");
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        for (var y = 0; y < 4; y++) {
            assertColor(readPixel(gl, 1, y), [255, 0, 0, 255], "row " + y + " of the left half");
        }

        // The driver read what was after the pixels
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, img);
        Assert.equal(gl.getError(), gl.INVALID_OPERATION, "64 by 64 of an image of 4 by 4");

        // From where UNPACK_SKIP_PIXELS and UNPACK_SKIP_ROWS say
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 2);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 3, 0, gl.RGBA, gl.UNSIGNED_BYTE, img);
        noError(gl, "the right half of an image");
        for (var y = 0; y < 3; y++) {
            assertColor(readPixel(gl, 0, y), [0, 255, 0, 255], "row " + y + " of the right half");
        }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, img);
        Assert.equal(gl.getError(), gl.INVALID_OPERATION, "4 rows from the second one of an image that has 4");

        // Whole, the parameters of the rows of an array aren't about it
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 3);
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 3);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        noError(gl, "the whole image");
        Assert.equal(gl.getParameter(gl.UNPACK_SKIP_ROWS), 3, "and they stay what they were");
        assertColor(readPixel(gl, 0, 3), [255, 0, 0, 255], "its left");
        assertColor(readPixel(gl, 3, 0), [0, 255, 0, 255], "its right");

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        next();
    };
    img.onerror = function(ev) {
        throw new Error("Failed to decode the image : " + ev.error);
    };
    img.src = bmp.buffer;
}, 3000);

Tests.registerAsync("WebGL2 the framebuffers bound for reading and drawing stay bound across frames", function(next) {
    var canvas = new Canvas(16, 16);
    document.canvas.add(canvas);
    var gl = canvas.getContext("webgl2");

    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    var rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 16, 16);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
    gl.clearBufferfv(gl.COLOR, 0, [0, 1, 1, 1]);

    // Reading from it, drawing on the canvas
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    var frames = 0;
    requestAnimationFrame(function step() {
        if (++frames < 3) {
            requestAnimationFrame(step);
            return;
        }
        Assert.strictEqual(gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), fb, "READ_FRAMEBUFFER_BINDING");
        Assert.strictEqual(gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), null, "DRAW_FRAMEBUFFER_BINDING");
        assertColor(readPixel(gl, 2, 2), [0, 255, 255, 255], "read from the framebuffer bound");
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        assertColor(readPixel(gl, 2, 2), [255, 0, 0, 255], "the canvas");
        canvas.removeFromParent();
        next();
    });
});

Tests.registerAsync("WebGL2 a canvas resized then drawn once shows that drawing, and keeps the state", function(next) {
    var canvas = new Canvas(32, 32);
    canvas.position = "absolute";
    canvas.left = 0;
    canvas.top = 0;
    document.canvas.add(canvas);
    var gl = canvas.getContext("webgl2");

    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // State of the application that a resize must keep
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    var rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    // A buffer bound for pixels, and rows to skip : about the pixels of the application, not about the
    // drawing buffer nidium makes and reads (the process ended on the resize, and wrote out of the picture)
    var pixels = gl.createBuffer(), packed = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, pixels);
    gl.bufferData(gl.PIXEL_UNPACK_BUFFER, 16, gl.STATIC_DRAW);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packed);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 16, gl.STATIC_READ);
    gl.pixelStorei(gl.PACK_SKIP_ROWS, 8);
    gl.pixelStorei(gl.PACK_SKIP_PIXELS, 8);
    Assert.equal(canvas.toDataURL().substr(0, 22), "data:image/png;base64,", "a picture of the canvas");
    noError(gl, "a picture of the canvas");
    gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
    gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.enable(gl.CULL_FACE);
    gl.frontFace(gl.CW);

    var frames = 0;
    requestAnimationFrame(function step() {
        if (++frames < 3) {
            requestAnimationFrame(step);
            return;
        }

        // In one frame : a new size, then one drawing, nothing after
        canvas.width = 64;
        canvas.height = 48;
        Assert.equal(gl.drawingBufferWidth, 64, "drawingBufferWidth at once");
        Assert.equal(gl.drawingBufferHeight, 48, "drawingBufferHeight at once");
        gl.clearColor(0, 1, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);

        Assert.strictEqual(gl.getParameter(gl.TEXTURE_BINDING_2D), tex, "TEXTURE_BINDING_2D kept");
        Assert.strictEqual(gl.getParameter(gl.RENDERBUFFER_BINDING), rb, "RENDERBUFFER_BINDING kept");
        Assert.strictEqual(gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING), pixels, "PIXEL_UNPACK_BUFFER_BINDING kept");
        gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
        Assert.strictEqual(gl.getParameter(gl.CULL_FACE), true, "CULL_FACE kept");
        Assert.equal(gl.getParameter(gl.FRONT_FACE), gl.CW, "FRONT_FACE kept");
        Assert.deepEqual(Array.from(gl.getParameter(gl.COLOR_CLEAR_VALUE)), [0, 1, 0, 1], "COLOR_CLEAR_VALUE kept");

        // The window, a few frames later
        document.getScreenData();
        setTimeout(function() {
            var screen = document.getScreenData();
            function at(x, y) {
                var i = (y * RATIO * screen.width + x * RATIO) * 4;
                return Array.from(screen.data.slice(i, i + 4));
            }
            try {
                assertColor(readPixel(gl, 60, 44), [0, 255, 0, 255], "readPixels in the new part");
                assertColor(at(10, 10), [0, 255, 0, 255], "on the window, where it was");
                assertColor(at(60, 44), [0, 255, 0, 255], "on the window, in the new part");
            } finally {
                canvas.removeFromParent();
            }
            noError(gl, "end");
            next();
        }, 200);
    });
});

/*
    RASTERIZER_DISCARD is about what the application draws and clears : an application that leaves it
    enabled (around a transform feedback) still has its canvas shown, read and copied. With OpenGL the
    canvas is resolved by a blit, which the driver of NVIDIA doesn't do while it's enabled.
*/
Tests.registerAsync("WebGL2 a canvas is shown, read and copied while RASTERIZER_DISCARD is enabled", function(next) {
    var canvas = new Canvas(32, 32);
    canvas.position = "absolute";
    canvas.left = 0;
    canvas.top = 0;
    document.canvas.add(canvas);
    var gl = canvas.getContext("webgl2");

    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    var frames = 0;
    requestAnimationFrame(function step() {
        if (++frames < 3) {
            requestAnimationFrame(step);
            return;
        }

        gl.clearColor(0, 0, 1, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.RASTERIZER_DISCARD);

        // A clear of the application is discarded, as OpenGL ES 3 says
        gl.clearColor(1, 1, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);

        // Read at once, and as the source of a texture
        var blue = [0, 0, 255, 255];
        assertColor(readPixel(gl, 8, 8), blue, "readPixels of the canvas");

        var tex = gl.createTexture(), fb = gl.createFramebuffer();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 0, 0, 16, 16, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        assertColor(readPixel(gl, 8, 8), blue, "copyTexImage2D of the canvas");

        // Copied into another framebuffer, and back
        var other = gl.createFramebuffer(), rb = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 16, 16);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, other);
        gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
        gl.blitFramebuffer(0, 0, 16, 16, 0, 0, 16, 16, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, other);
        assertColor(readPixel(gl, 8, 8), blue, "blitFramebuffer between two framebuffers");

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        Assert.strictEqual(gl.isEnabled(gl.RASTERIZER_DISCARD), true, "RASTERIZER_DISCARD is still enabled");
        noError(gl, "with RASTERIZER_DISCARD");

        // The window, a few frames later : what was drawn before it was enabled
        document.getScreenData();
        setTimeout(function() {
            var screen = document.getScreenData();
            function at(x, y) {
                var i = (y * RATIO * screen.width + x * RATIO) * 4;
                return Array.from(screen.data.slice(i, i + 4));
            }
            try {
                assertColor(at(10, 10), blue, "on the window");

                // A new drawing buffer is empty, whatever the application discards
                canvas.width = 48;
                assertColor(readPixel(gl, 8, 8), [0, 0, 0, 0], "a new drawing buffer");
                Assert.strictEqual(gl.isEnabled(gl.RASTERIZER_DISCARD), true, "RASTERIZER_DISCARD after a resize");
                noError(gl, "end");
            } finally {
                canvas.removeFromParent();
            }
            next();
        }, 200);
    });
});

/*
    A frame of a video in a texture, without leaving the GPU (D3D11VA, VideoToolbox) or drawn by it from
    its planes (YUV decoded by the CPU). AV/colors-709.mp4 : 320x240, red, green, blue and gray quadrants.
*/
Tests.registerAsync("WebGL texImage2D of a video : its last frame, FLIP_Y, scaled", function(next) {
    if (typeof Video == "undefined") {
        next();
        return;
    }
    var holder = new Canvas(320, 240);
    holder.getContext("2d");
    var video = new Video(holder);
    var gl = context(2, 16, 16);
    var fb = gl.createFramebuffer();
    var done = false;

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    Assert.throws(function() {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    }, "no frame yet");

    function check(flip, w, h) {
        var tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
        if (w) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video);
        } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        }
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        noError(gl, "upload of the frame, flip " + flip);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        return function(x, y, expected, msg) {
            var got = readPixel(gl, x, y);
            for (var i = 0; i < 3; i++) {
                Assert(Math.abs(got[i] - expected[i]) <= 6,
                    msg + " (" + video.decoder + ", flip " + flip + ") at " + x + "x" + y +
                    " : expected " + expected + " but got " + got);
            }
        };
    }

    video.addEventListener("error", function(ev) {
        Assert(false, "Failed to open the video : " + ev.error);
    });
    video.addEventListener("ready", function() {
        video.play();
    });
    video.addEventListener("frame", function() {
        if (done) return;
        done = true;
        try {
            // Row 0 is the top of the picture
            var at = check(false);
            at(80, 60, [255, 0, 0], "red, top left");
            at(240, 60, [0, 255, 0], "green, top right");
            at(80, 180, [0, 0, 255], "blue, bottom left");
            at(240, 180, [128, 128, 128], "gray, bottom right");

            // Row 0 is its bottom
            at = check(true);
            at(80, 60, [0, 0, 255], "blue, now first");
            at(240, 180, [0, 255, 0], "green, now last");

            // In the size of the texture (texSubImage2D of the whole texture)
            at = check(false, 320, 240);
            at(80, 60, [255, 0, 0], "texSubImage2D : red");
        } finally {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            setTimeout(function() {
                video.close();
                next();
            }, 0);
        }
    });

    video.open("AV/colors-709.mp4");
}, 5000);

/*
    A WebGL canvas the application doesn't draw on is composed as unchanged : the frames that run (here a
    timer) don't draw the window again. One that is drawn on at each run is drawn each time.
*/
Tests.registerAsync("WebGL a canvas not drawn on doesn't draw the window again", function(next) {
    var canvas = new Canvas(32, 32);
    canvas.position = "absolute";
    canvas.left = 300;
    canvas.top = 10;
    document.canvas.add(canvas);
    var gl = canvas.getContext("webgl2");
    gl.clearColor(0, 1, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Runs |work| every 20ms, 20 times : the frames run meanwhile, and the ones of them that drew the window
    var measure = function(work, callback) {
        var before = document.getFrameStats(), runs = 0;
        var timer = setInterval(function() {
            work(runs++);
            if (runs == 20) {
                clearInterval(timer);
                setTimeout(function() {
                    var after = document.getFrameStats();
                    callback(after.frames - before.frames, after.drawn - before.drawn);
                }, 100);
            }
        }, 20);
    };
    var done = function(fn) {
        try {
            fn();
        } catch (e) {
            // Reported by the exception (next() would count the test as passed)
            canvas.removeFromParent();
            throw e;
        }
    };

    setTimeout(function() {
        measure(function() {}, function(frames, drawn) {
            done(function() {
                Assert(frames >= 10, "JS that runs has frames run : " + frames);
                // The two buffers of the window
                Assert(drawn <= 3, "nothing visible changed : " + drawn + " of " + frames + " frames drawn");
            });
            measure(function(i) {
                gl.clearColor(i % 2, 1, 0, 1);
                gl.clear(gl.COLOR_BUFFER_BIT);
            }, function(frames, drawn) {
                done(function() {
                    Assert(drawn >= 15, "the canvas is drawn on at each run : " + drawn + " of " + frames + " frames drawn");
                });
                canvas.removeFromParent();
                next();
            });
        });
    }, 200);
}, 5000);
// }}}

// {{{ What only another object refers to
Tests.registerAsync("WebGL2 : what only a framebuffer or an index refers to isn't collected", function(next) {
    var gl = context(2);
    var attached = function(fn) {
        var fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        fn();
        return fbo;
    };
    var withTexture = attached(function() {
        var texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        gl.bindTexture(gl.TEXTURE_2D, null);
    });
    var withRenderbuffers = attached(function() {
        [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT]].forEach(function(what) {
            var renderbuffer = gl.createRenderbuffer();
            gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
            gl.renderbufferStorage(gl.RENDERBUFFER, what[0], 4, 4);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, what[1], gl.RENDERBUFFER, renderbuffer);
        });
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // One buffer per index : the last one only is bound to the target too
    [[1, 0, 0, 1], [0, 1, 0, 1]].forEach(function(color, i) {
        var buffer = gl.createBuffer();
        gl.bindBuffer(gl.UNIFORM_BUFFER, buffer);
        gl.bufferData(gl.UNIFORM_BUFFER, new Float32Array(color), gl.STATIC_DRAW);
        gl.bindBufferBase(gl.UNIFORM_BUFFER, i, buffer);
    });

    var p = program(gl, `#version 300 es
        layout(location = 0) in vec2 pos;
        void main() { gl_Position = vec4(pos, 0.0, 1.0); }`, `#version 300 es
        precision highp float;
        layout(std140) uniform First { vec4 first; };
        layout(std140) uniform Second { vec4 second; };
        out vec4 color;
        void main() { color = first + second; }`);
    gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, "First"), 0);
    gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, "Second"), 1);
    quad(gl);

    // What it records in is its own
    var recorder = gl.createProgram();
    [[gl.VERTEX_SHADER, "#version 300 es\nout float v; void main() { v = 7.0; gl_Position = vec4(0.0); }"],
     [gl.FRAGMENT_SHADER, "#version 300 es\nvoid main() {}"]].forEach(function(source) {
        var shader = gl.createShader(source[0]);
        gl.shaderSource(shader, source[1]);
        gl.compileShader(shader);
        gl.attachShader(recorder, shader);
    });
    gl.transformFeedbackVaryings(recorder, ["v"], gl.SEPARATE_ATTRIBS);
    gl.linkProgram(recorder);
    Assert.strictEqual(gl.getProgramParameter(recorder, gl.LINK_STATUS), true, gl.getProgramInfoLog(recorder));

    var feedback = gl.createTransformFeedback();
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
    (function() {
        var buffer = gl.createBuffer();
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
        gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, 16, gl.STATIC_READ);
        gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
    })();
    noError(gl, "setup");

    // Where a framebuffer is bound, what is deleted is taken out of it
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, withTexture);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, withRenderbuffers);

    collected(gl, function() {
        Assert.equal(gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE, "the texture");
        Assert.equal(gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER), gl.FRAMEBUFFER_COMPLETE, "the renderbuffers");

        gl.useProgram(recorder);
        gl.enable(gl.RASTERIZER_DISCARD);
        gl.beginTransformFeedback(gl.POINTS);
        gl.drawArrays(gl.POINTS, 0, 1);
        gl.endTransformFeedback();
        gl.disable(gl.RASTERIZER_DISCARD);
        noError(gl, "the buffer of the transform feedback");

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.useProgram(p);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        assertColor(readPixel(gl, 8, 8), [255, 255, 0, 255], "the buffers of the uniforms");
        noError(gl);
        next();
    });
}, 20000);
// }}}

})();
