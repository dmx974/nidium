/*
 * Helios Command, station 1: the Earth.
 *   - the globe: a procedural surface (land from the outlines of geo.js, biomes, clouds), the sun on the ocean,
 *     the lights of the cities on the night side, and a holographic layer (coasts, graticule)
 *   - the atmosphere: single scattering, marched in the fragment shader of a full screen pass
 *   - satellites on their orbits: the trails are ribbons computed in the vertex shader from the orbit and the time
 *   - arcs of data between the cities, each one with its life (the head grows, packets flow, the tail erases)
 * The Earth turns: what is on it (cities, arcs) is in its frame and gets u_spin.
 */
"use strict";

const EARTH_VS = `
attribute vec3 a_pos;
uniform mat4 u_viewProj;
uniform vec3 u_center;
uniform float u_radius, u_spin;
varying vec3 v_local, v_n, v_world;
void main() {
    float c = cos(u_spin), s = sin(u_spin);
    v_local = a_pos;
    v_n = vec3(a_pos.x * c + a_pos.z * s, a_pos.y, -a_pos.x * s + a_pos.z * c);
    v_world = u_center + v_n * u_radius;
    gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

const EARTH_FS = `
precision highp float;
uniform sampler2D u_map;
uniform vec3 u_sun, u_eye;
uniform float u_time, u_real;
varying vec3 v_local, v_n, v_world;
` + NOISE_GLSL + `
void main() {
    vec3 l = normalize(v_local), n = normalize(v_n);
    vec3 v = normalize(u_eye - v_world);
    vec2 uv = vec2(atan(-l.z, l.x) / 6.2831853 + 0.5, 0.5 - asin(clamp(l.y, -1.0, 1.0)) / 3.14159265);
    vec4 g = texture2D(u_map, uv);

    // The coasts: the outlines are coarse, noise breaks them where there is a coast nearby
    float rough = fbm3(l * 13.0);
    float fine = noise3(l * 60.0);
    // (u_real: the coasts of Natural Earth, which only need their pixels hidden)
    float mask = g.r + ((rough - 0.5) * 0.34 * smoothstep(0.02, 0.4, g.b) + (fine - 0.5) * 0.06) * mix(1.0, 0.22, u_real);
    float land = smoothstep(0.47, 0.53, mask);
    float coast = (1.0 - smoothstep(0.0, 0.045, abs(mask - 0.5))) * smoothstep(0.03, 0.2, g.b);

    // Surface
    float lat = abs(l.y);
    float elev = fbm3(l * 7.0 + 3.0);
    float arid = smoothstep(0.16, 0.34, lat + (rough - 0.5) * 0.2) * (1.0 - smoothstep(0.45, 0.62, lat + (rough - 0.5) * 0.2));
    vec3 forest = mix(vec3(0.03, 0.11, 0.035), vec3(0.06, 0.15, 0.05), fine);
    vec3 desert = mix(vec3(0.27, 0.21, 0.12), vec3(0.19, 0.14, 0.08), elev);
    vec3 ground = mix(forest, desert, arid * smoothstep(0.35, 0.6, elev + 0.12));
    ground = mix(ground, vec3(0.13, 0.11, 0.09), smoothstep(0.58, 0.75, elev) * 0.7);
    ground = mix(ground, vec3(0.10, 0.13, 0.10), smoothstep(0.62, 0.8, lat));
    float ice = smoothstep(0.83, 0.9, lat + (elev - 0.5) * 0.16);
    vec3 ocean = mix(vec3(0.004, 0.022, 0.07), vec3(0.012, 0.085, 0.15), smoothstep(0.0, 0.5, g.b));
    vec3 surf = mix(ocean, ground, land);
    surf = mix(surf, vec3(0.75, 0.82, 0.88), ice * max(land, smoothstep(0.9, 0.96, lat)));

    // Clouds drift slowly; two layers of noise, one warping the other
    vec3 cp = l * 3.2 + vec3(u_time * 0.006, 0.0, u_time * 0.004);
    float cl = fbm3(cp + fbm3(cp * 1.7 + 5.0) * 0.9);
    float cloud = smoothstep(0.50, 0.72, cl) * (0.55 + 0.45 * smoothstep(0.4, 0.7, fbm3(l * 9.0 - 2.0)));

    float ndl = dot(n, u_sun);
    float day = smoothstep(-0.1, 0.22, ndl);
    float diff = max(ndl, 0.0);
    vec3 h = normalize(u_sun + v);
    float spec = pow(max(dot(n, h), 0.0), 260.0) * (1.0 - land) * (1.0 - cloud) * 1.6;
    vec3 lit = mix(surf, vec3(0.92), cloud * 0.92) * (diff * 1.25 + 0.006) + vec3(1.0, 0.85, 0.62) * spec * day;
    // The last light before the night is red
    lit += vec3(0.9, 0.28, 0.06) * surf * 1.6 * smoothstep(-0.12, 0.03, ndl) * (1.0 - smoothstep(0.03, 0.2, ndl)) * (0.3 + cloud);

    // Night: the cities, and the hologram
    float night = 1.0 - day;
    float sparkle = 0.55 + 0.9 * hash31(floor(l * 900.0));
    vec3 lights = vec3(1.0, 0.66, 0.30) * g.g * g.g * sparkle * 7.0 * (1.0 - cloud * 0.75);
    vec2 grat = abs(fract(vec2(uv.x * 24.0, uv.y * 12.0)) - 0.5);
    float gridLine = max(1.0 - smoothstep(0.0, 0.012, 0.5 - grat.x), 1.0 - smoothstep(0.0, 0.006, 0.5 - grat.y));
    vec3 holo = vec3(0.10, 0.75, 1.0) * (coast * 0.55 + gridLine * 0.07) + vec3(0.0, 0.030, 0.045) * land;
    vec3 col = lit + (lights + holo) * night + holo * 0.12 * day;

    // The inner side of the atmosphere
    float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    col += vec3(0.16, 0.42, 1.0) * rim * (0.04 + day * 0.3);
    gl_FragColor = vec4(col, 1.0);
}
`;

const ATMO_VS = `
attribute vec2 a_pos;
uniform mat4 u_invVP;
uniform float u_z;
varying vec3 v_dir;
void main() {
    vec4 a = u_invVP * vec4(a_pos, -1.0, 1.0), b = u_invVP * vec4(a_pos, 1.0, 1.0);
    v_dir = b.xyz / b.w - a.xyz / a.w;
    gl_Position = vec4(a_pos, u_z, 1.0);
}
`;

const ATMO_FS = `
precision highp float;
uniform vec3 u_eye, u_center, u_sun;
uniform float u_radius;
varying vec3 v_dir;
void main() {
    vec3 rd = normalize(v_dir), ro = u_eye - u_center;
    float R = u_radius, Ra = u_radius * 1.085;
    float b = dot(ro, rd), c = dot(ro, ro) - Ra * Ra, h = b * b - c;
    if (h < 0.0) discard;
    h = sqrt(h);
    float t0 = max(-b - h, 0.0), t1 = -b + h;
    if (t1 <= t0) discard;
    float hp = b * b - (dot(ro, ro) - R * R);
    if (hp > 0.0) { float tp = -b - sqrt(hp); if (tp > 0.0) t1 = min(t1, tp); }
    float dt = (t1 - t0) / 12.0, od = 0.0;
    vec3 sum = vec3(0.0);
    float unlit = 0.0;
    for (int i = 0; i < 12; i++) {
        vec3 p = ro + rd * (t0 + (float(i) + 0.5) * dt);
        float r = length(p);
        float alt = (r - R) / (Ra - R);
        float dens = exp(-alt * 4.5) * dt / R;
        float mu = dot(p / r, u_sun);
        // The light that reaches p went through more air near the terminator: redder, then nothing
        float light = smoothstep(-0.28, 0.12, mu);
        vec3 tint = mix(vec3(1.0, 0.32, 0.08), vec3(1.0), smoothstep(-0.12, 0.3, mu));
        od += dens;
        sum += dens * light * tint * exp(-od * vec3(0.5, 1.1, 2.4) * 1.4);
        unlit += dens;
    }
    float mu = dot(rd, u_sun);
    float rayleigh = 0.75 * (1.0 + mu * mu);
    float g = 0.76;
    float mie = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) * 0.08;
    vec3 col = sum * (vec3(0.19, 0.45, 1.0) * rayleigh * 3.4 + vec3(1.0, 0.8, 0.6) * mie * 2.2);
    // The hologram also draws the night side of the limb
    col += vec3(0.02, 0.22, 0.34) * unlit * 0.55;
    gl_FragColor = vec4(col, 1.0);
}
`;

// Trails and bodies of the satellites: the orbit is two perpendicular vectors (a_u, a_v), a_orbit is
// (radius, phase, angular speed, id), a_k how far behind the satellite the vertex is (0 to 1)
const SAT_GLSL = `
attribute vec3 a_u, a_v;
attribute vec4 a_orbit;
uniform vec3 u_center;
uniform float u_time;
vec3 orbit(float back) {
    float th = a_orbit.y + u_time * a_orbit.z - back;
    return u_center + a_orbit.x * (cos(th) * a_u + sin(th) * a_v);
}
`;

const TRAIL_VS = SAT_GLSL + `
attribute float a_k, a_side;
uniform mat4 u_viewProj;
uniform float u_sel;
varying float v_edge, v_k, v_sel;
` + LINE.GLSL + `
void main() {
    float len = 1.5;
    v_edge = a_side;
    v_k = a_k;
    v_sel = abs(a_orbit.w - u_sel) < 0.5 ? 1.0 : 0.0;
    gl_Position = ribbon(u_viewProj, orbit(a_k * len), orbit(a_k * len - 0.02), a_side, mix(2.2, 1.0, a_k) * (1.0 + v_sel * 1.4));
}
`;

const TRAIL_FS = `
precision highp float;
varying float v_edge, v_k, v_sel;
void main() {
    float core = exp(-v_edge * v_edge * 5.0);
    float fade = pow(1.0 - v_k, 2.2);
    vec3 col = mix(vec3(0.15, 0.8, 1.0), vec3(1.0, 0.7, 0.2), v_sel);
    gl_FragColor = vec4(col * core * fade * (0.4 + v_sel * 2.0), 1.0);
}
`;

const SATPOINT_VS = SAT_GLSL + `
uniform mat4 u_viewProj;
uniform float u_sel, u_scale, u_ratio;
varying float v_sel, v_id;
void main() {
    v_sel = abs(a_orbit.w - u_sel) < 0.5 ? 1.0 : 0.0;
    v_id = a_orbit.w;
    gl_Position = u_viewProj * vec4(orbit(0.0), 1.0);
    gl_PointSize = clamp(u_scale * (0.55 + v_sel * 0.35) / gl_Position.w, 6.0, 64.0) * u_ratio;
}
`;

const SATPOINT_FS = `
precision highp float;
uniform float u_time;
varying float v_sel, v_id;
void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    float core = exp(-r * r * 30.0) * 3.0;
    float flare = exp(-abs(p.x) * 26.0) * exp(-abs(p.y) * 3.0) + exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 3.0);
    float ring = (1.0 - smoothstep(0.0, 0.08, abs(r - 0.75))) * v_sel * (0.6 + 0.4 * sin(u_time * 6.0));
    vec3 col = mix(vec3(0.5, 0.92, 1.0), vec3(1.0, 0.75, 0.3), v_sel);
    gl_FragColor = vec4(col * (core + flare * 0.9 + ring), 1.0);
}
`;

// The arcs between the cities: a_life is (phase, period, color index, length)
const ARC_VS = `
attribute vec3 a_pos, a_other;
attribute float a_side, a_t;
attribute vec4 a_life;
uniform mat4 u_viewProj;
uniform vec3 u_center;
uniform float u_spin, u_feat;
varying float v_edge, v_t, v_feat;
varying vec4 v_life;
` + LINE.GLSL + `
vec3 spin(vec3 p) {
    float c = cos(u_spin), s = sin(u_spin);
    return u_center + vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}
