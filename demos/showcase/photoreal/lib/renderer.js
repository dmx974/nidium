/*
 * Photoreal: the renderer. A frame:
 *
 *   shadows (sun: 4 cascades in a 2D array, spot: one map)  ->  prepass (depth, view normals)  ->  SSAO
 *   ->  opaque and masked meshes, sky  ->  transmissive and blended meshes (on a copy of the opaque scene)
 *   ->  volumetric light  ->  TAA  ->  depth of field  ->  bloom  ->  tone mapping and grading (to the canvas)
 *
 * Scene: renderer.add(model) where a model comes from Model.fromGLTF() or Model.fromPrimitive(); lights in
 * renderer.lights; the sun, environment, fog and post settings in renderer.settings.
 */

import { Context, GL, LOC, halton, FULLSCREEN_VS } from "./gl.js";
import { m4, v3, box } from "./math.js";
import { MESH_VS, MESH_FS, SKY_VS, SKY_FS } from "./shaders.js";
import * as POST from "./post.js";
import { Clusters } from "./clusters.js";

// --------------------------------------------------------------------------------------------- materials

let materialIds = 0;

export class Material {
    constructor(o = {}) {
        this.id = ++materialIds;
        Object.assign(this, {
            name: "", baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.5, emissive: [0, 0, 0], normalScale: 1,
            occlusionStrength: 1, alphaMode: "OPAQUE", alphaCutoff: 0.5, doubleSided: false, ior: 1.5,
            baseMap: null, normalMap: null, mrMap: null, occlusionMap: null, emissiveMap: null,
            uvSets: [0, 0, 0, 0], emissiveUV: 0, uvTransform: null, triplanar: 0,
            clearcoat: null, sheen: null, transmission: null, volume: null, specular: null, iridescence: null, dispersion: 0,
            unlit: false, wet: null, castShadow: true, planar: 0,
            afterTAA: false,    // drawn after the temporal filter (fast thin particles: rain), without jitter nor history
        }, o);
    }

    defines() {
        const d = {};
        if (this.baseMap) d.BASE_MAP = 1;
        if (this.normalMap) d.NORMAL_MAP = 1;
        if (this.mrMap) d.MR_MAP = 1;
        if (this.occlusionMap) d.OCCLUSION_MAP = 1;
        if (this.emissiveMap) d.EMISSIVE_MAP = 1;
        if (this.alphaMode === "MASK") d.ALPHA_MASK = 1;
        if (this.alphaMode === "BLEND") d.ALPHA_BLEND = 1;
        if (this.doubleSided) d.DOUBLE_SIDED = 1;
        if (this.uvTransform) d.UV_TRANSFORM = 1;
        if (this.triplanar) d.TRIPLANAR = 1;
        if (this.clearcoat && this.clearcoat.factor > 0) d.CLEARCOAT = 1;
        if (this.sheen) d.SHEEN = 1;
        if (this.transmission && this.transmission.factor > 0) d.TRANSMISSION = 1;
        if (this.volume && d.TRANSMISSION) d.VOLUME = 1;
        if (this.specular) d.SPECULAR_EXT = 1;
        if (this.iridescence && this.iridescence.factor > 0) d.IRIDESCENCE = 1;
        if (this.unlit) d.UNLIT = 1;
        if (this.wet) d.WET = 1;
        if (this.planar) d.PLANAR = 1;
        if (this.rain) d.RAIN = 1;
        return d;
    }

    get transmissive() { return !!(this.transmission && this.transmission.factor > 0) || this.alphaMode === "BLEND"; }

    apply(p, ctx) {
        p.set("uBaseColor", this.baseColor).set("uMetallic", this.metallic).set("uRoughness", this.roughness)
            .set("uEmissive", this.emissive).set("uNormalScale", this.normalScale).set("uOcclusionStrength", this.occlusionStrength)
            .set("uAlphaCutoff", this.alphaCutoff).set("uIor", this.ior).set("uUVSets", this.uvSets).set("uEmissiveUV", this.emissiveUV)
            .set("uTriplanarScale", this.triplanar || 1);
        if (this.baseMap) p.set("uBaseMap", this.baseMap);
        if (this.normalMap) p.set("uNormalMap", this.normalMap);
        if (this.mrMap) p.set("uMRMap", this.mrMap);
        if (this.occlusionMap) p.set("uOcclusionMap", this.occlusionMap);
        if (this.emissiveMap) p.set("uEmissiveMap", this.emissiveMap);
        if (this.uvTransform) p.set("uUVT", this.uvTransform);
        const cc = this.clearcoat;
        if (cc) {
            p.set("uClearcoat", cc.factor).set("uClearcoatRoughness", cc.roughness)
                .set("uClearcoatMap", cc.map).set("uClearcoatRoughnessMap", cc.roughnessMap).set("uClearcoatNormalMap", cc.normalMap)
                .set("uClearcoatMaps", [cc.map ? 1 : 0, cc.roughnessMap ? 1 : 0, cc.normalMap ? 1 : 0]);
        }
        const sh = this.sheen;
        if (sh) {
            p.set("uSheenColor", sh.color).set("uSheenRoughness", sh.roughness).set("uSheenColorMap", sh.colorMap)
                .set("uSheenRoughnessMap", sh.roughnessMap).set("uSheenMaps", [sh.colorMap ? 1 : 0, sh.roughnessMap ? 1 : 0]);
        }
        const tr = this.transmission;
        if (tr) {
            p.set("uTransmission", tr.factor).set("uTransmissionMap", tr.map).set("uHasTransmissionMap", tr.map ? 1 : 0)
                .set("uDispersion", this.dispersion || 0);
            const vol = this.volume || {};
            p.set("uThickness", vol.thickness || 0).set("uAttenuationColor", vol.attenuationColor || [1, 1, 1])
                .set("uAttenuationDistance", vol.attenuationDistance === undefined || vol.attenuationDistance === Infinity ? 1e9 : vol.attenuationDistance);
        }
        const sp = this.specular;
        if (sp) {
            p.set("uSpecular", sp.factor).set("uSpecularColor", sp.color).set("uSpecularMap", sp.map).set("uSpecularColorMap", sp.colorMap)
                .set("uSpecularMaps", [sp.map ? 1 : 0, sp.colorMap ? 1 : 0]);
        }
        const ir = this.iridescence;
        if (ir) {
            p.set("uIridescence", ir.factor).set("uIridescenceIor", ir.ior).set("uIridescenceThickness", [ir.thicknessMin, ir.thickness])
                .set("uIridescenceThicknessMap", ir.thicknessMap).set("uHasIridescenceThicknessMap", ir.thicknessMap ? 1 : 0);
        }
        if (this.wet) p.set("uWetness", this.wet.wetness).set("uRain", this.wet.rain);
        if (this.planar) p.set("uPlanarStrength", this.planar);
        if (this.rain) p.set("uRainBox", this.rain);
    }
}

// --------------------------------------------------------------------------------------------- meshes

