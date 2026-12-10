/*
 * Photoreal: glTF 2.0 loader (.gltf with its .bin and images, or .glb).
 *
 * loadGLTF(path) resolves to { scenes, scene, nodes, meshes, materials, textures, images, variants, extensionsUsed }
 * with the data on the CPU: the renderer uploads it. Each primitive has its attributes as typed arrays
 * (POSITION, NORMAL, TANGENT, TEXCOORD_0, TEXCOORD_1, COLOR_0), its indices (Uint16Array or Uint32Array), its
 * material index and its box. Tangents are computed when a normal map needs them and the file has none.
 *
 * Materials: metallic-roughness, plus KHR_materials_emissive_strength, clearcoat, sheen, transmission, volume,
 * ior, specular, iridescence (factors only), KHR_materials_variants and KHR_texture_transform.
 * Not supported: skins, morph targets, animations, Draco and meshopt compression.
 */

import { m4, box } from "./math.js";

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const TYPES = {
    5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array,
};
const NORMALIZE = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

function dirOf(path) {
    const i = path.lastIndexOf("/");
    return i < 0 ? "" : path.slice(0, i + 1);
}

function readBinary(path) {
    return new Promise((resolve, reject) => {
        File.read(path, (err, data) => (err ? reject(new Error(`${path}: ${err}`)) : resolve(data)));
    });
}

function decodeDataURI(uri) {
    const comma = uri.indexOf(",");
    const bin = atob(uri.slice(comma + 1));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
}

export function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (e) => reject(new Error(`Image ${src}: ${e && e.message ? e.message : "failed to load"}`));
        img.src = src;
    });
}

// An accessor as a typed array of its components (floats for the normalized integers), tightly packed
function readAccessor(json, buffers, index, cache) {
    if (cache[index]) return cache[index];
    const acc = json.accessors[index];
    const n = COMPONENTS[acc.type], Type = TYPES[acc.componentType];
    const count = acc.count * n;
    let out;
    if (acc.bufferView === undefined) {
        out = new Type(count);
    } else {
        const view = json.bufferViews[acc.bufferView];
        const buf = buffers[view.buffer];
        const offset = (view.byteOffset || 0) + (acc.byteOffset || 0);
        const stride = view.byteStride || 0, packed = n * Type.BYTES_PER_ELEMENT;
        if (!stride || stride === packed) {
            if (offset % Type.BYTES_PER_ELEMENT === 0) {
                out = new Type(buf, offset, count);
            } else {
                out = new Type(buf.slice(offset, offset + count * Type.BYTES_PER_ELEMENT));
            }
        } else {
            // Interleaved: copy each element
            out = new Type(count);
            const src = new Type(buf, 0, Math.floor(buf.byteLength / Type.BYTES_PER_ELEMENT));
            const s = stride / Type.BYTES_PER_ELEMENT, o = offset / Type.BYTES_PER_ELEMENT;
            for (let i = 0; i < acc.count; i++) for (let k = 0; k < n; k++) out[i * n + k] = src[o + i * s + k];
        }
    }
    if (acc.sparse) {
        out = new Type(out);
        const s = acc.sparse;
        const iv = json.bufferViews[s.indices.bufferView], vv = json.bufferViews[s.values.bufferView];
        const IT = TYPES[s.indices.componentType];
        const idx = new IT(buffers[iv.buffer], (iv.byteOffset || 0) + (s.indices.byteOffset || 0), s.count);
        const val = new Type(buffers[vv.buffer], (vv.byteOffset || 0) + (s.values.byteOffset || 0), s.count * n);
        for (let i = 0; i < s.count; i++) for (let k = 0; k < n; k++) out[idx[i] * n + k] = val[i * n + k];
    }
    if (acc.normalized && Type !== Float32Array) {
        const f = new Float32Array(count), d = NORMALIZE[acc.componentType];
        for (let i = 0; i < count; i++) f[i] = Math.max(out[i] / d, -1);
        out = f;
    }
    out.components = n;
    out.min = acc.min;
    out.max = acc.max;
    cache[index] = out;
    return out;
}

// Smooth normals of an indexed triangle list (area weighted)
function computeNormals(pos, idx) {
    const nrm = new Float32Array(pos.length);
    for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
        const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (const i of [a, b, c]) { nrm[i] += nx; nrm[i + 1] += ny; nrm[i + 2] += nz; }
    }
    for (let i = 0; i < nrm.length; i += 3) {
        const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1;
        nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l;
    }
    return nrm;
}

