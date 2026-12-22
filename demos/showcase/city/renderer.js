/*
 * Neon Bay: draws a frame.
 *   1. the sun's shadow map (a 4096 square around the car, depth packed in RGBA)
 *   2. the scene mirrored by the ground, for the wet roads (1024 x 512, with mipmaps for the rough parts), rain included
 *   3. the scene: sky (HDRI), ground, buildings and palms, cars (glTF, PBR), sea, glass, rain
 *   4. at night or in the rain, the light of the headlights and lamps scattered by the air (ray marched, half size)
 *   5. bloom (two sizes) from what is over white, then the composite (tone mapping, motion blur, vignette, grain)
 *
 * WebGL 2 (the default): the scene is drawn in half floats with 4x multisampling, in linear light; the composite
 * tone maps it. The shaders stay GLSL ES 1.00 (WebGL 2 runs them), compiled with HDR defined. WebGL 1 (--webgl1, or
 * without WebGL 2): 8 bits targets, each shader tone maps what it draws and keeps the light over white in alpha.
 */
"use strict";

const STRIDE = 40;     // bytes per vertex of the city meshes: position, normal, color, style
// Prefer the local installation. Older checkouts may have shared assets.
// Without them the city starts anyway, plainer: a gradient sky, a car of boxes, untextured materials.
const ASSETS = process.argv.indexOf("--no-assets") == -1 ? (File.statSync("assets")?.isDir ? "assets/" : "../photoreal/assets/") : "no-assets/";   // --no-assets: to try without