// The GPU buffers of a primitive
export class Geometry {
    constructor(ctx, prim) {
        const gl = ctx.gl;
        this.ctx = ctx;
        this.vao = gl.createVertexArray();
        gl.bindVertexArray(this.vao);
        this.buffers = [];
        this.attribs = [];
        const bind = (name, data, size) => {
            const b = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, b);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(LOC[name]);
            gl.vertexAttribPointer(LOC[name], size, gl.FLOAT, false, 0, 0);
            this.buffers.push(b);
            this.attribs.push([LOC[name], b, size]);
        };
        const a = prim.attributes;
        bind("aPosition", a.POSITION, 3);
        if (a.NORMAL) bind("aNormal", a.NORMAL, 3);
        if (a.TANGENT) bind("aTangent", a.TANGENT, 4); else gl.vertexAttrib4f(LOC.aTangent, 1, 0, 0, 1);
        if (a.TEXCOORD_0) bind("aUV0", a.TEXCOORD_0, 2);
        if (a.TEXCOORD_1) bind("aUV1", a.TEXCOORD_1, 2);
        if (a.COLOR_0) bind("aColor", a.COLOR_0, a.COLOR_0.components || 4);
        this.hasColor = !!a.COLOR_0;
        const ib = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, prim.indices, gl.STATIC_DRAW);
        this.buffers.push(ib);
        this.indexBuffer = ib;
        this.count = prim.indices.length;
        this.indexType = prim.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
        this.mode = prim.mode;
        this.box = prim.box;
        this.instances = 0;
        gl.bindVertexArray(null);
    }

    // Another geometry on the same vertices (nothing is uploaded), for another set of instances
    share() {
        const gl = this.ctx.gl, g = Object.create(Geometry.prototype);
        Object.assign(g, { ctx: this.ctx, count: this.count, indexType: this.indexType, mode: this.mode, box: this.box, hasColor: this.hasColor,
            attribs: this.attribs, indexBuffer: this.indexBuffer, buffers: [], instances: 0 });
        g.vao = gl.createVertexArray();
        gl.bindVertexArray(g.vao);
        for (const [loc, buf, size] of this.attribs) {
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
        gl.bindVertexArray(null);
        return g;
    }

    // Instances: a Float32Array of 4x4 matrices (16 floats each), and optionally 4 floats each (emissive tint)
    setInstances(matrices, data) {
        const gl = this.ctx.gl;
        gl.bindVertexArray(this.vao);
        if (!this.instanceBuffer) {
            this.instanceBuffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
            for (let i = 0; i < 4; i++) {
                const l = LOC.aInstance0 + i;
                gl.enableVertexAttribArray(l);
                gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 64, i * 16);
                gl.vertexAttribDivisor(l, 1);
            }
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, matrices, gl.STATIC_DRAW);
        this.instances = matrices.length / 16;
        if (data) {
            if (!this.dataBuffer) {
                this.dataBuffer = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, this.dataBuffer);
                gl.enableVertexAttribArray(LOC.aInstanceData);
                gl.vertexAttribPointer(LOC.aInstanceData, 4, gl.FLOAT, false, 16, 0);
                gl.vertexAttribDivisor(LOC.aInstanceData, 1);
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, this.dataBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            this.instanceData = true;
        }
        gl.bindVertexArray(null);
    }

    draw() {
        const gl = this.ctx.gl;
        gl.bindVertexArray(this.vao);
        if (this.instances) gl.drawElementsInstanced(this.mode, this.count, this.indexType, 0, this.instances);
        else gl.drawElements(this.mode, this.count, this.indexType, 0);
        this.ctx.stats.drawCalls++;
        this.ctx.stats.triangles += this.count / 3 * Math.max(1, this.instances);
    }
}

/*
 * A model: draw items (a geometry, a material, a matrix relative to the model) under one transform.
 * model.matrix is the transform; model.visible; model.castShadow; model.wind ([dx, dz, strength, height])
 */
export class Model {
    constructor(name = "") {
        this.name = name;
        this.items = [];
        this.matrix = m4.identity();
        this.visible = true;
        this.castShadow = true;
        this.wind = null;
        this.instanceBox = null;
    }

    add(geometry, material, local = m4.identity()) {
        const item = { geometry, material, local, world: m4.identity(), normal: new Float32Array(9), programs: {}, model: this };
        this.items.push(item);
        return item;
    }

    static fromPrimitive(ctx, prim, material, local) {
        const m = new Model();
        m.add(new Geometry(ctx, prim), material, local);
        return m;
    }