// Per vertex tangents (xyz + handedness in w) from the UVs, Lengyel's method
export function computeTangents(pos, nrm, uv, idx) {
    const n = pos.length / 3, tan = new Float32Array(n * 3), bit = new Float32Array(n * 3);
    for (let t = 0; t < idx.length; t += 3) {
        const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
        const x1 = pos[i1 * 3] - pos[i0 * 3], y1 = pos[i1 * 3 + 1] - pos[i0 * 3 + 1], z1 = pos[i1 * 3 + 2] - pos[i0 * 3 + 2];
        const x2 = pos[i2 * 3] - pos[i0 * 3], y2 = pos[i2 * 3 + 1] - pos[i0 * 3 + 1], z2 = pos[i2 * 3 + 2] - pos[i0 * 3 + 2];
        const s1 = uv[i1 * 2] - uv[i0 * 2], t1 = uv[i1 * 2 + 1] - uv[i0 * 2 + 1];
        const s2 = uv[i2 * 2] - uv[i0 * 2], t2 = uv[i2 * 2 + 1] - uv[i0 * 2 + 1];
        const d = s1 * t2 - s2 * t1;
        if (Math.abs(d) < 1e-20) continue;
        const r = 1 / d;
        const sx = (t2 * x1 - t1 * x2) * r, sy = (t2 * y1 - t1 * y2) * r, sz = (t2 * z1 - t1 * z2) * r;
        const tx = (s1 * x2 - s2 * x1) * r, ty = (s1 * y2 - s2 * y1) * r, tz = (s1 * z2 - s2 * z1) * r;
        for (const i of [i0, i1, i2]) {
            tan[i * 3] += sx; tan[i * 3 + 1] += sy; tan[i * 3 + 2] += sz;
            bit[i * 3] += tx; bit[i * 3 + 1] += ty; bit[i * 3 + 2] += tz;
        }
    }
    const out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
        const nx = nrm[i * 3], ny = nrm[i * 3 + 1], nz = nrm[i * 3 + 2];
        let tx = tan[i * 3], ty = tan[i * 3 + 1], tz = tan[i * 3 + 2];
        const dt = nx * tx + ny * ty + nz * tz;
        tx -= nx * dt; ty -= ny * dt; tz -= nz * dt;
        let l = Math.hypot(tx, ty, tz);
        if (l < 1e-12) {
            // Any vector perpendicular to the normal
            if (Math.abs(nx) < 0.9) { tx = 0; ty = -nz; tz = ny; } else { tx = nz; ty = 0; tz = -nx; }
            l = Math.hypot(tx, ty, tz) || 1;
        }
        tx /= l; ty /= l; tz /= l;
        const cx = ny * tz - nz * ty, cy = nz * tx - nx * tz, cz = nx * ty - ny * tx;
        const w = cx * bit[i * 3] + cy * bit[i * 3 + 1] + cz * bit[i * 3 + 2] < 0 ? -1 : 1;
        out[i * 4] = tx; out[i * 4 + 1] = ty; out[i * 4 + 2] = tz; out[i * 4 + 3] = w;
    }
    out.components = 4;
    return out;
}

function textureRef(t) {
    if (!t) return null;
    const ref = { index: t.index, texCoord: t.texCoord || 0 };
    if (t.scale !== undefined) ref.scale = t.scale;
    if (t.strength !== undefined) ref.strength = t.strength;
    const tt = t.extensions && t.extensions.KHR_texture_transform;
    if (tt) {
        ref.transform = { offset: tt.offset || [0, 0], rotation: tt.rotation || 0, scale: tt.scale || [1, 1] };
        if (tt.texCoord !== undefined) ref.texCoord = tt.texCoord;
    }
    return ref;
}

