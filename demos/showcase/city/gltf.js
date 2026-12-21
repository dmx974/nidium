/*
 * A glTF 2.0 loader for WebGL 1 (nidium): .gltf with separate .bin and images (the images of a .glb aren't
 * supported). Gives GL buffers per primitive, the materials (metallic-roughness, normal, occlusion, emissive,
 * KHR_materials_emissive_strength, KHR_materials_clearcoat, KHR_materials_transmission, KHR_texture_transform,
 * KHR_materials_variants) and the nodes, whose matrices can be overridden (a wheel that turns).
 *
 *   const model = GLTF.load(gl, "assets/car/", "car.gltf", { variant: "Carmine Candy" });
 *   model.draw(gl, world, (prim, matrix) => { ... set uniforms, bind, drawElements ... })
 */
"use strict";

const GLTF = {
    TYPES: { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 },
    ARRAYS: { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array },

    load(gl, dir, file, options) {
        if (!File.statSync(dir + file)) throw new Error(dir + file + " is missing");
        const json = JSON.parse(File.readSync(dir + file, { encoding: "utf8" }));
        const buffers = (json.buffers || []).map((b) => File.readSync(dir + decodeURI(b.uri)));
        return GLTF.parse(gl, json, buffers, dir, file, options);
    },

    // A model from its JSON and its buffers (ArrayBuffers); the images are read from dir
    parse(gl, json, buffers, dir, file, options) {
        options = options || {};
        const t0 = Date.now();
        const model = new GLTFModel(json);

        // Accessors as typed arrays (de-interleaved when the view has a stride)
        const accessor = (i) => {
            const a = json.accessors[i], view = json.bufferViews[a.bufferView];
            const T = GLTF.ARRAYS[a.componentType], n = GLTF.TYPES[a.type];
            const off = (view.byteOffset || 0) + (a.byteOffset || 0), stride = view.byteStride || 0;
            const size = T.BYTES_PER_ELEMENT * n;
            if (!stride || stride == size) return new T(buffers[view.buffer].slice(off, off + a.count * size));
            const out = new T(a.count * n), src = new DataView(buffers[view.buffer]);
            const get = { 5126: "getFloat32", 5123: "getUint16", 5121: "getUint8", 5125: "getUint32", 5122: "getInt16", 5120: "getInt8" }[a.componentType];
            for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = src[get](off + k * stride + c * T.BYTES_PER_ELEMENT, true);
            return out;
        };
        const vbo = (data, target) => {
            const b = gl.createBuffer();
            gl.bindBuffer(target || gl.ARRAY_BUFFER, b);
            gl.bufferData(target || gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
            return b;
        };

        // Textures: loaded asynchronously, a 1x1 texture until then
        const images = (json.images || []).map((im) => ({ uri: im.uri, tex: null, linear: false }));
        model.textures = (json.textures || []).map((t) => ({ image: t.source, sampler: (json.samplers || [])[t.sampler] || {} }));
        const textureOf = (info) => {
            if (!info) return null;
            const t = model.textures[info.index];
            const tr = info.extensions && info.extensions.KHR_texture_transform;
            return { image: images[t.image], texCoord: info.texCoord || 0, scale: info.scale, strength: info.strength,
                transform: tr ? GLTF.transform(tr) : null };
        };

        model.materials = (json.materials || []).map((m) => {
            const pbr = m.pbrMetallicRoughness || {}, ext = m.extensions || {};
            const mat = {
                name: m.name || "",
                baseColor: pbr.baseColorFactor || [1, 1, 1, 1],
                metallic: pbr.metallicFactor === undefined ? 1 : pbr.metallicFactor,
                roughness: pbr.roughnessFactor === undefined ? 1 : pbr.roughnessFactor,
                emissive: (m.emissiveFactor || [0, 0, 0]).map((c) => c * (ext.KHR_materials_emissive_strength ? ext.KHR_materials_emissive_strength.emissiveStrength : 1)),
                baseColorTexture: textureOf(pbr.baseColorTexture),
                metallicRoughnessTexture: textureOf(pbr.metallicRoughnessTexture),
                normalTexture: textureOf(m.normalTexture),
                occlusionTexture: textureOf(m.occlusionTexture),
                emissiveTexture: textureOf(m.emissiveTexture),
                clearcoat: ext.KHR_materials_clearcoat ? ext.KHR_materials_clearcoat.clearcoatFactor || 0 : 0,
                clearcoatRoughness: ext.KHR_materials_clearcoat ? ext.KHR_materials_clearcoat.clearcoatRoughnessFactor || 0.03 : 0,
                transmission: ext.KHR_materials_transmission ? ext.KHR_materials_transmission.transmissionFactor || 0 : 0,
                doubleSided: !!m.doubleSided,
                paint: /^Paint 1/.test(m.name || ""),          // the body color, that a car of the traffic changes
                blend: m.alphaMode == "BLEND"
            };
            if (mat.baseColorTexture) mat.baseColorTexture.image.srgb = true;
            if (mat.emissiveTexture) mat.emissiveTexture.image.srgb = true;
            return mat;
        });

        // The variant asked for (KHR_materials_variants)
        const variants = (json.extensions && json.extensions.KHR_materials_variants || {}).variants || [];
        const variant = variants.findIndex((v) => v.name == options.variant);

        let triangles = 0;
        model.meshes = json.meshes.map((mesh) => mesh.primitives.map((p) => {
            const prim = { attributes: {}, material: p.material, mode: p.mode === undefined ? 4 : p.mode };
            const map = p.extensions && p.extensions.KHR_materials_variants;
            if (map && variant >= 0) for (const m of map.mappings) if (m.variants.indexOf(variant) != -1) prim.material = m.material;
            for (const name in p.attributes) {
                const a = json.accessors[p.attributes[name]];
                let data = accessor(p.attributes[name]);
                if (a.componentType != 5126) {
                    // Normalized integers (texture coordinates of some exporters) to floats
                    const div = { 5121: 255, 5123: 65535, 5120: 127, 5122: 32767 }[a.componentType];
                    data = Float32Array.from(data, (v) => a.normalized ? v / div : v);
                }
                prim.attributes[name] = { buffer: vbo(data), size: GLTF.TYPES[a.type] };
                if (options.keep) (prim.cpu = prim.cpu || {})[name] = data;
                if (name == "POSITION") { prim.min = a.min; prim.max = a.max; prim.count = a.count; }
            }
            if (p.indices !== undefined) {
                const a = json.accessors[p.indices];
                let idx = accessor(p.indices);
                if (a.componentType == 5121) idx = Uint16Array.from(idx);
                if (a.componentType == 5125) {
                    // WebGL 1 without OES_element_index_uint: 16 bits only
                    if (a.count > 0 && Math.max(...idx) > 65535) { console.log("[gltf] 32-bit indices not supported"); return null; }
                    idx = Uint16Array.from(idx);
                }
                prim.indices = vbo(idx, gl.ELEMENT_ARRAY_BUFFER);
                if (options.keep) prim.cpu.indices = idx;
                prim.indexCount = a.count;
                triangles += a.count / 3;
            } else triangles += prim.count / 3;
            return prim;
        }).filter((p) => p));

        // Images, after the geometry: decoded by nidium in the background
        model.pending = images.length;
        images.forEach((im) => {
            const img = new Image();
            img.onload = () => {
                im.tex = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, im.tex);
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
                gl.generateMipmap(gl.TEXTURE_2D);
                model.pending--;
            };
            img.onerror = () => { console.log("[gltf] image failed: " + im.uri); model.pending--; };
            img.src = dir + decodeURI(im.uri);
        });
        console.log("[gltf] " + file + ": " + json.nodes.length + " nodes, " + Math.round(triangles) + " triangles, " +
            model.materials.length + " materials, " + (Date.now() - t0) + " ms");
        return model;
    },

    // The same model in few draws: the primitives of a group of nodes merged by material, in the space of the group.
    // The groups are the root and the nodes that split() selects (the wheels): they keep their name and matrix
    // (the model has to be loaded with { keep: true })
    merge(gl, model, split) {
        const t0 = Date.now(), root = model.nodes[model.roots[0]];
        const groups = [{ name: root.name, local: root.local, of: root, parts: new Map() }];
        const collect = (n, m, g) => {
            if (n !== g.of && split(n)) {
                const sub = { name: n.name, local: n.local, of: n, parts: new Map() };
                groups.push(sub);
                return collect(n, M4.identity(), sub);
            }
            if (n.mesh !== undefined) for (const p of model.meshes[n.mesh]) {
                if (!p.cpu || p.mode != 4) continue;
                if (!g.parts.has(p.material)) g.parts.set(p.material, []);
                g.parts.get(p.material).push([p, m]);
            }
            for (const c of n.children) collect(model.nodes[c], M4.multiply(m, model.nodes[c].local), g);
        };
        collect(root, M4.identity(), groups[0]);
        const vbo = (data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
        const out = Object.create(GLTFModel.prototype);
        out.materials = model.materials; out.textures = model.textures; out.pending = 0;
        out.meshes = []; out.nodes = []; out.roots = [0];
        let draws = 0;
        groups.forEach((g, gi) => {
            const prims = [];
            for (const [material, list] of g.parts) {
                let count = 0;
                for (const [p] of list) count += p.cpu.indices ? p.cpu.indices.length : p.count;
                const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
                const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
                let k = 0;
                for (const [p, m] of list) {
                    const P = p.cpu.POSITION, N = p.cpu.NORMAL, T = p.cpu.TEXCOORD_0, I = p.cpu.indices;
                    const n = I ? I.length : p.count;
                    for (let q = 0; q < n; q++, k++) {
                        const v = I ? I[q] : q, x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
                        const wx = m[0] * x + m[4] * y + m[8] * z + m[12], wy = m[1] * x + m[5] * y + m[9] * z + m[13], wz = m[2] * x + m[6] * y + m[10] * z + m[14];
                        pos[k * 3] = wx; pos[k * 3 + 1] = wy; pos[k * 3 + 2] = wz;
                        if (wx < mn[0]) mn[0] = wx; if (wy < mn[1]) mn[1] = wy; if (wz < mn[2]) mn[2] = wz;
                        if (wx > mx[0]) mx[0] = wx; if (wy > mx[1]) mx[1] = wy; if (wz > mx[2]) mx[2] = wz;
                        if (N) {
                            const a = N[v * 3], b = N[v * 3 + 1], c = N[v * 3 + 2];
                            const nx = m[0] * a + m[4] * b + m[8] * c, ny = m[1] * a + m[5] * b + m[9] * c, nz = m[2] * a + m[6] * b + m[10] * c;
                            const l = Math.hypot(nx, ny, nz) || 1;
                            nor[k * 3] = nx / l; nor[k * 3 + 1] = ny / l; nor[k * 3 + 2] = nz / l;
                        } else nor[k * 3 + 1] = 1;
                        if (T) { uv[k * 2] = T[v * 2]; uv[k * 2 + 1] = T[v * 2 + 1]; }
                    }
                }
                prims.push({ material, mode: 4, count, min: mn, max: mx, attributes: {
                    POSITION: { buffer: vbo(pos), size: 3 }, NORMAL: { buffer: vbo(nor), size: 3 }, TEXCOORD_0: { buffer: vbo(uv), size: 2 } } });
            }
            draws += prims.length;
            out.meshes.push(prims);
            out.nodes.push({ index: gi, name: g.name, mesh: gi, local: gi ? g.local : root.local, override: null,
                children: gi ? [] : groups.slice(1).map((_, i) => i + 1) });
        });
        console.log("[gltf] merged into " + groups.length + " groups, " + draws + " draws, " + (Date.now() - t0) + " ms");
        return out;
    },

    // KHR_texture_transform as a 3x3 matrix (column major), applied to the texture coordinates
    transform(t) {
        const o = t.offset || [0, 0], s = t.scale || [1, 1], r = t.rotation || 0, c = Math.cos(r), n = Math.sin(r);
        return new Float32Array([c * s[0], -n * s[0], 0, n * s[1], c * s[1], 0, o[0], o[1], 1]);
    }
};

class GLTFModel {
    constructor(json) {
        this.json = json;
        this.nodes = json.nodes.map((n, i) => ({ index: i, name: n.name || "", mesh: n.mesh, children: n.children || [],
            local: GLTFModel.localMatrix(n), override: null }));
        this.roots = (json.scenes ? json.scenes[json.scene || 0].nodes : [0]);
    }
    static localMatrix(n) {
        if (n.matrix) return new Float32Array(n.matrix);
        const t = n.translation || [0, 0, 0], q = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
        const [x, y, z, w] = q;
        const m = new Float32Array(16);
        m[0] = (1 - 2 * (y * y + z * z)) * s[0]; m[1] = 2 * (x * y + z * w) * s[0]; m[2] = 2 * (x * z - y * w) * s[0];
        m[4] = 2 * (x * y - z * w) * s[1]; m[5] = (1 - 2 * (x * x + z * z)) * s[1]; m[6] = 2 * (y * z + x * w) * s[1];
        m[8] = 2 * (x * z + y * w) * s[2]; m[9] = 2 * (y * z - x * w) * s[2]; m[10] = (1 - 2 * (x * x + y * y)) * s[2];
        m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; m[15] = 1;
        return m;
    }
    node(name) { return this.nodes.find((n) => n.name == name); }
    // The bounding box of the meshes under a node, in the space of the node
    bounds(node) {
        const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
        const visit = (n, m) => {
            if (n.mesh !== undefined) for (const p of this.meshes[n.mesh]) for (let c = 0; c < 8; c++) {
                const v = M4.transform(m, [c & 1 ? p.max[0] : p.min[0], c & 2 ? p.max[1] : p.min[1], c & 4 ? p.max[2] : p.min[2]]);
                for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[k]); mx[k] = Math.max(mx[k], v[k]); }
            }
            for (const c of n.children) visit(this.nodes[c], M4.multiply(m, this.nodes[c].local));
        };
        visit(node, M4.identity());
        return { min: mn, max: mx };
    }
    // Calls fn(primitive, material, worldMatrix) for each primitive. overrides[node index] (or node.override)
    // replaces the local matrix of a node: one model drawn several times with its own wheels
    // The matrix given to fn is only valid during the call (one per depth, reused: no allocation)
    traverse(world, fn, overrides) {
        for (let i = 0; i < this.roots.length; i++) this.visitNode(this.nodes[this.roots[i]], world, fn, overrides, 0);
    }
    visitNode(n, parent, fn, overrides, depth) {
        const stack = this.stack || (this.stack = []);
        const m = stack[depth] || (stack[depth] = new Float32Array(16));
        M4.multiply(parent, (overrides && overrides[n.index]) || n.override || n.local, m);
        if (n.mesh !== undefined) {
            const prims = this.meshes[n.mesh];
            for (let i = 0; i < prims.length; i++) fn(prims[i], this.materials[prims[i].material] || GLTFModel.DEFAULT, m, n);
        }
        for (let i = 0; i < n.children.length; i++) this.visitNode(this.nodes[n.children[i]], m, fn, overrides, depth + 1);
    }
}
GLTFModel.DEFAULT = { name: "default", baseColor: [0.8, 0.8, 0.8, 1], metallic: 0, roughness: 0.6, emissive: [0, 0, 0], clearcoat: 0, transmission: 0 };