    /*
     * From the result of loadGLTF(). Options: srgb (true), textures (a cache shared between models), variant.
     */
    static fromGLTF(ctx, gltf, options = {}) {
        const model = new Model(gltf.path);
        const texCache = new Map();
        const texture = (ref) => {
            if (!ref) return null;
            if (texCache.has(ref.index)) return texCache.get(ref.index);
            const t = gltf.textures[ref.index];
            const im = t && gltf.images[t.source];
            let tex = null;
            if (im && im.image) {
                const wrap = (w) => (w === 33071 ? ctx.gl.CLAMP_TO_EDGE : w === 33648 ? ctx.gl.MIRRORED_REPEAT : ctx.gl.REPEAT);
                tex = ctx.texture({ image: im.image, srgb: !!t.srgb, wrapS: wrap(t.wrapS), wrapT: wrap(t.wrapT) });
            }
            texCache.set(ref.index, tex);
            return tex;
        };
        // The KHR_texture_transform of each map (7 mat3, see uUVT), or null when none has one
        const uvTransforms = (refs) => {
            if (!refs.some((r) => r && r.transform)) return null;
            const out = new Float32Array(63);
            refs.forEach((ref, i) => {
                const t = ref && ref.transform ? ref.transform : { offset: [0, 0], rotation: 0, scale: [1, 1] };
                const c = Math.cos(t.rotation), s = Math.sin(t.rotation);
                // mat3 column major: T * R * S
                out.set([c * t.scale[0], -s * t.scale[0], 0, s * t.scale[1], c * t.scale[1], 0, t.offset[0], t.offset[1], 1], i * 9);
            });
            return out;
        };
        const materials = gltf.materials.map((m) => {
            const mat = new Material({
                name: m.name, baseColor: m.baseColorFactor, metallic: m.metallicFactor, roughness: m.roughnessFactor,
                emissive: m.emissiveFactor.map((c) => c * m.emissiveStrength), alphaMode: m.alphaMode, alphaCutoff: m.alphaCutoff,
                doubleSided: m.doubleSided, ior: m.ior, dispersion: m.dispersion, unlit: m.unlit,
                baseMap: texture(m.baseColorTexture), normalMap: texture(m.normalTexture), mrMap: texture(m.metallicRoughnessTexture),
                occlusionMap: texture(m.occlusionTexture), emissiveMap: texture(m.emissiveTexture),
                normalScale: m.normalTexture && m.normalTexture.scale !== undefined ? m.normalTexture.scale : 1,
                occlusionStrength: m.occlusionTexture && m.occlusionTexture.strength !== undefined ? m.occlusionTexture.strength : 1,
                uvSets: [m.baseColorTexture, m.normalTexture, m.metallicRoughnessTexture, m.occlusionTexture].map((r) => (r ? r.texCoord : 0)),
                emissiveUV: m.emissiveTexture ? m.emissiveTexture.texCoord : 0,
                uvTransform: uvTransforms([m.baseColorTexture, m.normalTexture, m.metallicRoughnessTexture, m.occlusionTexture, m.emissiveTexture,
                    (m.clearcoat && (m.clearcoat.texture || m.clearcoat.normalTexture)) || (m.sheen && m.sheen.colorTexture) || (m.transmission && m.transmission.texture) || (m.specular && m.specular.texture),
                    m.iridescence && m.iridescence.thicknessTexture]),
            });
            if (m.clearcoat) mat.clearcoat = { factor: m.clearcoat.factor, roughness: m.clearcoat.roughness, map: texture(m.clearcoat.texture), roughnessMap: texture(m.clearcoat.roughnessTexture), normalMap: texture(m.clearcoat.normalTexture) };
            if (m.sheen) mat.sheen = { color: m.sheen.color, roughness: m.sheen.roughness, colorMap: texture(m.sheen.colorTexture), roughnessMap: texture(m.sheen.roughnessTexture) };
            if (m.transmission) mat.transmission = { factor: m.transmission.factor, map: texture(m.transmission.texture) };
            if (m.volume) mat.volume = { thickness: m.volume.thickness, attenuationColor: m.volume.attenuationColor, attenuationDistance: m.volume.attenuationDistance };
            if (m.specular) mat.specular = { factor: m.specular.factor, color: m.specular.color, map: texture(m.specular.texture), colorMap: texture(m.specular.colorTexture) };
            if (m.iridescence) mat.iridescence = Object.assign({}, m.iridescence, { thicknessMap: texture(m.iridescence.thicknessTexture) });
            return mat;
        });
        const fallback = new Material({ name: "default" });
        model.materials = materials;
        model.variants = gltf.variants;
        const geometries = new Map();
        const walk = (i) => {
            const n = gltf.nodes[i];
            if (n.mesh !== undefined) {
                gltf.meshes[n.mesh].primitives.forEach((p, pi) => {
                    if (p.mode !== 4) return;
                    const key = n.mesh + ":" + pi;
                    if (!geometries.has(key)) geometries.set(key, new Geometry(ctx, p));
                    const item = model.add(geometries.get(key), materials[p.material] || fallback, n.world);
                    item.defaultMaterial = item.material;
                    item.variantMappings = p.variants;
                    item.nodeName = n.name;
                });
            }
            for (const c of n.children) walk(c);
        };
        for (const i of gltf.scenes[gltf.scene].nodes) walk(i);
        model.box = gltf.box;
        model.triangles = gltf.triangles;
        return model;
    }

    // Another model drawing the same geometries and materials (nothing is uploaded again); filter(item) keeps some
    clone(filter) {
        const m = new Model(this.name);
        for (const it of this.items) {
            if (filter && !filter(it)) continue;
            const c = m.add(it.geometry, it.material, it.local);
            c.defaultMaterial = it.defaultMaterial;
            c.variantMappings = it.variantMappings;
            c.nodeName = it.nodeName;
        }
        Object.assign(m, { materials: this.materials, variants: this.variants, box: this.box, triangles: this.triangles, castShadow: this.castShadow });
        return m;
    }

    // KHR_materials_variants: the materials of a variant (by name or index, null for the default ones)
    setVariant(v) {
        const index = typeof v === "string" ? this.variants.indexOf(v) : v;
        for (const it of this.items) {
            let mat = it.defaultMaterial;
            if (index !== null && index >= 0 && it.variantMappings) {
                const mp = it.variantMappings.find((m) => m.variants.includes(index));
                if (mp) mat = this.materials[mp.material];
            }
            if (mat !== it.material) { it.material = mat; it.programs = {}; }
        }
    }

    // The box in world space (of its instances if it has some)
    worldBox() {
        let b = null;
        for (const it of this.items) {
            const inst = it.geometry.instances && this.instanceBox;
            const ib = box.transform(inst ? this.instanceBox : it.geometry.box, inst ? this.matrix : m4.multiply(this.matrix, it.local));
            b = b ? box.union(b, ib) : ib;
        }
        return b;
    }
}

// --------------------------------------------------------------------------------------------- camera

export class Camera {
    constructor() {
        this.position = [0, 1.6, 5];
        this.target = [0, 1, 0];
        this.up = [0, 1, 0];
        this.fov = 45 * Math.PI / 180;
        this.near = 0.05;
        this.far = 500;
        this.focus = 5;          // meters
        this.aperture = 0;       // pixels of blur at infinity (0: no depth of field)
    }
}

// --------------------------------------------------------------------------------------------- renderer

const DEFAULTS = {
    exposure: 0, tonemap: 0, contrast: 1.0, saturation: 1.0, whiteBalance: [1, 1, 1], vignette: 0.25, aberration: 0.3,
    grain: 0.012, lift: [0, 0, 0], gain: [1, 1, 1],
    bloom: 0.04, bloomRadius: 1.0,
    taa: true, ssao: true, ssaoRadius: 0.5, ssaoIntensity: 1.0, specularOcclusion: 1,
    envIntensity: 1, envRotation: 0, skyBlur: 0, skyIntensity: 1, solidBackground: null,
    sun: true, sunDirection: null, sunColor: null, sunAngle: 0.0093, shadows: true, shadowDistance: 40,
    shadowSize: 2048, shadowSoftness: 2.0, shadowBias: 0.0003,
    fog: 0, fogColor: [0.5, 0.6, 0.7], fogHeight: 0, fogFalloff: 0.05,
    volumetric: 0, volumetricAnisotropy: 0.6, volumetricAmbient: 0.3, volumetricNoise: [0, 0, 0.15, 0], volumetricDistance: 80,
    debugView: 0, scale: 1,
};

export class Renderer {
    constructor(gl, options = {}) {
        this.ctx = new Context(gl);
        this.gl = gl;
        this.settings = Object.assign({}, DEFAULTS, options);
        this.models = [];
        this.smallLights = [];  // { position, color, intensity, range, radius }: clustered, no shadow (settings.clustered)
        this.clusters = null;
        this.lights = [];       // { type: "point"|"spot", position, direction, color, intensity (candela), range, radius, inner, outer (radians), castShadow }
        this.env = null;
        this.camera = new Camera();
        this.frame = 0;
        this.time = 0;
        this.prevViewProj = null;
        this.width = this.height = 0;
        this.timings = {};
        this.listeners = {};
    }

    add(model) { this.models.push(model); return model; }
    remove(model) { const i = this.models.indexOf(model); if (i >= 0) this.models.splice(i, 1); }

    // A simple event hook (camera cuts, interactions), for the sound
    on(name, fn) { (this.listeners[name] || (this.listeners[name] = [])).push(fn); }
    emit(name, data) { for (const fn of this.listeners[name] || []) fn(data); }