function parseMaterial(m) {
    const pbr = m.pbrMetallicRoughness || {}, ext = m.extensions || {};
    const mat = {
        name: m.name || "",
        baseColorFactor: pbr.baseColorFactor || [1, 1, 1, 1],
        baseColorTexture: textureRef(pbr.baseColorTexture),
        metallicFactor: pbr.metallicFactor !== undefined ? pbr.metallicFactor : 1,
        roughnessFactor: pbr.roughnessFactor !== undefined ? pbr.roughnessFactor : 1,
        metallicRoughnessTexture: textureRef(pbr.metallicRoughnessTexture),
        normalTexture: textureRef(m.normalTexture),
        occlusionTexture: textureRef(m.occlusionTexture),
        emissiveTexture: textureRef(m.emissiveTexture),
        emissiveFactor: m.emissiveFactor || [0, 0, 0],
        emissiveStrength: ext.KHR_materials_emissive_strength ? ext.KHR_materials_emissive_strength.emissiveStrength : 1,
        alphaMode: m.alphaMode || "OPAQUE",
        alphaCutoff: m.alphaCutoff !== undefined ? m.alphaCutoff : 0.5,
        doubleSided: !!m.doubleSided,
        unlit: !!ext.KHR_materials_unlit,
        ior: ext.KHR_materials_ior ? ext.KHR_materials_ior.ior : 1.5,
        dispersion: ext.KHR_materials_dispersion ? ext.KHR_materials_dispersion.dispersion || 0 : 0,
    };
    const cc = ext.KHR_materials_clearcoat;
    if (cc) {
        mat.clearcoat = {
            factor: cc.clearcoatFactor || 0, texture: textureRef(cc.clearcoatTexture),
            roughness: cc.clearcoatRoughnessFactor || 0, roughnessTexture: textureRef(cc.clearcoatRoughnessTexture),
            normalTexture: textureRef(cc.clearcoatNormalTexture),
        };
    }
    const sh = ext.KHR_materials_sheen;
    if (sh) {
        mat.sheen = {
            color: sh.sheenColorFactor || [0, 0, 0], colorTexture: textureRef(sh.sheenColorTexture),
            roughness: sh.sheenRoughnessFactor || 0, roughnessTexture: textureRef(sh.sheenRoughnessTexture),
        };
    }
    const tr = ext.KHR_materials_transmission;
    if (tr) mat.transmission = { factor: tr.transmissionFactor || 0, texture: textureRef(tr.transmissionTexture) };
    const vol = ext.KHR_materials_volume;
    if (vol) {
        mat.volume = {
            thickness: vol.thicknessFactor || 0, thicknessTexture: textureRef(vol.thicknessTexture),
            attenuationDistance: vol.attenuationDistance || Infinity, attenuationColor: vol.attenuationColor || [1, 1, 1],
        };
    }
    const sp = ext.KHR_materials_specular;
    if (sp) {
        mat.specular = {
            factor: sp.specularFactor !== undefined ? sp.specularFactor : 1, texture: textureRef(sp.specularTexture),
            color: sp.specularColorFactor || [1, 1, 1], colorTexture: textureRef(sp.specularColorTexture),
        };
    }
    const ir = ext.KHR_materials_iridescence;
    if (ir) {
        mat.iridescence = {
            factor: ir.iridescenceFactor || 0, ior: ir.iridescenceIor || 1.3, texture: textureRef(ir.iridescenceTexture),
            thicknessMin: ir.iridescenceThicknessMinimum === undefined ? 100 : ir.iridescenceThicknessMinimum,
            thickness: ir.iridescenceThicknessMaximum === undefined ? 400 : ir.iridescenceThicknessMaximum,
            thicknessTexture: textureRef(ir.iridescenceThicknessTexture),
        };
    }
    return mat;
}

function utf8(bytes) {
    if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes);
    let s = "";
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return decodeURIComponent(escape(s));
}

function parseGLB(buffer) {
    const dv = new DataView(buffer);
    if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("Not a GLB file");
    let pos = 12, json = null, bin = null;
    while (pos < buffer.byteLength) {
        const len = dv.getUint32(pos, true), type = dv.getUint32(pos + 4, true);
        const chunk = buffer.slice(pos + 8, pos + 8 + len);
        if (type === 0x4e4f534a) json = JSON.parse(utf8(new Uint8Array(chunk)));
        else if (type === 0x004e4942) bin = chunk;
        pos += 8 + len;
    }
    return { json, bin };
}

/*
 * Options: images (false to skip loading the images), onProgress(text).
 */