class Renderer {
    constructor(parent, w, h) {
        this.canvas = new Canvas(w, h);
        this.canvas.position = "relative";
        this.canvas.left = 0;
        this.canvas.top = 0;
        parent.add(this.canvas);
        // As many pixels as the display has. The blurs and the light in the air are made from the points: the same picture everywhere
        const pixelRatio = window.devicePixelRatio || 1;
        let gl = process.argv.indexOf("--webgl1") == -1 ? this.canvas.getContext("webgl2", { antialias: false, pixelRatio }) : null;
        if (gl && !gl.getExtension("EXT_color_buffer_float")) { console.log("[city] no EXT_color_buffer_float: WebGL 1"); gl = null; }
        this.gl2 = !!gl;
        if (!gl) gl = this.canvas.getContext("webgl", { pixelRatio });
        this.gl = gl;
        console.log("[city] " + (this.gl2 ? "WebGL 2: HDR scene, 4x MSAA" : "WebGL 1"));

        const t0 = Date.now();
        // HDR: the shaders give linear light (finish() of LIGHT_GLSL), the composite tone maps
        // BRIGHT_TAPS: the bloom is a quarter of the points, each of its texels reads all the pixels it stands for
        const D = (this.gl2 ? "#define HDR 1\n" : "") + "#define BRIGHT_TAPS " + Math.max(2, Math.round(gl.drawingBufferWidth / w * 2)) + "\n";
        const P = (vs, fs, name) => GLU.program(gl, D + vs, D + fs, name);
        this.defines = D;
        this.progs = {
            sky: P(SHADERS.skyVS, SHADERS.skyFS, "sky"),
            mesh: P(SHADERS.meshVS, SHADERS.meshFS, "mesh"),
            ground: P(SHADERS.groundVS, SHADERS.groundFS, "ground"),
            sea: P(SHADERS.seaVS, SHADERS.seaFS, "sea"),
            pbr: P(PBR_VS, PBR_FS, "pbr"),
            shadow: P(SHADERS.shadowVS, SHADERS.shadowFS, "shadow"),
            detail: P(SHADERS.detailVS, SHADERS.meshFS, "detail"),
            detailShadow: P(SHADERS.detailShadowVS, SHADERS.shadowFS, "detail shadow"),
            bright: P(SHADERS.quadVS, SHADERS.brightFS, "bright"),
            blur: P(SHADERS.quadVS, SHADERS.blurFS, "blur"),
            composite: P(SHADERS.quadVS, SHADERS.compositeFS, "composite"),
            add: P(SHADERS.quadVS, SHADERS.addFS, "add")
        };
        if (this.gl2) this.progs.volume = P(SHADERS.quadVS, SHADERS.volumeFS, "volume");
        console.log("[city] shaders compiled in " + (Date.now() - t0) + " ms");
        this.quad = GLU.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));

        // Textures (Poly Haven, CC0)
        const T = (p, srgb) => this.texture(ASSETS + "polyhaven/" + p);
        this.tex = {
            asphaltD: T("asphalt_02/asphalt_02_diff_2k.jpg"), asphaltN: T("asphalt_02/asphalt_02_nor_gl_2k.jpg"),
            asphaltARM: T("asphalt_02/asphalt_02_arm_2k.jpg"),
            walkD: T("brushed_concrete/brushed_concrete_diff_2k.jpg"), walkARM: T("brushed_concrete/brushed_concrete_arm_2k.jpg"),
            sandD: T("coast_sand_01/coast_sand_01_diff_2k.jpg"),
            wallD: T("concrete_wall_008/concrete_wall_008_diff_2k.jpg"), wallN: T("concrete_wall_008/concrete_wall_008_nor_gl_2k.jpg"),
            wallARM: T("concrete_wall_008/concrete_wall_008_arm_2k.jpg")
        };
        this.white = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.white);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));

        // The details of the facades, drawn by instancing (without the extension, the walls stay flat)
        // (WebGL 2 has it in its core: the same two functions under the names of the extension)
        const inst = this.gl2 ? { vertexAttribDivisorANGLE: (l, d) => gl.vertexAttribDivisor(l, d),
            drawArraysInstancedANGLE: (m, f, c, n) => gl.drawArraysInstanced(m, f, c, n) } : gl.getExtension("ANGLE_instanced_arrays");
        if (inst) { Details.build(); this.details = new DetailRenderer(gl, inst); this.rain = new RainRenderer(gl, inst, D); }
        else console.log("[city] no ANGLE_instanced_arrays: flat facades");
        this.detailStats = { main: 0, mirror: 0, shadow: 0 };
        // Reused by every frame (no allocation in the loop)
        this.I = M4.identity();
        this.I3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
        this.flipY = M4.scale(1, -1, 1);
        this.mirrorMat = new Float32Array(16);
        this.eyeM = [0, 0, 0];
        this.dm = { p: null, pass: "", paint: null };
        this.drawPrimitive = (prim, mat, m) => this.primitive(prim, mat, m);
        this.wallTex = [["u_wallD", this.tex.wallD], ["u_wallN", this.tex.wallN], ["u_wallARM", this.tex.wallARM]];
        this.groundTex = [["u_asphaltD", this.tex.asphaltD], ["u_asphaltN", this.tex.asphaltN], ["u_asphaltARM", this.tex.asphaltARM],
            ["u_walkD", this.tex.walkD], ["u_walkARM", this.tex.walkARM], ["u_sandD", this.tex.sandD], ["u_reflection", null]];
        this.meshes = {};
        this.addMesh("city", World.city);
        this.addMesh("nature", World.nature);
        const g = [];
        const zs = [-1700, CITY.BEACH, 60, 200, 900];
        for (let k = 0; k < zs.length - 1; k++) {
            const z0 = zs[k], z1 = zs[k + 1], y0 = CITY.groundY(z0), y1 = CITY.groundY(z1);
            g.push(-5000, y0, z0, 5000, y0, z0, -5000, y1, z1, 5000, y0, z0, 5000, y1, z1, -5000, y1, z1);
        }
        this.ground = { buf: GLU.buffer(gl, new Float32Array(g)), count: g.length / 3 };
        this.sea = { buf: GLU.buffer(gl, new Float32Array([-9000, 0, 20, 9000, 0, 20, -9000, 0, 9000, 9000, 0, 20, 9000, 0, 9000, -9000, 0, 9000])), count: 6 };

        this.shadowMap = GLU.target(gl, 4096, 4096, true);
        gl.bindTexture(gl.TEXTURE_2D, this.shadowMap.tex);
        Environment.params(gl, gl.NEAREST, gl.CLAMP_TO_EDGE, gl.CLAMP_TO_EDGE);
        if (this.gl2) this.reflection = GLU.hdrTarget(gl, 1024, 512, { depth: true, mipmaps: true });
        else {
            this.reflection = GLU.target(gl, 1024, 512, true);
            gl.bindTexture(gl.TEXTURE_2D, this.reflection.tex);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        }
        this.resize(w, h);
    }

    texture(path) {
        const gl = this.gl, t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        // Until it's loaded, or if it's missing: a neutral texel for its kind (color, normal, AO/rough/metal)
        const plain = /_nor_gl/.test(path) ? [128, 128, 255, 255] : /_arm/.test(path) ? [255, 200, 0, 255] : [150, 150, 150, 255];
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(plain));
        const img = new Image();
        img.onload = () => {
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
            Environment.params(gl, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.generateMipmap(gl.TEXTURE_2D);
        };
        img.onerror = () => { if (!Renderer.warned) console.log("[city] textures missing (install.bat or sh install.sh): plain materials"); Renderer.warned = true; };
        img.src = path;
        return t;
    }

    addMesh(name, data) {
        this.meshes[name] = { buf: GLU.buffer(this.gl, data), count: data.length / 10 };
    }

    resize(w, h) {
        const gl = this.gl;
        this.canvas.width = w;
        this.canvas.height = h;
        this.w = w; this.h = h;
        this.rw = gl.drawingBufferWidth; this.rh = gl.drawingBufferHeight;
        for (const t of [this.scene, this.bloomA, this.bloomB, this.bloomC, this.bloomD, this.volA, this.volB]) GLU.free(gl, t);
        const bw = Math.max(1, Math.round(w / 4)), bh = Math.max(1, Math.round(h / 4));
        const T = this.gl2 ? (w, h) => GLU.hdrTarget(gl, w, h) : (w, h) => GLU.target(gl, w, h, false);
        this.scene = this.gl2 ? GLU.hdrTarget(gl, this.rw, this.rh, { depthTexture: true, samples: 4 }) : GLU.target(gl, this.rw, this.rh, true);
        this.bloomA = T(bw, bh);
        this.bloomB = T(bw, bh);
        this.bloomC = T(Math.max(1, bw >> 2), Math.max(1, bh >> 2));
        this.bloomD = T(Math.max(1, bw >> 2), Math.max(1, bh >> 2));
        if (this.gl2) {
            // The scattered light: half the size of the canvas
            const vw = Math.max(1, Math.round(w / 2)), vh = Math.max(1, Math.round(h / 2));
            this.volA = T(vw, vh);
            this.volB = T(vw, vh);
        }
    }

    // Uniforms of LIGHT_GLSL; the environment on units 8 to 12, the shadow map on 13
    common(p, env, viewProj, eye) {
        const gl = this.gl, u = p.u;
        gl.useProgram(p.p);
        const e = eye || env.eye;
        if (u.u_sunDir) gl.uniform3f(u.u_sunDir, env.sunDir[0], env.sunDir[1], env.sunDir[2]);
        if (u.u_sunCol) gl.uniform3f(u.u_sunCol, env.sunCol[0], env.sunCol[1], env.sunCol[2]);
        if (u.u_eye) gl.uniform3f(u.u_eye, e[0], e[1], e[2]);
        if (u.u_fogColor) gl.uniform3f(u.u_fogColor, env.fogColor[0], env.fogColor[1], env.fogColor[2]);
        if (u.u_time) gl.uniform1f(u.u_time, env.time);
        if (u.u_night) gl.uniform1f(u.u_night, env.night);
        if (u.u_rain) gl.uniform1f(u.u_rain, env.rain);
        if (u.u_exposure) gl.uniform1f(u.u_exposure, env.exposure);
        if (u.u_fogDensity) gl.uniform1f(u.u_fogDensity, env.fogDensity);
        if (u.u_lightCount) gl.uniform1f(u.u_lightCount, env.lightCount);
        if (u.u_scatter) gl.uniform1f(u.u_scatter, this.gl2 && env.volumeOn ? 0 : 1);
        if (u.u_rows) gl.uniform1f(u.u_rows, CITY.ROWS * CITY.PITCH);
        if (u.u_city) gl.uniform4f(u.u_city, CITY.PITCH, CITY.ROAD, CITY.SIDEWALK, CITY.COLS * CITY.PITCH);
        if (u.u_lightPos) { gl.uniform4fv(u.u_lightPos, env.lightPos); gl.uniform4fv(u.u_lightCol, env.lightCol); gl.uniform4fv(u.u_lightDir, env.lightDir); }
        if (u.u_viewProj) gl.uniformMatrix4fv(u.u_viewProj, false, viewProj || env.viewProj);
        if (u.u_envSrc) env.ibl.bind(p, 8, env.envYaw, env.envGain);
        if (u.u_shadow) {
            gl.activeTexture(gl.TEXTURE13);
            gl.bindTexture(gl.TEXTURE_2D, this.shadowMap.tex);
            gl.uniform1i(u.u_shadow, 13);
            gl.activeTexture(gl.TEXTURE0);
            gl.uniformMatrix4fv(u.u_shadowMat, false, env.shadowMat);
            if (u.u_shadowOn) gl.uniform1f(u.u_shadowOn, env.shadowOn ? 1 : 0);
        }
    }

    bindTextures(p, list, first) {
        const gl = this.gl;
        for (let i = 0; i < list.length; i++) {
            const name = list[i][0];
            if (!p.u[name]) continue;
            gl.activeTexture(gl.TEXTURE0 + first + i);
            gl.bindTexture(gl.TEXTURE_2D, list[i][1]);
            gl.uniform1i(p.u[name], first + i);
        }
        gl.activeTexture(gl.TEXTURE0);
    }

    drawMesh(p, mesh, model) {
        const gl = this.gl, a = p.a;
        gl.uniformMatrix4fv(p.u.u_model, false, model);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
        gl.vertexAttribPointer(a.a_pos, 3, gl.FLOAT, false, STRIDE, 0);
        if (a.a_normal !== undefined) {
            gl.vertexAttribPointer(a.a_normal, 3, gl.FLOAT, false, STRIDE, 12);
            gl.vertexAttribPointer(a.a_color, 3, gl.FLOAT, false, STRIDE, 24);
            gl.vertexAttribPointer(a.a_style, 1, gl.FLOAT, false, STRIDE, 36);
        }
        gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    }

    // The glTF models: pass "opaque", "blend", "mirror" (opaque, in the reflection) or "shadow". An entry can leave
    // a pass with visible: false (out of the view: main passes), reflect: false or shadow: false
    drawModels(p, models, pass) {
        const gl = this.gl, a = p.a, dm = this.dm;
        const mirror = pass == "mirror";
        dm.p = p; dm.pass = mirror ? "opaque" : pass;
        for (let i = 0; i < models.length; i++) {
            const e = models[i];
            if (pass == "shadow" ? e.shadow === false : e.visible === false || (mirror && e.reflect === false)) continue;
            if (p.u.u_lightsOn) gl.uniform1f(p.u.u_lightsOn, e.lights === undefined ? 1 : e.lights);
            dm.paint = e.paint;
            e.model.traverse(e.world, this.drawPrimitive, e.overrides);
        }
        if (a.a_pos !== undefined) gl.disableVertexAttribArray(a.a_pos);
        if (a.a_normal !== undefined) gl.disableVertexAttribArray(a.a_normal);
        if (a.a_tangent !== undefined) gl.disableVertexAttribArray(a.a_tangent);
        if (a.a_uv0 !== undefined) gl.disableVertexAttribArray(a.a_uv0);
        if (a.a_uv1 !== undefined) gl.disableVertexAttribArray(a.a_uv1);
    }

    // One primitive of drawModels() (this.dm: its program, pass and paint)
    primitive(prim, mat, m) {
        const gl = this.gl, dm = this.dm, p = dm.p, a = p.a, pass = dm.pass;
        const blend = mat.transmission > 0 || mat.blend;
        if (pass == "opaque" && blend) return;
        if (pass == "blend" && !blend) return;
        if (pass == "shadow" && mat.transmission > 0) return;
        gl.uniformMatrix4fv(p.u.u_model, false, m);
        if (pass != "shadow") {
            const h0 = this.bindTex(p, mat.baseColorTexture, 0, "u_texBase", "u_trBase"), h1 = this.bindTex(p, mat.metallicRoughnessTexture, 1, "u_texMR", "u_trMR");
            const h2 = this.bindTex(p, mat.normalTexture, 2, "u_texNormal", "u_trNormal"), h3 = this.bindTex(p, mat.occlusionTexture, 3, "u_texAO", "u_trAO");
            const he = this.bindTex(p, mat.emissiveTexture, 4, "u_texEmissive", "u_trEmissive");
            gl.activeTexture(gl.TEXTURE0);
            gl.uniform4f(p.u.u_has, h0, h1, h2, h3);
            gl.uniform1f(p.u.u_hasEmissive, he);
            gl.uniform1f(p.u.u_hasTangent, prim.attributes.TANGENT ? 1 : 0);
            gl.uniform4f(p.u.u_uvSet, mat.baseColorTexture ? mat.baseColorTexture.texCoord : 0, mat.metallicRoughnessTexture ? mat.metallicRoughnessTexture.texCoord : 0,
                mat.normalTexture ? mat.normalTexture.texCoord : 0, mat.occlusionTexture ? mat.occlusionTexture.texCoord : 0);
            gl.uniform1f(p.u.u_aoStrength, mat.occlusionTexture && mat.occlusionTexture.strength !== undefined ? mat.occlusionTexture.strength : 1);
            const bc = dm.paint && mat.paint ? dm.paint : mat.baseColor;
            gl.uniform4f(p.u.u_baseColor, bc[0], bc[1], bc[2], bc[3]);
            gl.uniform3f(p.u.u_mr, mat.metallic, mat.roughness, mat.normalTexture && mat.normalTexture.scale !== undefined ? mat.normalTexture.scale : 1);
            gl.uniform3f(p.u.u_emissive, mat.emissive[0], mat.emissive[1], mat.emissive[2]);
            gl.uniform3f(p.u.u_coat, mat.clearcoat, mat.clearcoatRoughness, mat.transmission);
            this.bindAttr(prim, "POSITION", a.a_pos, 3); this.bindAttr(prim, "NORMAL", a.a_normal, 3); this.bindAttr(prim, "TANGENT", a.a_tangent, 4);
            this.bindAttr(prim, "TEXCOORD_0", a.a_uv0, 2); this.bindAttr(prim, "TEXCOORD_1", a.a_uv1, 2);
        } else this.bindAttr(prim, "POSITION", a.a_pos, 3);
        if (prim.indices) {
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, prim.indices);
            gl.drawElements(gl.TRIANGLES, prim.indexCount, gl.UNSIGNED_SHORT, 0);
        } else gl.drawArrays(gl.TRIANGLES, 0, prim.count);
    }

    bindAttr(prim, name, loc, size) {
        if (loc === undefined) return;
        const gl = this.gl, at = prim.attributes[name];
        if (at) { gl.enableVertexAttribArray(loc); gl.bindBuffer(gl.ARRAY_BUFFER, at.buffer); gl.vertexAttribPointer(loc, at.size, gl.FLOAT, false, 0, 0); }
        else { gl.disableVertexAttribArray(loc); if (size == 4) gl.vertexAttrib4f(loc, 1, 0, 0, 1); else gl.vertexAttrib4f(loc, 0, 0, 1, 0); }
    }

    bindTex(p, info, unit, sampler, tr) {
        const gl = this.gl, ok = info && info.image.tex;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, ok ? info.image.tex : this.white);
        if (p.u[sampler]) gl.uniform1i(p.u[sampler], unit);
        if (p.u[tr]) gl.uniformMatrix3fv(p.u[tr], false, ok && info.transform ? info.transform : this.I3);
        return ok ? 1 : 0;
    }

    quadPass(p) {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
        gl.enableVertexAttribArray(p.a.a_pos);
        gl.vertexAttribPointer(p.a.a_pos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.disableVertexAttribArray(p.a.a_pos);
    }

    drawCity(env, viewProj, eye, objects, mirrored) {
        const gl = this.gl, m = this.progs.mesh;
        this.common(m, env, viewProj, eye);
        this.bindTextures(m, this.wallTex, 0);
        gl.enableVertexAttribArray(m.a.a_pos); gl.enableVertexAttribArray(m.a.a_normal);
        gl.enableVertexAttribArray(m.a.a_color); gl.enableVertexAttribArray(m.a.a_style);
        this.drawMesh(m, this.meshes.city, this.I);
        this.drawMesh(m, this.meshes.nature, this.I);
        for (let i = 0; i < objects.length; i++) this.drawMesh(m, objects[i].mesh, objects[i].model);
        gl.disableVertexAttribArray(m.a.a_pos); gl.disableVertexAttribArray(m.a.a_normal);
        gl.disableVertexAttribArray(m.a.a_color); gl.disableVertexAttribArray(m.a.a_style);
        if (this.details) {
            // Near enough to see the depth: the whole city in the view, less in the (small) reflection
            const d = this.progs.detail;
            this.common(d, env, viewProj, eye);
            this.bindTextures(d, this.wallTex, 0);
            const e = eye || env.eye;
            this.detailStats[mirrored ? "mirror" : "main"] = this.details.draw(d, viewProj || env.viewProj, e[0], e[2], mirrored ? 260 : 900);
        }
        const p = this.progs.pbr;
        this.common(p, env, viewProj, eye);
        this.drawModels(p, env.models, mirrored ? "mirror" : "opaque");
    }

    // The headlights and lamps in the fog and the rain: ray marched at half size over the depth of the scene,
    // blurred, then added to the scene
    volume(env) {
        const gl = this.gl, P = this.progs, V = P.volume, A = this.volA, B = this.volB;
        gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo);
        gl.viewport(0, 0, A.w, A.h);
        this.common(V, env);
        gl.uniformMatrix4fv(V.u.u_invViewProj, false, env.invViewProj);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.scene.depthTex);
        gl.uniform1i(V.u.u_depth, 0);
        gl.uniform1f(V.u.u_volume, env.volume);
        this.quadPass(V);
        // Blurred twice (it's noisy: few steps, jittered)
        gl.useProgram(P.blur.p);
        gl.uniform1i(P.blur.u.u_tex, 0);
        for (let pass = 0; pass < 2; pass++) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, B.fbo);
            gl.uniform2f(P.blur.u.u_step, 1 / A.w, 0);
            gl.bindTexture(gl.TEXTURE_2D, A.tex);
            this.quadPass(P.blur);
            gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo);
            gl.uniform2f(P.blur.u.u_step, 0, 1 / A.h);
            gl.bindTexture(gl.TEXTURE_2D, B.tex);
            this.quadPass(P.blur);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.fbo);
        gl.viewport(0, 0, this.rw, this.rh);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(P.add.p);
        gl.uniform1i(P.add.u.u_tex, 0);
        gl.bindTexture(gl.TEXTURE_2D, A.tex);
        this.quadPass(P.add);
        gl.disable(gl.BLEND);
    }

    /* env: lighting (see main.js), viewProj, invViewProj, eye, models [{model, world}], objects [{mesh, model}] */
    frame(env, objects) {
        const gl = this.gl, P = this.progs;
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(true);
        gl.clearColor(1, 1, 1, 1);

        // 1. Shadows
        if (env.shadowOn) {
            const S = this.shadowMap;
            gl.bindFramebuffer(gl.FRAMEBUFFER, S.fbo);
            gl.viewport(0, 0, S.w, S.h);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LEQUAL);
            const p = P.shadow;
            gl.useProgram(p.p);
            gl.uniformMatrix4fv(p.u.u_viewProj, false, env.shadowMat);
            gl.enableVertexAttribArray(p.a.a_pos);
            this.drawMesh(p, this.meshes.city, this.I);
            this.drawMesh(p, this.meshes.nature, this.I);
            gl.disableVertexAttribArray(p.a.a_pos);
            if (this.details) {
                const d = P.detailShadow;
                gl.useProgram(d.p);
                gl.uniformMatrix4fv(d.u.u_viewProj, false, env.shadowMat);
                this.detailStats.shadow = this.details.draw(d, env.shadowMat, env.eye[0], env.eye[2], 1e9);
                gl.useProgram(p.p);
            }
            gl.enableVertexAttribArray(p.a.a_pos);
            this.drawModels(p, env.models, "shadow");
        }

        // 2. The reflection: the same eye, the world mirrored by y = 0
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.reflection.fbo);
        gl.viewport(0, 0, this.reflection.w, this.reflection.h);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const mirror = M4.multiply(env.viewProj, this.flipY, this.mirrorMat);
        const eyeM = this.eyeM;
        eyeM[0] = env.eye[0]; eyeM[1] = -env.eye[1]; eyeM[2] = env.eye[2];
        gl.disable(gl.DEPTH_TEST);
        this.common(P.sky, env, mirror, eyeM);
        gl.uniformMatrix4fv(P.sky.u.u_invViewProj, false, env.invViewProj);
        gl.uniform1f(P.sky.u.u_mirrored, 1);
        this.quadPass(P.sky);
        gl.enable(gl.DEPTH_TEST);
        this.drawCity(env, mirror, eyeM, objects, true);
        // The rain falls in the puddles too: the drops around the eye, seen by the mirrored eye
        if (this.rain) this.rain.draw(this, env, env.rain, env.camVel, env.wind, mirror, true);
        gl.depthMask(true);
        gl.bindTexture(gl.TEXTURE_2D, this.reflection.tex);
        gl.generateMipmap(gl.TEXTURE_2D);

        // 3. The scene (multisampled in WebGL 2)
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.draw || this.scene.fbo);
        gl.viewport(0, 0, this.rw, this.rh);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        this.common(P.sky, env);
        gl.uniformMatrix4fv(P.sky.u.u_invViewProj, false, env.invViewProj);
        gl.uniform1f(P.sky.u.u_mirrored, 0);
        this.quadPass(P.sky);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);

        const G = P.ground;
        this.common(G, env);
        gl.uniform4fv(G.u.u_cars, env.cars);
        gl.uniform1f(G.u.u_carCount, env.carCount);
        gl.uniform2f(G.u.u_res, this.rw, this.rh);
        this.groundTex[6][1] = this.reflection.tex;
        this.bindTextures(G, this.groundTex, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.ground.buf);
        gl.enableVertexAttribArray(G.a.a_pos);
        gl.vertexAttribPointer(G.a.a_pos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, this.ground.count);
        gl.disableVertexAttribArray(G.a.a_pos);

        this.drawCity(env, env.viewProj, env.eye, objects);

        // Sea and glass, blended (the alpha of the target keeps the bloom of what is under)
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        gl.depthMask(false);
        this.common(P.sea, env);
        gl.uniform1f(P.sea.u.u_level, CITY.WATER);
        gl.uniform3f(P.sea.u.u_beach, CITY.BEACH, CITY.SLOPE, CITY.WATER);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.sea.buf);
        gl.enableVertexAttribArray(P.sea.a.a_pos);
        gl.vertexAttribPointer(P.sea.a.a_pos, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, this.sea.count);
        gl.disableVertexAttribArray(P.sea.a.a_pos);
        this.common(P.pbr, env);
        this.drawModels(P.pbr, env.models, "blend");
        // The rain, over everything but in front of what hides it
        if (this.rain) this.rain.draw(this, env, env.rain, env.camVel, env.wind, env.viewProj, false);
        gl.disable(gl.BLEND);
        gl.depthMask(true);
        gl.disable(gl.DEPTH_TEST);
        if (this.gl2) {
            GLU.resolve(gl, this.scene);
            // 4. The light scattered by the air, added to the scene
            if (env.volumeOn) this.volume(env);
        }

        // 4. Bloom: a quarter of the size, then a sixteenth for the wide halo
        const A = this.bloomA, B = this.bloomB, C = this.bloomC, D = this.bloomD;
        const blur = this.blurFn || (this.blurFn = (src, tmp, steps) => {
            gl.useProgram(P.blur.p);
            gl.uniform1i(P.blur.u.u_tex, 0);
            for (let pass = 0; pass < steps; pass++) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, tmp.fbo);
                gl.viewport(0, 0, tmp.w, tmp.h);
                gl.uniform2f(P.blur.u.u_step, (pass + 1) / src.w, 0);
                gl.bindTexture(gl.TEXTURE_2D, src.tex);
                this.quadPass(P.blur);
                gl.bindFramebuffer(gl.FRAMEBUFFER, src.fbo);
                gl.uniform2f(P.blur.u.u_step, 0, (pass + 1) / src.h);
                gl.bindTexture(gl.TEXTURE_2D, tmp.tex);
                this.quadPass(P.blur);
            }
        });
        gl.activeTexture(gl.TEXTURE0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo);
        gl.viewport(0, 0, A.w, A.h);
        gl.useProgram(P.bright.p);
        gl.uniform1i(P.bright.u.u_tex, 0);
        gl.uniform2f(P.bright.u.u_texel, 1 / this.rw, 1 / this.rh);
        gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
        this.quadPass(P.bright);
        blur(A, B, 2);
        // The wide one from the small one
        gl.bindFramebuffer(gl.FRAMEBUFFER, C.fbo);
        gl.viewport(0, 0, C.w, C.h);
        gl.useProgram(P.blur.p);
        gl.uniform2f(P.blur.u.u_step, 0, 0);
        gl.bindTexture(gl.TEXTURE_2D, A.tex);
        this.quadPass(P.blur);
        blur(C, D, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.rw, this.rh);
        const Q = P.composite;
        gl.useProgram(Q.p);
        gl.uniform1i(Q.u.u_scene, 0);
        gl.uniform1i(Q.u.u_bloom, 1);
        gl.uniform1i(Q.u.u_bloomWide, 2);
        gl.uniform1f(Q.u.u_blur, env.blur);
        gl.uniform1f(Q.u.u_bloomGain, env.bloom);
        gl.uniform1f(Q.u.u_time, env.time % 100);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, C.tex);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, A.tex);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.scene.tex);
        this.quadPass(Q);
    }
}