    // The size of the picture in pixels, and how many of them a point of the display has: the scene has all of them,
    // the occlusion, the volume, the depth of field, the reflection and the bloom are sized in points, so that they
    // are as wide on every display and cost the same
    resize(w, h, ratio = 1) {
        w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
        if (w === this.width && h === this.height && ratio === this.ratio) return;
        this.width = w; this.height = h; this.ratio = ratio;
        const pw = this.pointWidth = Math.max(1, Math.round(w / ratio)), ph = this.pointHeight = Math.max(1, Math.round(h / ratio));
        const ctx = this.ctx, gl = this.gl;
        ctx.width = w; ctx.height = h;
        for (const t of [this.hdr, this.post, this.prepass, this.aoTarget, this.aoBlur, this.sceneCopy, this.taaA, this.taaB, this.volTarget,
            this.dofPrep, this.dofBlur, this.dofOut, this.points, this.reflect, ...(this.bloomChain || [])]) ctx.deleteTarget(t);
        if (this.depthTex) gl.deleteTexture(this.depthTex.tex);

        // The depth, shared by the prepass and the main pass, sampled by SSAO, TAA and the depth of field
        const dt = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, dt);
        gl.texStorage2D(gl.TEXTURE_2D, 1, GL.DEPTH_COMPONENT32F, w, h);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        this.depthTex = { tex: dt, target: gl.TEXTURE_2D };
        const withDepth = (t) => {
            gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, dt, 0);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            return t;
        };
        this.hdr = withDepth(ctx.target({ width: w, height: h, colors: [GL.RGBA16F], depth: false, name: "hdr" }));
        this.prepass = withDepth(ctx.target({ width: w, height: h, colors: [GL.RGBA16F], depth: false, name: "prepass" }));
        this.aoTarget = ctx.target({ width: pw, height: ph, colors: [GL.RG16F], depth: false });
        this.aoBlur = ctx.target({ width: pw, height: ph, colors: [GL.RG16F], depth: false });
        this.sceneCopy = ctx.target({ width: w, height: h, colors: [GL.RGBA16F], depth: false, mipmaps: true });
        this.taaA = ctx.target({ width: w, height: h, colors: [GL.RGBA16F], depth: false });
        this.taaB = ctx.target({ width: w, height: h, colors: [GL.RGBA16F], depth: false });
        this.post = ctx.target({ width: w, height: h, colors: [GL.RGBA16F], depth: false });
        const hw = Math.max(1, pw >> 1), hh = Math.max(1, ph >> 1);
        this.volTarget = ctx.target({ width: hw, height: hh, colors: [GL.RGBA16F], depth: false });
        this.dofPrep = ctx.target({ width: hw, height: hh, colors: [GL.RGBA16F], depth: false });
        this.dofBlur = ctx.target({ width: hw, height: hh, colors: [GL.RGBA16F], depth: false });
        this.dofOut = ctx.target({ width: w, height: h, colors: [GL.RGBA16F], depth: false });
        this.reflect = ctx.target({ width: hw, height: hh, colors: [GL.RGBA16F], depth: GL.DEPTH_COMPONENT24, mipmaps: true, name: "reflection" });
        // (the picture at one pixel per point, what the bloom starts from)
        this.points = pw !== w || ph !== h ? ctx.target({ width: pw, height: ph, colors: [GL.RGBA16F], depth: false }) : null;
        this.bloomChain = [];
        for (let i = 1, bw = pw, bh = ph; i <= 7 && bw > 8 && bh > 8; i++) {
            bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
            this.bloomChain.push(ctx.target({ width: bw, height: bh, colors: [GL.R11F_G11F_B10F], depth: false }));
        }
        this.historyValid = false;
    }

    // --------------------------------------------------------------------- shadows

    _ensureShadowMaps() {
        const gl = this.gl, s = this.settings.shadowSize;
        if (this.shadowArray && this.shadowArray.size === s) return;
        if (this.shadowArray) { gl.deleteTexture(this.shadowArray.tex); this.shadowFBs.forEach((f) => gl.deleteFramebuffer(f)); }
        const tex = gl.createTexture();
        gl.bindTexture(GL.TEXTURE_2D_ARRAY, tex);
        gl.texStorage3D(GL.TEXTURE_2D_ARRAY, 1, GL.DEPTH_COMPONENT32F, s, s, 4);
        gl.texParameteri(GL.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(GL.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(GL.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(GL.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(GL.TEXTURE_2D_ARRAY, GL.TEXTURE_COMPARE_MODE, GL.COMPARE_REF_TO_TEXTURE);
        gl.texParameteri(GL.TEXTURE_2D_ARRAY, GL.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
        this.shadowArray = { tex, target: GL.TEXTURE_2D_ARRAY, size: s };
        this.shadowFBs = [];
        for (let i = 0; i < 4; i++) {
            const fb = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
            gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, tex, 0, i);
            gl.drawBuffers([gl.NONE]);
            gl.readBuffer(gl.NONE);
            this.shadowFBs.push(fb);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    _ensureSpotShadow(size = 2048) {
        const gl = this.gl;
        if (this.spotShadow) return;
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, GL.DEPTH_COMPONENT32F, size, size);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, GL.TEXTURE_COMPARE_MODE, GL.COMPARE_REF_TO_TEXTURE);
        gl.texParameteri(gl.TEXTURE_2D, GL.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
        gl.drawBuffers([gl.NONE]);
        gl.readBuffer(gl.NONE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.spotShadow = { tex, target: gl.TEXTURE_2D, size, fb };
    }

    // The 4 cascades of the sun: stable (bounding spheres, snapped to the texels)
    _cascades(view, sunDir) {
        const s = this.settings, cam = this.camera;
        const far = Math.min(s.shadowDistance, cam.far), near = cam.near;
        const splits = [];
        for (let i = 1; i <= 4; i++) {
            const lin = near + (far - near) * i / 4, log = near * Math.pow(far / near, i / 4);
            splits.push(0.8 * log + 0.2 * lin);
        }
        const invView = m4.invert(view);
        const aspect = this.width / this.height, th = Math.tan(cam.fov / 2);
        const sceneBox = this._sceneBox;
        const matrices = [], scales = [];
        let prev = near;
        for (let c = 0; c < 4; c++) {
            const zn = prev, zf = splits[c];
            prev = zf;
            // Bounding sphere of the slice, in view space then world
            const corners = [];
            for (const z of [zn, zf]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) corners.push(m4.transformPoint(invView, [sx * z * th * aspect, sy * z * th, -z]));
            const center = corners.reduce((a, p) => v3.add(a, p), [0, 0, 0]).map((x) => x / 8);
            let radius = 0;
            for (const p of corners) radius = Math.max(radius, v3.len(v3.sub(p, center)));
            radius = Math.ceil(radius * 16) / 16;
            const size = this.settings.shadowSize, texel = 2 * radius / size;
            // Light view, centered then snapped
            const up = Math.abs(sunDir[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0];
            let lv = m4.lookAt([0, 0, 0], v3.scale(sunDir, -1), up);
            const cl = m4.transformPoint(lv, center);
            cl[0] = Math.floor(cl[0] / texel) * texel; cl[1] = Math.floor(cl[1] / texel) * texel;
            // Depth range: the casters of the whole scene along the light
            let zmin = cl[2] - radius, zmax = cl[2] + radius;
            if (sceneBox) {
                const lb = box.transform(sceneBox, lv);
                zmin = Math.min(zmin, lb[0][2]); zmax = Math.max(zmax, lb[1][2]);
            }
            const proj = m4.ortho(cl[0] - radius, cl[0] + radius, cl[1] - radius, cl[1] + radius, -zmax - 1, -zmin + 1);
            matrices.push(m4.multiply(proj, lv));
            scales.push(texel);
        }
        return { matrices, splits, scales };
    }

    // --------------------------------------------------------------------- drawing

    _program(item, pass) {
        // The features of the scene (not of the material) that the main pass compiles in
        const s = this.settings;
        const scene = pass === "main" ? (s.clustered ? "c" : "") + (s.sunCookie ? "k" : "") : "";
        let p = item.programs[pass + scene];
        if (p) return p;
        const d = Object.assign(item.material.defines(), pass === "shadow" ? { SHADOW: 1 } : pass === "prepass" ? { PREPASS: 1 } : {});
        if (scene.includes("c")) d.CLUSTERED = 1;
        if (scene.includes("k")) d.COOKIE = 1;
        if (pass !== "main") {
            // Only what changes the coverage and the normals
            for (const k of ["EMISSIVE_MAP", "OCCLUSION_MAP", "CLEARCOAT", "SHEEN", "TRANSMISSION", "VOLUME", "SPECULAR_EXT", "IRIDESCENCE", "ALPHA_BLEND", "UNLIT"]) delete d[k];
            if (pass === "shadow") for (const k of ["NORMAL_MAP", "MR_MAP", "WET"]) delete d[k];
        }
        if (item.geometry.instances) d.INSTANCED = 1;
        if (item.geometry.instanceData) d.INSTANCE_DATA = 1;
        if (item.model.wind) d.WIND = 1;
        if (item.geometry.hasColor) d.VERTEX_COLOR = 1;
        p = item.programs[pass + scene] = this.ctx.program(MESH_VS, MESH_FS, d);
        return p;
    }

    _visibleItems(viewProj, filter) {
        const out = [];
        const planes = frustumPlanes(viewProj);
        for (const m of this.models) {
            if (!m.visible) continue;
            for (const it of m.items) {
                if (filter && !filter(it)) continue;
                m4.multiply(m.matrix, it.local, it.world);
                if (it.material.rain) { it.worldCenter = [0, 0, 0]; out.push(it); continue; }
                const ib = it.instanceBox || m.instanceBox;
                const b = box.transform(it.geometry.instances && ib ? ib : it.geometry.box, it.geometry.instances && ib ? m.matrix : it.world);
                if (!boxInFrustum(planes, b)) continue;
                it.worldCenter = box.center(b);
                out.push(it);
            }
        }
        return out;
    }

    _draw(items, pass, globals) {
        const gl = this.gl;
        let current = null;
        // Sorted by program, then by material
        items.sort((a, b) => (this._program(a, pass) === this._program(b, pass) ? a.material.id - b.material.id : this._program(a, pass).id - this._program(b, pass).id));
        let lastMat = null;
        for (const it of items) {
            const p = this._program(it, pass);
            if (p !== current) {
                p.use();
                for (const k in globals) p.set(k, globals[k]);
                current = p;
                lastMat = null;
            }
            if (it.material !== lastMat) {
                it.material.apply(p, this.ctx);
                lastMat = it.material;
                const ds = it.material.doubleSided || pass === "shadow";
                if (ds) gl.disable(gl.CULL_FACE); else gl.enable(gl.CULL_FACE);
            }
            p.set("uModel", it.world);
            if (!it.geometry.instances) p.set("uNormalMatrix", m4.normalMatrix(it.world));
            if (it.model.wind) p.set("uWind", it.model.wind);
            it.geometry.draw();
        }
    }

    // --------------------------------------------------------------------- frame

    // settings.gpuTiming: the GPU time of some passes (EXT_disjoint_timer_query_webgl2), in this.gpuTimings (ms, smoothed)
    _gpuTimer(name, begin) {
        if (!this.settings.gpuTiming) return;
        const gl = this.ctx.gl;
        if (this._timerExt === undefined) this._timerExt = gl.getExtension("EXT_disjoint_timer_query_webgl2") || null;
        const ext = this._timerExt;
        if (!ext) return;
        if (!this.gpuTimings) { this.gpuTimings = {}; this._queries = []; this._freeQueries = []; }
        if (begin) {
            const q = this._freeQueries.pop() || gl.createQuery();
            gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
            this._queries.push({ name, q });
        } else {
            gl.endQuery(ext.TIME_ELAPSED_EXT);
        }
    }
    _pollGpuTimers() {
        if (!this._queries || !this._queries.length) return;
        const gl = this.ctx.gl, disjoint = gl.getParameter(this._timerExt.GPU_DISJOINT_EXT);
        while (this._queries.length) {
            const { name, q } = this._queries[0];
            if (!gl.getQueryParameter(q, 0x8867 /* QUERY_RESULT_AVAILABLE */)) break;
            const ms = gl.getQueryParameter(q, 0x8866 /* QUERY_RESULT */) / 1e6;
            this._queries.shift();
            this._freeQueries.push(q);
            if (disjoint) continue;
            const old = this.gpuTimings[name];
            this.gpuTimings[name] = old === undefined ? ms : old + (ms - old) * 0.05;
        }
    }

    render(dt) {
        this._pollGpuTimers();
        const gl = this.gl, ctx = this.ctx, s = this.settings, cam = this.camera;
        const W = this.width, H = this.height;
        if (!W || !this.env) return;
        this.time += dt;
        this.frame++;
        ctx.stats.drawCalls = 0;
        ctx.stats.triangles = 0;
        const T = this.timings, tStart = performance.now();

        // Camera, with the jitter of the TAA
        const aspect = W / H;
        const view = m4.lookAt(cam.position, cam.target, cam.up);
        const projBase = m4.perspective(cam.fov, aspect, cam.near, cam.far);
        const proj = m4.copy(projBase);
        let jitter = [0, 0];
        if (s.taa) {
            const k = (this.frame % 16) + 1;
            jitter = [(halton(k, 2) - 0.5) * 2 / W, (halton(k, 3) - 0.5) * 2 / H];
            proj[8] += jitter[0]; proj[9] += jitter[1];
        }
        const viewProj = m4.multiply(proj, view);
        const viewProjBase = m4.multiply(projBase, view);
        const invProj = m4.invert(proj);

        // The box of everything (for the depth range of the shadows)
        let sb = null;
        for (const m of this.models) if (m.visible && m.castShadow) { const b = m.worldBox(); sb = sb ? box.union(sb, b) : b; }
        this._sceneBox = sb;

        // The sun
        const sunDir = v3.norm(s.sunDirection || this.env.sun.direction);
        const sunColor = s.sun ? (s.sunColor || this.env.sun.color.map((c) => c * s.envIntensity)) : [0, 0, 0];

        // Shadows (the maps always exist: the samplers of the shaders need a texture)
        this._ensureShadowMaps();
        this._ensureSpotShadow();
        let cascades = null;
        if (s.sun && s.shadows) {
            this._ensureShadowMaps();
            cascades = this._cascades(view, sunDir);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LESS);
            gl.depthMask(true);
            gl.colorMask(false, false, false, false);
            gl.enable(gl.POLYGON_OFFSET_FILL);
            gl.polygonOffset(1.5, 2.0);
            // shadowStagger: the two far cascades are drawn on alternate frames (they keep the matrix they were drawn with)
            const sunKey = sunDir.map((v) => v.toFixed(4)).join();
            const all = !s.shadowStagger || !this._cascadeKeep || this._cascadeSun !== sunKey;
            if (all) this._cascadeKeep = cascades.matrices.slice();
            this._cascadeSun = sunKey;
            for (let c = 0; c < 4; c++) {
                if (!all && c >= 2 && (this.frame & 1) !== c - 2) {
                    cascades.matrices[c] = this._cascadeKeep[c];
                    continue;
                }
                this._cascadeKeep[c] = cascades.matrices[c];
                gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFBs[c]);
                gl.viewport(0, 0, s.shadowSize, s.shadowSize);
                gl.clear(gl.DEPTH_BUFFER_BIT);
                const items = this._visibleItems(cascades.matrices[c], (it) => it.model.castShadow && it.material.castShadow && !it.material.transmissive && !(c >= (it.model.shadowCascades || 4)));
                this._draw(items, "shadow", { uViewProj: cascades.matrices[c], uView: view, uTime: this.time });
            }
            gl.disable(gl.POLYGON_OFFSET_FILL);
            gl.colorMask(true, true, true, true);
        }
        // The shadow of a spot light
        const spot = this.lights.find((l) => l.type === "spot" && l.castShadow);
        let spotMatrix = null;
        if (spot) {
            this._ensureSpotShadow();
            const dir = v3.norm(spot.direction);
            const sv = m4.lookAt(spot.position, v3.add(spot.position, dir), Math.abs(dir[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0]);
            const sp = m4.perspective(Math.min(spot.outer * 2 + 0.1, 3.0), 1, spot.near || 0.05, spot.range || 50);
            spotMatrix = m4.multiply(sp, sv);
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.spotShadow.fb);
            gl.viewport(0, 0, this.spotShadow.size, this.spotShadow.size);
            gl.enable(gl.DEPTH_TEST);
            gl.depthMask(true);
            gl.colorMask(false, false, false, false);
            gl.enable(gl.POLYGON_OFFSET_FILL);
            gl.polygonOffset(2.0, 4.0);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            this._draw(this._visibleItems(spotMatrix, (it) => it.model.castShadow && it.material.castShadow && !it.material.transmissive), "shadow", { uViewProj: spotMatrix, uView: sv, uTime: this.time });
            gl.disable(gl.POLYGON_OFFSET_FILL);
            gl.colorMask(true, true, true, true);
        }
        T.shadows = performance.now() - tStart;

        // Prepass
        const visible = this._visibleItems(viewProj);
        const opaque = visible.filter((it) => !it.material.transmissive);
        const late = visible.filter((it) => it.material.transmissive && it.material.afterTAA && s.taa);
        const transparent = visible.filter((it) => it.material.transmissive && !late.includes(it));
        ctx.bind(this.prepass);
        gl.clearColor(0, 0, 1, 1);
        gl.clearDepth(1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        this._draw(opaque, "prepass", { uViewProj: viewProj, uView: view, uTime: this.time });

        // SSAO
        const texel = [1 / W, 1 / H], PW = this.pointWidth, PH = this.pointHeight, pointTexel = [1 / PW, 1 / PH];
        let ssaoTex = null;
        if (s.ssao) {
            ctx.pass(POST.SSAO_FS, this.aoTarget, {
                uDepth: this.depthTex, uInvProj: invProj, uNormals: this.prepass.colors[0], uRadius: s.ssaoRadius,
                uIntensity: s.ssaoIntensity, uProjScale: PH / (2 * Math.tan(cam.fov / 2)), uFrame: this.frame % 64, uTexel: pointTexel,
            });
            ctx.pass(POST.SSAO_BLUR_FS, this.aoBlur, { uAO: this.aoTarget.colors[0], uDir: [1 / PW, 0] });
            ctx.pass(POST.SSAO_BLUR_FS, this.aoTarget, { uAO: this.aoBlur.colors[0], uDir: [0, 1 / PH] });
            ssaoTex = this.aoTarget.colors[0];
        }

        // Main pass
        // The 16 lights that matter most here: the shadow casting spot, then the brightest seen from the camera
        let lights = this.lights.filter((l) => (l.intensity === undefined ? 1 : l.intensity) > 0);
        if (lights.length > 16) {
            const score = (l) => (l === spot ? Infinity : (l.intensity || 1) * Math.max(...(l.color || [1, 1, 1])) / Math.max(1, v3.dist2(l.position, cam.position)));
            lights = lights.map((l) => [score(l), l]).sort((a, b) => b[0] - a[0]).slice(0, 16).map((e) => e[1]);
        }
        const lp = [], lc = [], ld = [], lk = [];
        for (const l of lights) {
            const c = l.color || [1, 1, 1], i = l.intensity === undefined ? 1 : l.intensity;
            lp.push(...l.position, l.type === "spot" ? 1 : 0);
            lc.push(c[0] * i, c[1] * i, c[2] * i, l.range || 0);
            ld.push(...(l.direction ? v3.norm(l.direction) : [0, -1, 0]), l.radius || 0.02);
            lk.push(Math.cos(l.inner || 0.3), Math.cos(l.outer || 0.5), l === spot ? 1 : 0, l.diffuse ? (l.halo === false ? 2 : 1) : 0);
        }
        while (lp.length < 64) { lp.push(0, 0, 0, 0); lc.push(0, 0, 0, 0); ld.push(0, -1, 0, 0); lk.push(1, 1, 0, 0); }
        const fogOn = s.fog > 0;
        const globals = {
            uViewProj: viewProj, uView: view, uTime: this.time, uCameraPos: cam.position, uViewport: [W, H], uRatio: this.ratio,
            uSpecularEnv: this.env.specular, uIrradiance: this.env.irradiance, uBRDF: this.env.lut, uEnvLevels: this.env.specularLevels,
            uEnvIntensity: s.envIntensity, uEnvRotation: s.envRotation,
            uSunDir: sunDir, uSunColor: sunColor, uSunAngle: s.sunAngle,
            uShadowMap: this.shadowArray, uShadowMatrix: cascades ? flat(cascades.matrices) : new Float32Array(64),
            uCascadeSplits: cascades ? cascades.splits : [0, 0, 0, 0],
            uShadowParams: [1 / s.shadowSize, s.shadowSoftness, s.shadowBias, cascades ? 1 : 0],
            uCascadeScale: cascades ? cascades.scales : [1, 1, 1, 1],
            uLightCount: lights.length, uLightPos: lp, uLightColor: lc, uLightDir: ld, uLightCone: lk,
            uSpotShadowMap: this.spotShadow || null, uSpotShadowMatrix: spotMatrix || m4.identity(), uSpotShadowParams: [1 / 2048, spot ? spot.softness || 2 : 1],
            uSSAO: ssaoTex, uHasSSAO: ssaoTex ? 1 : 0,
            uFog: fogOn ? [...s.fogColor, s.fog] : [0, 0, 0, 0], uFogHeight: [s.fogHeight, s.fogFalloff],
            uSpecularOcclusion: s.specularOcclusion, uDebugView: s.debugView,
            uScanLine: s.scanLine || [0, 0, 0, 0], uScanColor: s.scanColor || [0.2, 0.9, 1.0],
            uClusterOn: 0,
        };
        // The small lights, binned in clusters
        if (s.clustered && this.smallLights.length) {
            const tc = performance.now();
            if (!this.clusters) this.clusters = new Clusters(ctx);
            Object.assign(globals, this.clusters.update(this.smallLights, view, projBase, cam.near, Math.min(cam.far, s.clusterFar || 150)));
            T.clusters = performance.now() - tc;
        }
        // The sun through a textured rectangle (stained glass)
        const cookie = s.sunCookie ? (() => {
            const c = s.sunCookie, u2 = v3.dot(c.u, c.u), w2 = v3.dot(c.v, c.v);
            return { uCookie: c.texture, uCookieOrigin: c.origin, uCookieU: v3.scale(c.u, 1 / u2), uCookieV: v3.scale(c.v, 1 / w2), uCookieN: v3.norm(v3.cross(c.u, c.v)) };
        })() : null;
        if (cookie) Object.assign(globals, cookie);
        const drawSky = (vp, eye) => {
            gl.disable(gl.CULL_FACE);
            const sky = ctx.program(SKY_VS, SKY_FS).use();
            sky.set("uInvViewProj", m4.invert(vp)).set("uEnv", this.env.env).set("uCameraPos", eye)
                .set("uEnvRotation", s.envRotation).set("uEnvIntensity", s.envIntensity).set("uBlur", s.skyBlur)
                .set("uFog", fogOn ? [...s.fogColor, s.fog] : [0, 0, 0, 0]).set("uSunDir", sunDir).set("uSunColor", sunColor)
                .set("uSkyIntensity", s.skyIntensity).set("uSolid", s.solidBackground ? 1 : 0).set("uBackground", s.solidBackground || [0, 0, 0]);
            ctx.fullscreen();
        };

        // Planar reflection (a polished floor, a wet street): the scene mirrored by the plane y = h, at half the
        // resolution, clipped by the plane (oblique near plane), with mipmaps for the rough surfaces
        globals.uPlanar = null;
        if (opaque.some((it) => it.material.planar)) {
            const h = s.planeHeight || 0;
            const M = m4.identity();
            M[5] = -1; M[13] = 2 * h;
            const rview = m4.multiply(view, M);
            // The oblique near plane tilts the far plane too: push it far away first, so nothing is lost
            const rproj = m4.copy(proj);
            {
                const n = cam.near, f = cam.far * 50;
                rproj[10] = -(f + n) / (f - n);
                rproj[14] = -2 * f * n / (f - n);
            }
            // The plane in the view space of the mirrored camera, keeping what is above it
            // (in the mirrored world, what is kept is under the plane, on the far side from the camera)
            const nV = m4.transformDir(view, [0, -1, 0]), pV = m4.transformPoint(view, [0, h, 0]);
            obliqueNearPlane(rproj, [nV[0], nV[1], nV[2], -v3.dot(nV, pV)]);
            const rvp = m4.multiply(rproj, rview);
            const items = this._visibleItems(m4.multiply(proj, rview), (it) => !it.material.planar && !it.material.transmissive);
            ctx.bind(this.reflect);
            gl.clearColor(0, 0, 0, 1);
            gl.clearDepth(1);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LEQUAL);
            gl.depthMask(true);
            gl.frontFace(gl.CW);
            const eye = [cam.position[0], 2 * h - cam.position[1], cam.position[2]];
            this._draw(items, "main", Object.assign({}, globals, { uViewProj: rvp, uView: rview, uHasSSAO: 0, uClusterOn: 0, uCameraPos: eye, uViewport: [this.reflect.width, this.reflect.height], uRatio: 1 }));
            gl.depthMask(false);
            drawSky(rvp, eye);
            gl.frontFace(gl.CCW);
            gl.bindTexture(gl.TEXTURE_2D, this.reflect.colors[0].tex);
            gl.generateMipmap(gl.TEXTURE_2D);
            globals.uPlanar = this.reflect.colors[0];
        }

        ctx.bind(this.hdr);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(false);
        this._gpuTimer("main", true);
        this._draw(opaque, "main", globals);
        this._gpuTimer("main", false);

        // Sky
        drawSky(m4.multiply(proj, view), cam.position);

        // Transmission and blending: on a copy of the opaque scene
        if (transparent.length) {
            ctx.pass(POST.COPY_FS, this.sceneCopy, { uSource: this.hdr.colors[0] });
            gl.bindTexture(gl.TEXTURE_2D, this.sceneCopy.colors[0].tex);
            gl.generateMipmap(gl.TEXTURE_2D);
            ctx.bind(this.hdr);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LEQUAL);
            gl.depthMask(true);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            transparent.sort((a, b) => v3.len(v3.sub(b.worldCenter, cam.position)) - v3.len(v3.sub(a.worldCenter, cam.position)));
            const g2 = Object.assign({ uSceneColor: this.sceneCopy.colors[0], uSceneLevels: this.sceneCopy.colors[0].levels }, globals);
            // One at a time, in order (no sort by program)
            for (const it of transparent) this._draw([it], "main", g2);
            gl.disable(gl.BLEND);
        }
        gl.depthMask(true);
        T.scene = performance.now() - tStart;

        let color = this.hdr.colors[0];

        // Volumetric light
        if (s.volumetric > 0) {
            ctx.pass(POST.VOLUMETRIC_FS, this.volTarget, {
                uDepth: this.depthTex, uInvProj: invProj, uInvView: m4.invert(view), uCameraPos: cam.position,
                uShadowMap: this.shadowArray, uShadowMatrix: globals.uShadowMatrix, uCascadeSplits: globals.uCascadeSplits, uSunShadow: cascades ? 1 : 0,
                uLightCount: lights.length, uLightPos: lp, uLightColor: lc, uLightDir: ld, uLightCone: lk, uLightScatter: s.volumetricLights === undefined ? 1 : s.volumetricLights,
                uHasCookie: cookie ? 1 : 0, ...(cookie || {}),
                uSunDir: sunDir, uSunColor: sunColor, uAmbient: (s.volumetricAmbientColor || this.env.sun.color.map(() => 1)).map((c) => c * s.volumetricAmbient),
                uDensity: s.volumetric, uFogHeight: [s.fogHeight, s.fogFalloff], uAnisotropy: s.volumetricAnisotropy, uFrame: this.frame % 64,
                uMaxDistance: s.volumetricDistance, uNoise: [this.time * s.volumetricNoise[0], this.time * s.volumetricNoise[1], s.volumetricNoise[2], s.volumetricNoise[3]],
            });
            ctx.pass(POST.VOLUMETRIC_APPLY_FS, this.post, { uScene: color, uVolume: this.volTarget.colors[0], uVolumeTexel: [1 / this.volTarget.width, 1 / this.volTarget.height] });
            color = this.post.colors[0];
        }

        // TAA
        if (s.taa) {
            const [dst, src] = this.frame % 2 ? [this.taaA, this.taaB] : [this.taaB, this.taaA];
            const reproject = this.prevViewProj ? m4.multiply(this.prevViewProj, m4.invert(viewProjBase)) : m4.identity();
            ctx.pass(POST.TAA_FS, dst, {
                uCurrent: color, uHistory: src.colors[0], uDepth: this.depthTex, uReproject: reproject, uTexel: texel,
                uBlend: s.taaBlend || 0.9, uReset: this.historyValid && !this.cut ? 0 : 1, uJitter: [jitter[0] / 2, jitter[1] / 2], uRatio: this.ratio,
            });
            color = dst.colors[0];
            this.historyValid = true;
            this.cut = false;
            // What moves too fast for the history (rain): drawn on the filtered image, tested against the depth
            if (late.length) {
                ctx.pass(POST.COPY_FS, this.hdr, { uSource: color });
                ctx.bind(this.hdr);
                gl.enable(gl.DEPTH_TEST);
                gl.depthFunc(gl.LEQUAL);
                gl.depthMask(false);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                const g3 = Object.assign({}, globals, { uViewProj: viewProjBase, uSceneColor: this.sceneCopy.colors[0], uSceneLevels: this.sceneCopy.colors[0].levels });
                for (const it of late) this._draw([it], "main", g3);
                gl.disable(gl.BLEND);
                gl.depthMask(true);
                color = this.hdr.colors[0];
            }
        }
        this.prevViewProj = viewProjBase;

        // Depth of field
        if (cam.aperture > 0) {
            const half = [1 / this.dofPrep.width, 1 / this.dofPrep.height];
            const maxCoC = 24;
            ctx.pass(POST.DOF_PREPARE_FS, this.dofPrep, { uScene: color, uDepth: this.depthTex, uClip: [cam.near, cam.far], uFocus: cam.focus, uAperture: cam.aperture, uMaxCoC: maxCoC * 2, uTexel: pointTexel });
            ctx.pass(POST.DOF_BLUR_FS, this.dofBlur, { uPrepared: this.dofPrep.colors[0], uTexel: half, uMaxCoC: maxCoC });
            ctx.pass(POST.DOF_APPLY_FS, this.dofOut, { uScene: color, uBlurred: this.dofBlur.colors[0] });
            color = this.dofOut.colors[0];
        }

        // Bloom
        let bloomTex = ctx.black;
        if (s.bloom > 0 && this.bloomChain.length) {
            let src = color;
            if (this.points) {
                ctx.pass(POST.POINT_FS, this.points, { uSource: color, uTexel: pointTexel });
                src = this.points.colors[0];
            }
            this.bloomChain.forEach((t, i) => {
                const sw = i ? this.bloomChain[i - 1].width : PW, sh = i ? this.bloomChain[i - 1].height : PH;
                ctx.pass(POST.BLOOM_DOWN_FS, t, { uSource: src, uTexel: [1 / sw, 1 / sh], uFirst: i === 0 ? 1 : 0 });
                src = t.colors[0];
            });
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            for (let i = this.bloomChain.length - 1; i > 0; i--) {
                const from = this.bloomChain[i], to = this.bloomChain[i - 1];
                const p = ctx.program(FULLSCREEN_VS, POST.BLOOM_UP_FS);
                ctx.bind(to);
                p.use().set("uSource", from.colors[0]).set("uTexel", [1 / from.width, 1 / from.height]).set("uRadius", s.bloomRadius);
                gl.enable(gl.BLEND);
                ctx.fullscreen();
            }
            gl.disable(gl.BLEND);
            bloomTex = this.bloomChain[0].colors[0];
        }

        // To the canvas
        ctx.pass(POST.FINAL_FS, null, {
            uScene: color, uBloom: bloomTex, uBloomStrength: s.bloom, uExposure: s.exposure, uTonemap: s.tonemap,
            uContrast: s.contrast, uSaturation: s.saturation, uWhiteBalance: s.whiteBalance, uVignette: s.vignette,
            uAberration: s.aberration, uGrain: s.grain, uRatio: this.ratio, uTime: this.time, uLift: s.lift, uGain: s.gain,
            uSharpen: s.taa ? (s.sharpen === undefined ? 0.2 : s.sharpen) : 0,
        });
        T.total = performance.now() - tStart;
        this.stats = { drawCalls: ctx.stats.drawCalls, triangles: ctx.stats.triangles, visible: visible.length };
    }

    // A camera cut: the history of the TAA is dropped, and the listeners are told
    cutCamera(name) {
        this.cut = true;
        this.emit("cut", { name, time: this.time });
    }
}


// Lengyel's oblique near plane: the near plane of the projection becomes the plane c (view space, ax + by + cz + d >= 0 kept)
function obliqueNearPlane(p, c) {
    const q = [(Math.sign(c[0]) + p[8]) / p[0], (Math.sign(c[1]) + p[9]) / p[5], -1, (1 + p[10]) / p[14]];
    const k = 2 / (c[0] * q[0] + c[1] * q[1] + c[2] * q[2] + c[3] * q[3]);
    p[2] = c[0] * k; p[6] = c[1] * k; p[10] = c[2] * k + 1; p[14] = c[3] * k;
}

function flat(ms) {
    const out = new Float32Array(ms.length * 16);
    ms.forEach((m, i) => out.set(m, i * 16));
    return out;
}

function frustumPlanes(m) {
    const p = [];
    const row = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]];
    const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
    for (const [a, s] of [[r0, 1], [r0, -1], [r1, 1], [r1, -1], [r2, 1], [r2, -1]]) {
        const pl = [r3[0] + s * a[0], r3[1] + s * a[1], r3[2] + s * a[2], r3[3] + s * a[3]];
        const l = Math.hypot(pl[0], pl[1], pl[2]);
        p.push(pl.map((x) => x / l));
    }
    return p;
}

function boxInFrustum(planes, b) {
    for (const pl of planes) {
        const x = pl[0] > 0 ? b[1][0] : b[0][0], y = pl[1] > 0 ? b[1][1] : b[0][1], z = pl[2] > 0 ? b[1][2] : b[0][2];
        if (pl[0] * x + pl[1] * y + pl[2] * z + pl[3] < 0) return false;
    }
    return true;
}