void main() {
    v_edge = a_side;
    v_t = a_t;
    v_life = a_life;
    // The link the room looks at (u_feat is its phase), and the anomalies, are the ones that stand out
    v_feat = abs(a_life.x - u_feat) < 0.001 ? 1.0 : 0.0;
    gl_Position = ribbon(u_viewProj, spin(a_pos), spin(a_other), a_side, 1.8 + v_feat * 1.6 + step(1.5, a_life.z) * 0.8);
}
`;

const ARC_FS = `
precision highp float;
uniform float u_time;
varying float v_edge, v_t, v_feat;
varying vec4 v_life;
void main() {
    float cyc = fract((u_time + v_life.x) / v_life.y);
    float head = smoothstep(0.0, 0.22, cyc);
    float tail = smoothstep(0.78, 1.0, cyc);
    float vis = step(v_t, head) * step(tail, v_t);
    float core = exp(-v_edge * v_edge * 5.0);
    // Packets flow from the source to the destination
    float flow = pow(fract(v_t * v_life.w * 1.6 - u_time * 0.55 + v_life.x), 10.0);
    float tip = exp(-abs(v_t - head) * 60.0) * step(cyc, 0.22) + exp(-abs(v_t - tail) * 60.0) * step(0.78, cyc);
    vec3 col = v_life.z < 0.5 ? vec3(0.12, 0.8, 1.0) : v_life.z < 1.5 ? vec3(1.0, 0.62, 0.14) : vec3(1.0, 0.16, 0.12);
    float level = v_feat > 0.5 ? 2.6 : v_life.z > 1.5 ? 1.9 : v_life.z > 0.5 ? 0.75 : 0.42;
    gl_FragColor = vec4(col * core * vis * (0.26 + flow * 2.4 + tip * 4.0) * level, 1.0);
}
`;

// Markers of the cities: a_city is (weight, hub, id)
const CITY_VS = `
attribute vec3 a_pos;
attribute vec3 a_city;
uniform mat4 u_viewProj;
uniform vec3 u_center, u_eye;
uniform float u_spin, u_scale, u_sel, u_ratio;
varying vec3 v_city;
varying float v_sel;
void main() {
    float c = cos(u_spin), s = sin(u_spin);
    vec3 p = u_center + vec3(a_pos.x * c + a_pos.z * s, a_pos.y, -a_pos.x * s + a_pos.z * c);
    v_city = a_city;
    v_sel = abs(a_city.z - u_sel) < 0.5 ? 1.0 : 0.0;
    gl_Position = u_viewProj * vec4(p, 1.0);
    gl_PointSize = clamp(u_scale * (0.35 + a_city.y * 0.35 + v_sel * 0.5) / gl_Position.w, 3.0, 80.0) * u_ratio;
}
`;

const CITY_FS = `
precision highp float;
uniform float u_time;
varying vec3 v_city;
varying float v_sel;
void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    float dot_ = exp(-r * r * 40.0) * 2.0;
    // Hubs ping: a ring that grows and fades
    float ph = fract(u_time * 0.5 + v_city.z * 0.37);
    float ping = (1.0 - smoothstep(0.0, 0.07, abs(r - ph * 0.9))) * (1.0 - ph) * v_city.y;
    float sel = (1.0 - smoothstep(0.0, 0.06, abs(r - 0.82))) * v_sel;
    vec3 col = mix(vec3(0.3, 0.9, 1.0), vec3(1.0, 0.72, 0.25), v_sel);
    gl_FragColor = vec4(col * (dot_ * (0.4 + v_city.y) + ping * 1.2 + sel * 2.0), 1.0);
}
`;

class Earth {
    constructor(gl, center, radius) {
        this.gl = gl;
        this.center = center;
        this.radius = radius;
        this.spin = 2.35;
        this.selSat = -1;
        this.featured = -1;
        this.selCity = -1;

        this.progs = {
            earth: GX.program(gl, EARTH_VS, EARTH_FS, "earth"),
            atmo: GX.program(gl, ATMO_VS, ATMO_FS, "atmosphere"),
            trail: GX.program(gl, TRAIL_VS, TRAIL_FS, "trail"),
            sat: GX.program(gl, SATPOINT_VS, SATPOINT_FS, "satellite"),
            arc: GX.program(gl, ARC_VS, ARC_FS, "arc"),
            city: GX.program(gl, CITY_VS, CITY_FS, "city")
        };
        this.quad = GX.buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));

        // The sphere
        const sph = [], NU = 128, NV = 64;
        const pt = (i, j) => {
            const a = i / NU * Math.PI * 2, b = (j / NV - 0.5) * Math.PI;
            return [Math.cos(b) * Math.cos(a), Math.sin(b), -Math.cos(b) * Math.sin(a)];
        };
        for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
            const a = pt(i, j), b = pt(i + 1, j), c = pt(i + 1, j + 1), d = pt(i, j + 1);
            sph.push(...a, ...b, ...c, ...a, ...c, ...d);
        }
        this.sphere = { buf: GX.buffer(gl, new Float32Array(sph)), count: sph.length / 3 };

        // The map: land, lights, shelf
        const MW = 2048, MH = 1024;
        this.map = GX.texture(gl, MW, MH, GEO.rasterize(MW, MH), { wrapS: gl.REPEAT });

        this.buildCities();
        this.buildSatellites();
        this.buildArcs();
    }

    buildCities() {
        const gl = this.gl, R = this.radius, d = [];
        this.cities = GEO.CITIES.map((c, i) => {
            const dir = GEO.dir(c[1], c[2]);
            d.push(dir[0] * R * 1.004, dir[1] * R * 1.004, dir[2] * R * 1.004, c[3], c[4], i);
            return { name: c[0], lon: c[1], lat: c[2], dir, hub: c[4], id: i };
        });
        this.cityBuf = GX.buffer(gl, new Float32Array(d));
    }

    buildSatellites() {
        const gl = this.gl, R = this.radius, rnd = rng(42);
        const NAMES = ["HELIOS", "ARGUS", "KESTREL", "VANTA", "ORION", "LYRA", "TALOS", "NOVA", "ECHO", "ATLAS", "IRIS", "PHAROS"];
        this.sats = [];
        const trail = [], points = [], SEG = 40;
        this.rings = new LineBatch(gl);
        for (let i = 0; i < 34; i++) {
            // Three shells: low orbits (fast, many), middle ones, and a few far ones over the equator
            const shell = i < 20 ? 0 : i < 29 ? 1 : 2;
            const r = R * (shell == 0 ? 1.16 + rnd() * 0.22 : shell == 1 ? 1.55 + rnd() * 0.35 : 2.35 + rnd() * 0.1);
            const inc = shell == 2 ? rnd() * 0.08 : (0.25 + rnd() * 1.25) * (rnd() < 0.5 ? 1 : -1);
            const node = rnd() * Math.PI * 2;
            const u = [Math.cos(node), 0, Math.sin(node)];
            const w = [Math.sin(inc) * Math.sin(node), Math.cos(inc), -Math.sin(inc) * Math.cos(node)];
            const v = V3.cross(w, u);
            const speed = 0.42 * Math.pow(R * 1.16 / r, 1.5) * (rnd() < 0.85 ? 1 : -1);
            const s = { id: i, name: NAMES[i % NAMES.length] + "-" + (i < 9 ? "0" : "") + (i + 1), r, u, v, phase: rnd() * Math.PI * 2,
                speed, shell, alt: Math.round((r / R - 1) * 6371), inc: Math.round(Math.abs(inc) * 180 / Math.PI) };
            this.sats.push(s);
            const o = [u[0], u[1], u[2], v[0], v[1], v[2], r, s.phase, speed, i];
            points.push(...o);
            for (let k = 0; k < SEG; k++) {
                const k0 = k / SEG, k1 = (k + 1) / SEG;
                for (const q of [[k0, -1], [k0, 1], [k1, 1], [k0, -1], [k1, 1], [k1, -1]]) trail.push(...o, q[0], q[1]);
            }
            if (shell > 0 || i % 4 == 0) {
                this.rings.circle(this.center, V3.scale(u, r), V3.scale(v, r), shell == 2 ? [1.0, 0.6, 0.15, 0.04] : [0.12, 0.7, 1.0, 0.025], 128);
            }
        }
        // Rings of the hologram: the equator and two meridians, a little above the ground
        const R2 = R * 1.012;
        this.rings.circle(this.center, [R2, 0, 0], [0, 0, R2], [0.12, 0.7, 1.0, -0.22], 160, 60);
        this.rings.build();
        this.trailBuf = GX.buffer(gl, new Float32Array(trail));
        this.trailCount = trail.length / 12;
        this.satBuf = GX.buffer(gl, new Float32Array(points));
    }

    buildArcs() {
        const gl = this.gl, R = this.radius, rnd = rng(11), d = [];
        const hubs = this.cities.filter((c) => c.hub);
        this.arcs = [];
        const SEG = 56;
        for (let i = 0; i < 20; i++) {
            const a = hubs[Math.floor(rnd() * hubs.length)];
            let b = a;
            while (b == a || V3.dot(a.dir, b.dir) > 0.985) b = hubs[Math.floor(rnd() * hubs.length)];
            const ang = Math.acos(clamp(V3.dot(a.dir, b.dir), -1, 1));
            const lift = 0.04 + 0.42 * ang / Math.PI;
            const pts = [];
            for (let k = 0; k <= SEG; k++) {
                const t = k / SEG;
                pts.push(V3.scale(V3.norm(V3.slerp(a.dir, b.dir, t)), R * (1.004 + Math.sin(t * Math.PI) * lift)));
            }
            const arc = { from: a, to: b, phase: rnd() * 40, period: 9 + rnd() * 16, color: rnd() < 0.72 ? 0 : rnd() < 0.8 ? 1 : 2,
                mid: pts[SEG >> 1], cycle: -1, rate: Math.round(40 + rnd() * 900) };
            this.arcs.push(arc);
            LINE.add(d, pts, [arc.phase, arc.period, arc.color, ang * 4]);
        }
        this.arcBuf = GX.buffer(gl, new Float32Array(d));
        this.arcCount = d.length / 12;
    }

    // A vector of the frame of the Earth, in the world
    toWorld(p) {
        const c = Math.cos(this.spin), s = Math.sin(this.spin), o = this.center;
        return [o[0] + p[0] * c + p[2] * s, o[1] + p[1], o[2] - p[0] * s + p[2] * c];
    }
    cityPos(c, lift) { return this.toWorld(V3.scale(c.dir, this.radius * (lift || 1.004))); }
    satPos(s, t) {
        const th = s.phase + t * s.speed, c = Math.cos(th) * s.r, k = Math.sin(th) * s.r, o = this.center;
        return [o[0] + c * s.u[0] + k * s.v[0], o[1] + c * s.u[1] + k * s.v[1], o[2] + c * s.u[2] + k * s.v[2]];
    }
    // Is a point of the world hidden by the globe, seen from eye
    hidden(p, eye) {
        const d = V3.sub(p, eye), l = V3.len(d), rd = V3.scale(d, 1 / l), ro = V3.sub(eye, this.center);
        const b = V3.dot(ro, rd), h = b * b - (V3.dot(ro, ro) - this.radius * this.radius);
        if (h < 0) return false;
        const t = -b - Math.sqrt(h);
        return t > 0 && t < l - 0.05;
    }

    update(t, dt) {
        this.time = t;
        this.spin = 2.35 + t * 0.021;
        // An arc that starts a new life is announced
        for (const a of this.arcs) {
            const cyc = Math.floor((t + a.phase) / a.period);
            if (cyc != a.cycle) {
                if (a.cycle >= 0) Helios.emit("link:open", { from: a.from.name, to: a.to.name, color: a.color });
                a.cycle = cyc;
            }
            a.life = ((t + a.phase) / a.period) % 1;
        }
    }

    drawOpaque(f) {
        const gl = this.gl, p = this.progs.earth;
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.disable(gl.BLEND);
        gl.useProgram(p.p);
        GX.set(gl, p, { u_viewProj: f.cam.viewProj, u_center: this.center, u_radius: this.radius, u_spin: this.spin,
            u_sun: SUN_DIR, u_eye: f.cam.eye, u_time: f.time, u_real: GEO.real ? 1 : 0 });
        GX.tex(gl, p, "u_map", 0, this.map);
        GX.draw(gl, p, this.sphere.buf, [["a_pos", 3]], gl.TRIANGLES, this.sphere.count);
        gl.disable(gl.CULL_FACE);
    }

    // Additive, after everything opaque: depth test on, no depth write
    drawGlow(f) {
        const gl = this.gl, P = this.progs, cam = f.cam;
        const scale = f.res[1] * 0.9;

        // The atmosphere is tested against the depth of what is in front of the globe
        const m = cam.viewProj, o = this.center;
        const toEye = V3.norm(V3.sub(cam.eye, o)), q = V3.add(o, V3.scale(toEye, this.radius * 1.085));
        const w = m[3] * q[0] + m[7] * q[1] + m[11] * q[2] + m[15];
        const z = w > cam.near ? (m[2] * q[0] + m[6] * q[1] + m[10] * q[2] + m[14]) / w : -1;
        gl.useProgram(P.atmo.p);
        GX.set(gl, P.atmo, { u_invVP: cam.invViewProj, u_z: clamp(z, -1, 0.9999), u_eye: cam.eye, u_center: o, u_sun: SUN_DIR, u_radius: this.radius });
        GX.draw(gl, P.atmo, this.quad, [["a_pos", 2]], gl.TRIANGLE_STRIP, 4);

        this.rings.draw(f, 2.2, 1);

        gl.useProgram(P.arc.p);
        GX.set(gl, P.arc, { u_viewProj: cam.viewProj, u_res: f.res, u_center: o, u_spin: this.spin, u_time: f.time, u_feat: this.featured });
        GX.draw(gl, P.arc, this.arcBuf, LINE.LAYOUT.concat([["a_life", 4]]), gl.TRIANGLES, this.arcCount);

        gl.useProgram(P.trail.p);
        GX.set(gl, P.trail, { u_viewProj: cam.viewProj, u_res: f.res, u_center: o, u_time: f.time, u_sel: this.selSat });
        GX.draw(gl, P.trail, this.trailBuf, Earth.SAT_LAYOUT.concat([["a_k", 1], ["a_side", 1]]), gl.TRIANGLES, this.trailCount);

        gl.useProgram(P.sat.p);
        GX.set(gl, P.sat, { u_viewProj: cam.viewProj, u_center: o, u_time: f.time, u_sel: this.selSat, u_scale: scale });
        GX.draw(gl, P.sat, this.satBuf, Earth.SAT_LAYOUT, gl.POINTS, this.sats.length);

        gl.useProgram(P.city.p);
        GX.set(gl, P.city, { u_viewProj: cam.viewProj, u_center: o, u_spin: this.spin, u_time: f.time, u_scale: scale, u_sel: this.selCity });
        GX.draw(gl, P.city, this.cityBuf, [["a_pos", 3], ["a_city", 3]], gl.POINTS, this.cities.length);
    }

    // What can be pointed at: [{ kind, name, pos, ref }]
    targets(t, eye) {
        const out = [];
        for (const s of this.sats) {
            const pos = this.satPos(s, t);
            if (!this.hidden(pos, eye)) out.push({ kind: "satellite", name: s.name, pos, ref: s, radius: 16 });
        }
        for (const c of this.cities) {
            if (!c.hub) continue;
            const pos = this.cityPos(c);
            if (!this.hidden(pos, eye)) out.push({ kind: "city", name: c.name, pos, ref: c, radius: 12 });
        }
        return out;
    }
}
Earth.SAT_LAYOUT = [["a_u", 3], ["a_v", 3], ["a_orbit", 4]];