export async function loadGLTF(path, options = {}) {
    const base = dirOf(path);
    let json, glbBin = null;
    if (path.toLowerCase().endsWith(".glb")) {
        ({ json, bin: glbBin } = parseGLB(await readBinary(path)));
    } else {
        json = JSON.parse(File.readSync(path, { encoding: "utf8" }));
    }
    const unsupported = (json.extensionsRequired || []).filter((e) => !["KHR_texture_transform", "KHR_materials_variants",
        "KHR_mesh_quantization", "KHR_materials_emissive_strength"].includes(e));
    if (unsupported.length) throw new Error(`${path}: needs ${unsupported.join(", ")}`);

    const buffers = await Promise.all((json.buffers || []).map((b, i) => {
        if (b.uri === undefined) return glbBin;
        if (b.uri.startsWith("data:")) return decodeDataURI(b.uri);
        return readBinary(base + decodeURIComponent(b.uri));
    }));

    // Images: loaded by nidium (decoded off the main thread by the system codecs)
    const images = (json.images || []).map((im) => {
        if (im.uri) return { src: im.uri.startsWith("data:") ? im.uri : base + decodeURIComponent(im.uri), mimeType: im.mimeType };
        return { bufferView: im.bufferView, mimeType: im.mimeType };
    });
    if (options.images !== false) {
        await Promise.all(images.map(async (im, i) => {
            if (!im.src) return; // embedded in a buffer: not supported by Image
            try {
                im.image = await loadImage(im.src);
            } catch (e) {
                console.log(`[gltf] ${e.message}`);
            }
            if (options.onProgress) options.onProgress(`image ${i + 1}/${images.length}`);
        }));
    }

    const textures = (json.textures || []).map((t) => {
        const sampler = t.sampler !== undefined ? json.samplers[t.sampler] : {};
        return {
            source: t.source,
            magFilter: sampler.magFilter || 9729, minFilter: sampler.minFilter || 9987,
            wrapS: sampler.wrapS || 10497, wrapT: sampler.wrapT || 10497,
        };
    });

    const materials = (json.materials || []).map(parseMaterial);
    // The textures sampled as colors (sRGB) and as data (linear)
    for (const m of materials) {
        for (const ref of [m.baseColorTexture, m.emissiveTexture, m.sheen && m.sheen.colorTexture, m.specular && m.specular.colorTexture]) {
            if (ref && textures[ref.index]) textures[ref.index].srgb = true;
        }
        if (m.normalTexture) textures[m.normalTexture.index].normal = true;
    }

    const cache = [];
    let triangles = 0;
    const meshes = (json.meshes || []).map((mesh) => ({
        name: mesh.name || "",
        primitives: mesh.primitives.map((p) => {
            const mode = p.mode !== undefined ? p.mode : 4;
            const attributes = {};
            for (const [name, idx] of Object.entries(p.attributes)) {
                if (/^(POSITION|NORMAL|TANGENT|TEXCOORD_[01]|COLOR_0)$/.test(name)) attributes[name] = readAccessor(json, buffers, idx, cache);
            }
            const pos = attributes.POSITION;
            const vertices = pos.length / 3;
            let indices = p.indices !== undefined ? readAccessor(json, buffers, p.indices, cache) : null;
            if (!indices) {
                indices = vertices > 65535 ? new Uint32Array(vertices) : new Uint16Array(vertices);
                for (let i = 0; i < vertices; i++) indices[i] = i;
            } else if (indices instanceof Uint8Array) {
                indices = new Uint16Array(indices);
            }
            if (mode === 4) triangles += indices.length / 3;
            const material = p.material !== undefined ? p.material : -1;
            if (!attributes.NORMAL && mode === 4) {
                attributes.NORMAL = computeNormals(pos, indices);
                attributes.NORMAL.components = 3;
            }
            const mat = materials[material];
            const uvSet = mat && mat.normalTexture ? `TEXCOORD_${mat.normalTexture.texCoord}` : null;
            if (mode === 4 && uvSet && attributes[uvSet] && !attributes.TANGENT) {
                attributes.TANGENT = computeTangents(pos, attributes.NORMAL, attributes[uvSet], indices);
            }
            const b = pos.min && pos.max ? [pos.min.slice(0, 3), pos.max.slice(0, 3)] : (() => {
                const bb = box.empty();
                for (let i = 0; i < pos.length; i += 3) box.expand(bb, [pos[i], pos[i + 1], pos[i + 2]]);
                return bb;
            })();
            const variants = p.extensions && p.extensions.KHR_materials_variants
                ? p.extensions.KHR_materials_variants.mappings.map((mp) => ({ material: mp.material, variants: mp.variants }))
                : null;
            return { mode, attributes, indices, material, box: b, variants };
        }),
    }));

    const nodes = (json.nodes || []).map((n) => {
        const local = n.matrix ? new Float32Array(n.matrix)
            : m4.compose(n.translation || [0, 0, 0], n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]);
        return { name: n.name || "", mesh: n.mesh, children: n.children || [], local, world: null, camera: n.camera,
            light: n.extensions && n.extensions.KHR_lights_punctual ? n.extensions.KHR_lights_punctual.light : undefined };
    });
    const scenes = (json.scenes || [{ nodes: nodes.map((_, i) => i) }]).map((s) => ({ name: s.name || "", nodes: s.nodes || [] }));
    const sceneIndex = json.scene || 0;

    // World matrices, and the box of the scene
    const sceneBox = box.empty();
    const walk = (i, parent) => {
        const n = nodes[i];
        n.world = m4.multiply(parent, n.local);
        if (n.mesh !== undefined) {
            for (const p of meshes[n.mesh].primitives) {
                const wb = box.transform(p.box, n.world);
                box.expand(sceneBox, wb[0]); box.expand(sceneBox, wb[1]);
            }
        }
        for (const c of n.children) walk(c, n.world);
    };
    for (const i of scenes[sceneIndex].nodes) walk(i, m4.identity());

    const variants = json.extensions && json.extensions.KHR_materials_variants
        ? json.extensions.KHR_materials_variants.variants.map((v) => v.name) : [];
    const lights = json.extensions && json.extensions.KHR_lights_punctual ? json.extensions.KHR_lights_punctual.lights : [];

    return {
        path, scenes, scene: sceneIndex, nodes, meshes, materials, textures, images, variants, lights,
        box: sceneBox, triangles, extensionsUsed: json.extensionsUsed || [],
    };
}
