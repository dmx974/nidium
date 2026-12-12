#!/usr/bin/env node
/*
 * Downloads the assets of the photoreal showcases (demos/showcase/photoreal) : models, HDRIs and textures of
 * Poly Haven (CC0) and models of the Khronos glTF-Sample-Assets (CC0 / CC-BY 4.0, see each ASSETS.md), and the
 * coastlines of Natural Earth (public domain) for Helios Command. Also the modules of the tracker
 * (demos/audio/tracker) : classics of the Amiga and PC demo scene, from The Mod Archive and Aminet. They belong to
 * their authors and are only downloaded for listening, never redistributed.
 *
 * Run install.bat or sh install.sh next to a demo's index.nml. Use --list to
 * inspect the manifest. Each installer writes only into its own assets folder.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const https = require("https");

const ROOT = path.resolve(__dirname, "..");
const destinations = {
    "city": "demos/showcase/city",
    "helios": "demos/showcase/command-3d",
    "forest": "demos/showcase/photoreal/forest",
    "atelier": "demos/showcase/photoreal/atelier",
    "night-city": "demos/showcase/photoreal/night-city",
    "showroom": "demos/showcase/photoreal/showroom",
    "cathedral": "demos/showcase/photoreal/cathedral",
    "scan": "demos/showcase/photoreal/scan",
    "mods": "demos/audio/tracker",
    "extrude": "demos/showcase/extrude",
    "orbit": "demos/showcase/orbit-3d"
};
const MOD_ARCHIVE = "https://api.modarchive.org/downloads.php?moduleid=";
const UA = "nidium-fetch-assets/1.0";
const KHRONOS = "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/";
const NATURAL_EARTH = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/";

/*
 * What each demo needs. Poly Haven : { ph: id, type: "model"|"hdri"|"texture", res: "2k", maps: [...] }.
 * Khronos : { khronos: name, variant: "glTF" } (the folder of the model is downloaded, with its license).
 * A single file : { url, dir, size } (dir : its directory in the assets, size : in bytes).
 */
const MANIFEST = {
    // Helios Command (demos/showcase/command-3d) : the land and the lakes of the Earth, 1:50m
    helios: [
        { url: NATURAL_EARTH + "ne_50m_land.geojson", dir: "naturalearth", size: 1636166 },
        { url: NATURAL_EARTH + "ne_50m_lakes.geojson", dir: "naturalearth", size: 876018 },
    ],
    extrude: [
        { ph: "photo_studio_loft_hall", type: "hdri", res: "4k" },
        { ph: "studio_small_09", type: "hdri", res: "4k" },
        { ph: "venice_sunset", type: "hdri", res: "2k" },
        { ph: "modern_buildings_night", type: "hdri", res: "2k" },
    ],
    showroom: [
        { khronos: "CarConcept", variant: "glTF" },
        { khronos: "ChronographWatch", variant: "glTF" },
        { khronos: "ABeautifulGame", variant: "glTF" },
        { ph: "studio_small_09", type: "hdri", res: "4k" },
        { ph: "photo_studio_loft_hall", type: "hdri", res: "4k" },
        { ph: "concrete_floor_painted", type: "texture", res: "2k" },
    ],
    atelier: [
        { ph: "kloofendal_48d_partly_cloudy_puresky", type: "hdri", res: "4k" },
        { ph: "Sofa_01", type: "model", res: "2k" },
        { ph: "mid_century_lounge_chair", type: "model", res: "2k" },
        { ph: "modern_coffee_table_02", type: "model", res: "2k" },
        { ph: "potted_plant_02", type: "model", res: "2k" },
        { ph: "ceramic_vase_01", type: "model", res: "1k" },
        { ph: "ceramic_vase_03", type: "model", res: "1k" },
        { ph: "book_encyclopedia_set_01", type: "model", res: "2k" },
        { ph: "modern_ceiling_lamp_01", type: "model", res: "1k" },
        { ph: "wooden_bookshelf_worn", type: "model", res: "2k" },
        { ph: "herringbone_parquet", type: "texture", res: "2k" },
        { ph: "white_plaster_02", type: "texture", res: "2k" },
    ],
    forest: [
        { ph: "misty_pines", type: "hdri", res: "4k" },
        { ph: "island_tree_02", type: "model", res: "2k" },
        { ph: "fern_02", type: "model", res: "2k" },
        { ph: "grass_medium_02", type: "model", res: "1k" },
        { ph: "shrub_04", type: "model", res: "1k" },
        { ph: "dead_tree_trunk", type: "model", res: "2k" },
        { ph: "boulder_01", type: "model", res: "2k" },
        { ph: "forest_ground_04", type: "texture", res: "2k" },
    ],
    scan: [
        { ph: "monochrome_studio_02", type: "hdri", res: "4k" },
        { ph: "marble_bust_01", type: "model", res: "8k" },
        { ph: "lion_head", type: "model", res: "4k" },
        { ph: "coast_rocks_02", type: "model", res: "4k" },
        { ph: "coastal_cliff_04", type: "model", res: "2k" },
        { ph: "granite_tile_02", type: "texture", res: "2k" },
    ],
    "night-city": [
        { ph: "shanghai_bund", type: "hdri", res: "8k" },
        { ph: "modular_urban_apartments_facade", type: "model", res: "2k" },
        { ph: "street_lamp_01", type: "model", res: "2k" },
        { ph: "metal_trash_can", type: "model", res: "1k" },
        { ph: "concrete_road_barrier", type: "model", res: "1k" },
        { ph: "fire_hydrant", type: "model", res: "1k" },
        { ph: "covered_car", type: "model", res: "2k" },
        { ph: "asphalt_02", type: "texture", res: "2k" },
        { ph: "brick_wall_10", type: "texture", res: "2k" },
    ],
    cathedral: [
        { ph: "belfast_sunset_puresky", type: "hdri", res: "4k" },
        { ph: "large_sandstone_blocks", type: "texture", res: "2k" },
        { ph: "marble_01", type: "texture", res: "2k" },
        { ph: "dark_wooden_planks", type: "texture", res: "2k" },
        { ph: "brass_candleholders", type: "model", res: "2k" },
        { ph: "Chandelier_03", type: "model", res: "2k" },
        { ph: "gothic_statue", type: "model", res: "2k" },
        { ph: "large_castle_door", type: "model", res: "2k" },
    ],
    // demos/showcase/city (Neon Bay)
    city: [
        { khronos: "CarConcept", variant: "glTF-JPG" },
        { ph: "kloofendal_48d_partly_cloudy_puresky", type: "hdri", res: "4k" },
        { ph: "belfast_sunset_puresky", type: "hdri", res: "4k" },
        { ph: "kloppenheim_02_puresky", type: "hdri", res: "4k" },
        { ph: "asphalt_02", type: "texture", res: "2k" },
        { ph: "brushed_concrete", type: "texture", res: "2k" },
        { ph: "coast_sand_01", type: "texture", res: "2k" },
        { ph: "concrete_wall_008", type: "texture", res: "2k" },
    ],
    /*
     * The tracker (demos/audio/tracker). { mod: id on The Mod Archive, file, title, size } or
     * { lha: url of an LHA archive, member: the file in it, file, title, size }. The title is the one in the header
     * of the module : a file that doesn't have it (or isn't a module) is refused.
     */
    mods: [
        // Phenomena, "Enigma" (1991), music by Firefox & Tip
        { lha: "https://aminet.net/mods/demo/Enigma.lha", member: "mod.Enigma", file: "enigma.mod", title: "enigma", size: 187012 },
        // Captain, from the demo "Enigma" too
        { mod: 57925, file: "space_debris.mod", title: "space_debris", size: 347582 },
        { mod: 214414, file: "beyond_music.mod", title: "beyond music", size: 402166 },
        // Jester / Sanity
        { mod: 59344, file: "stardust_memories.mod", title: "stardust memories", size: 153676 },
        { mod: 40475, file: "elysium.mod", title: "elysium", size: 130010 },
        // Jogeir Liljedahl
        { mod: 42560, file: "guitar_slinger.mod", title: "guitar slinger", size: 406354 },
        { mod: 104644, file: "physical_presence.mod", title: "physical presence", size: 285004 },
        // Horace Wimp
        { mod: 99684, file: "hymn_to_aurora.mod", title: "hymn to aurora", size: 112590 },
        // Necros
        { mod: 55696, file: "point_of_departure.s3m", title: "\"Point of Departure\"", size: 443136 },
        // Future Crew, "Second Reality" (1993) : Purple Motion and Skaven
        { mod: 212083, file: "2nd_pm.s3m", title: "UnreaL ][ / PM", size: 600860 },
        { mod: 212082, file: "2nd_skav.s3m", title: "UnreaL ][ - The 2ND Reality", size: 391312 },
        { mod: 54250, file: "satellite_one.s3m", title: "Satellite one.", size: 39778 },
        { mod: 60693, file: "starshine.s3m", title: "Starshine - PM", size: 299411 },
        { mod: 73799, file: "world_of_plastic.s3m", title: "World of plastic", size: 64262 },
        { mod: 34654, file: "catch_that_goblin.s3m", title: "Catch that goblin!!", size: 481939 },
        // Triton, "Crystal Dream 2" (1993) : Vogue and Lizardking
        { mod: 34587, file: "cd2_part1_the_decalogue.mod", title: "The decalogue", size: 297708 },
        { mod: 35660, file: "cd2_part2_ambient_power.mod", title: "Ambient power", size: 327496 },
        { mod: 35662, file: "cd2_part3_desert_dawn.mod", title: "Desert dawn", size: 260064 },
        { mod: 40096, file: "doskpop.mod", title: "l.k's doskpop", size: 166768 },
        // Other classics
        { mod: 47057, file: "klisje_paa_klisje.mod", title: "klisje paa klisje", size: 224288 },
        { mod: 41529, file: "elekfunk.mod", title: "elekfunk !", size: 224342 },
        { mod: 49836, file: "occ-san-geen.mod", title: "occ-san-geen", size: 230250 },
        { mod: 211324, file: "cream_of_the_earth.mod", title: "cream of the earth", size: 123214 },
        { mod: 35280, file: "dead_lock.xm", title: "Dead lock", size: 505489 },
        { mod: 191789, file: "aryx.s3m", title: "aryx", size: 20800 },
        // Asle : written to break the players, every effect of ProTracker at its limits
        { mod: 84861, file: "ode_to_protracker.mod", title: "Ode to Protracker", size: 23966 },
    ],
};

// The maps of a texture, in the order the demos use them (Poly Haven names). "arm" is AO/rough/metal.
const TEXTURE_MAPS = { Diffuse: "diff", nor_gl: "nor_gl", arm: "arm" };

function get(url, redirects = 5) {
    return new Promise((resolve, reject) => {
        https.get(url, { headers: { "User-Agent": UA } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
                res.resume();
                resolve(get(new URL(res.headers.location, url).toString(), redirects - 1));
                return;
            }
            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error(`${url} : HTTP ${res.statusCode}`));
                return;
            }
            resolve(res);
        }).on("error", reject);
    });
}

async function getBuffer(url) {
    const res = await get(url);
    const chunks = [];
    for await (const c of res) chunks.push(c);
    return Buffer.concat(chunks);
}

async function getJSON(url) {
    return JSON.parse((await getBuffer(url)).toString("utf8"));
}

async function download(url, dest, size) {
    if (size && fs.existsSync(dest) && fs.statSync(dest).size === size) return false;
    const tmp = dest + ".part";
    const res = await get(url);
    await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(tmp);
        res.pipe(out);
        out.on("finish", resolve);
        out.on("error", reject);
        res.on("error", reject);
    });
    fs.renameSync(tmp, dest);
    return true;
}

// The safe relative path of a file given by a remote index (no absolute path, no "..").
function safeRelative(p) {
    const norm = path.posix.normalize(p.replace(/\\/g, "/"));
    if (norm.startsWith("/") || norm.startsWith("..") || /^[a-zA-Z]:/.test(norm)) {
        throw new Error(`Unsafe path in the index : ${p}`);
    }
    return norm;
}

// The files of one entry : [{ url, rel, size }]
async function resolveEntry(e) {
    if (e.url) {
        return { dir: e.dir, files: [{ url: e.url, rel: safeRelative(path.posix.basename(new URL(e.url).pathname)), size: e.size }] };
    }
    if (e.khronos) {
        const base = `${KHRONOS}${e.khronos}/`;
        const files = [{ url: `${base}LICENSE.md`, rel: "LICENSE.md" }, { url: `${base}metadata.json`, rel: "metadata.json" }];
        // The listing of the folder comes from the GitHub API (no login needed for public repositories).
        const api = `https://api.github.com/repos/KhronosGroup/glTF-Sample-Assets/contents/Models/${e.khronos}/${e.variant}`;
        const walk = async (url, prefix) => {
            for (const item of await getJSON(url)) {
                if (item.type === "dir") await walk(item.url, `${prefix}${item.name}/`);
                else files.push({ url: item.download_url, rel: safeRelative(`${e.variant}/${prefix}${item.name}`), size: item.size });
            }
        };
        await walk(api, "");
        return { dir: path.join("khronos", e.khronos), files };
    }

    const info = await getJSON(`https://api.polyhaven.com/files/${encodeURIComponent(e.ph)}`);
    const files = [];
    // The resolution asked, or the closest one below (then above) when the asset doesn't have it
    const pick = (byRes) => {
        if (!byRes) throw new Error(`${e.ph} : no ${e.type} files`);
        if (byRes[e.res]) return e.res;
        const k = (r) => parseInt(r, 10);
        const all = Object.keys(byRes).sort((a, b) => k(a) - k(b));
        return all.filter((r) => k(r) <= k(e.res)).pop() || all[0];
    };
    if (e.type === "hdri") {
        const r = pick(info.hdri), f = info.hdri[r].hdr;
        files.push({ url: f.url, rel: `${e.ph}_${r}.hdr`, size: f.size });
    } else if (e.type === "model") {
        const g = info.gltf[pick(info.gltf)].gltf;
        files.push({ url: g.url, rel: safeRelative(path.posix.basename(new URL(g.url).pathname)), size: g.size });
        for (const [rel, f] of Object.entries(g.include || {})) files.push({ url: f.url, rel: safeRelative(rel), size: f.size });
    } else if (e.type === "texture") {
        for (const [key, short] of Object.entries(e.maps || TEXTURE_MAPS)) {
            if (!info[key]) continue;
            const r = pick(info[key]), m = info[key][r];
            const f = m.jpg || m.png;
            files.push({ url: f.url, rel: `${e.ph}_${short}_${r}.${m.jpg ? "jpg" : "png"}`, size: f.size });
        }
    }
    return { dir: path.join("polyhaven", e.ph), files };
}

/* {{{ Modules (MOD, XM, S3M, IT) */

// What the header of a module says : { type, title }, or null when the file isn't a module.
function moduleInfo(b) {
    const text = (o, n) => {
        let s = "";
        for (let i = 0; i < n && b[o + i]; i++) s += String.fromCharCode(b[o + i]);
        return s.trim();
    };
    if (b.length > 80 && b.toString("latin1", 0, 17) === "Extended Module: ") return { type: "xm", title: text(17, 20) };
    if (b.length > 96 && b.toString("latin1", 44, 48) === "SCRM") return { type: "s3m", title: text(0, 28) };
    if (b.length > 192 && b.toString("latin1", 0, 4) === "IMPM") return { type: "it", title: text(4, 26) };
    if (b.length > 1084 && /^(M\.K\.|M!K!|M&K!|FLT[48]|[1-9]CHN|[1-9][0-9]C[HN]|CD81|OCTA)$/.test(b.toString("latin1", 1080, 1084))) {
        return { type: "mod", title: text(0, 20) };
    }
    return null;
}

/*
 * One file of an LHA archive (-lh0- stored, -lh5- : LZSS with a window of 8 kB and Huffman codes), as Aminet
 * packs its modules. Level 0 and 1 headers. Throws when the member isn't there or its CRC is wrong.
 */
function unpackLha(a, member) {
    let at = 0;
    while (at + 22 <= a.length && a[at] !== 0) {
        const headerSize = a[at], method = a.toString("latin1", at + 2, at + 7), level = a[at + 20];
        let packed = a.readUInt32LE(at + 7);
        const size = a.readUInt32LE(at + 11);
        if (level > 1) throw new Error("LHA : header level " + level + " isn't supported");
        const nameLen = a[at + 21], name = a.toString("latin1", at + 22, at + 22 + nameLen);
        const crc = a.readUInt16LE(at + 22 + nameLen);
        let data = at + 2 + headerSize;
        if (level === 1) {
            // extended headers, counted in the packed size
            let ext = a.readUInt16LE(data - 2);
            while (ext) { data += ext; packed -= ext; ext = a.readUInt16LE(data - 2); }
        }
        if (name.split(/[\\/]/).pop() === member) {
            const out = method === "-lh0-" ? Buffer.from(a.subarray(data, data + size)) : method === "-lh5-" ? lh5(a, data, size) : null;
            if (!out) throw new Error("LHA : method " + method + " isn't supported");
            let c = 0;
            for (let i = 0; i < out.length; i++) {
                c ^= out[i];
                for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xA001 : c >>> 1;
            }
            if (c !== crc) throw new Error("LHA : wrong CRC for " + member);
            return out;
        }
        at = data + packed;
    }
    throw new Error("LHA : " + member + " isn't in the archive");
}

function lh5(a, at, size) {
    const out = Buffer.alloc(size);
    let buf = 0, bits = 0;      // the bits not read yet, the first one to read is the highest
    const get = (n) => {
        let v = 0;
        while (n > 0) {
            if (!bits) { buf = at < a.length ? a[at++] : 0; bits = 8; }
            const take = Math.min(n, bits);
            v = (v << take) | ((buf >> (bits - take)) & ((1 << take) - 1));
            bits -= take;
            n -= take;
        }
        return v;
    };
    // A canonical Huffman code from the length of each symbol (0 : unused). decode() reads one symbol.
    const code = (lens, only) => {
        const count = new Uint16Array(17), first = new Uint16Array(17), index = new Uint16Array(17), sorted = [];
        for (const l of lens) count[l]++;
        count[0] = 0;
        for (let l = 1, c = 0, n = 0; l <= 16; l++) { first[l] = c; index[l] = n; c = (c + count[l]) << 1; n += count[l]; }
        for (let l = 1; l <= 16; l++) for (let i = 0; i < lens.length; i++) if (lens[i] === l) sorted.push(i);
        return () => {
            if (only >= 0) return only;
            for (let l = 1, c = 0; l <= 16; l++) {
                c = (c << 1) | get(1);
                if (c - first[l] < count[l]) return sorted[index[l] + c - first[l]];
            }
            throw new Error("LHA : bad data");
        };
    };
    // The lengths of a small code, 3 bits each (7 goes on with ones), with a run of zeros after |special|
    const small = (n, nbit, special) => {
        const lens = new Uint8Array(n), used = get(nbit);
        if (!used) return code(lens, get(nbit));
        for (let i = 0; i < used && i < n;) {
            let c = get(3);
            if (c === 7) while (get(1)) c++;
            lens[i++] = c;
            if (i === special) i += get(2);
        }
        return code(lens, -1);
    };
    let o = 0, block = 0, lit = null, pos = null;
    while (o < size) {
        if (!block) {
            block = get(16);
            const pre = small(19, 5, 3);
            const lens = new Uint8Array(510), used = get(9);
            if (!used) lit = code(lens, get(9));
            else {
                for (let i = 0; i < used && i < 510;) {
                    const c = pre();
                    if (c === 0) i++;
                    else if (c === 1) i += get(4) + 3;
                    else if (c === 2) i += get(9) + 20;
                    else lens[i++] = c - 2;
                }
                lit = code(lens, -1);
            }
            pos = small(14, 4, -1);
        }
        block--;
        const c = lit();
        if (c < 256) { out[o++] = c; continue; }
        let p = pos();
        if (p > 1) p = (1 << (p - 1)) + get(p - 1);
        // a copy from before the start reads the spaces the window is filled with
        for (let n = c - 253, from = o - p - 1; n > 0 && o < size; n--, from++) out[o++] = from < 0 ? 32 : out[from];
    }
    return out;
}

// Downloads one module of the manifest, checks what it is. Returns true when it was downloaded.
async function fetchModule(e, dir) {
    const dest = localFile(dir, "mods", safeRelative(e.file));
    const check = (b) => {
        const info = moduleInfo(b);
        if (!info) throw new Error(`${e.file} : not a module`);
        if (info.type !== path.extname(e.file).slice(1)) throw new Error(`${e.file} : it's a ${info.type} file`);
        if (info.title.toLowerCase() !== e.title.toLowerCase()) throw new Error(`${e.file} : its title is "${info.title}", not "${e.title}"`);
    };
    if (fs.existsSync(dest) && fs.statSync(dest).size === e.size) return false;
    let data = await getBuffer(e.lha || MOD_ARCHIVE + e.mod);
    if (e.lha) data = unpackLha(data, e.member);
    check(data);
    if (data.length !== e.size) throw new Error(`${e.file} : ${data.length} bytes, ${e.size} expected`);
    fs.writeFileSync(dest + ".part", data);
    fs.renameSync(dest + ".part", dest);
    return true;
}

/* }}} */

MANIFEST.orbit = MANIFEST.helios;

// Check each level before descending. Junctions can point outside the project.
function localFile(dir, ...parts) {
    const file = path.resolve(dir, ...parts);
    if (!file.startsWith(dir + path.sep)) throw Error("Invalid output path");
    let here = ROOT;
    for (const name of path.relative(ROOT, file).split(path.sep)) {
        here = path.join(here, name);
        const stat = fs.lstatSync(here, { throwIfNoEntry: false });
        if (stat?.isSymbolicLink()) throw Error("Refusing to write through a link: " + here);
        if (!stat && here !== file) fs.mkdirSync(here);
    }
    const partial = fs.lstatSync(file + ".part", { throwIfNoEntry: false });
    if (partial?.isSymbolicLink() || partial?.nlink > 1) throw Error("Invalid staging file");
    return file;
}

async function main() {
    const args = process.argv.slice(2);
    const list = args.includes("--list");
    const demos = args.filter((arg) => arg !== "--list");
    if (list && !demos.length) demos.push(...Object.keys(MANIFEST));
    if (!demos.length || (!list && demos.length !== 1) ||
        demos.some((d) => !Object.hasOwn(destinations, d)))
        throw Error("Choose one demo: " + Object.keys(destinations).join(", ") + " [--list]");
    let total = 0, fetched = 0;
    for (const demo of demos) {
        const dir = path.join(ROOT, destinations[demo], "assets");
        let demoSize = 0;
        for (const e of MANIFEST[demo]) {
            if (e.file) {
                // a module : checked before it's written
                demoSize += e.size;
                if (list) { console.log(`${demo.padEnd(11)} ${path.join("mods", e.file).padEnd(48)} ${(e.size / 1e6).toFixed(1).padStart(8)} MB`); continue; }
                try {
                    if (await fetchModule(e, dir)) { fetched += e.size; console.log(`  ${path.join("mods", e.file)}`); }
                } catch (err) {
                    process.exitCode = 1;
                    console.error(`  skipped : ${err.message}`);
                }
                continue;
            }
            let sub, files;
            try {
                ({ dir: sub, files } = await resolveEntry(e));
            } catch (err) {
                process.exitCode = 1;
                console.error(`  skipped : ${err.message}`);
                continue;
            }
            const size = files.reduce((s, f) => s + (f.size || 0), 0);
            demoSize += size;
            if (list) { console.log(`${demo.padEnd(11)} ${sub.padEnd(48)} ${(size / 1e6).toFixed(1).padStart(8)} MB`); continue; }
            for (const f of files) {
                const dest = localFile(dir, sub, ...f.rel.split("/"));
                if (await download(f.url, dest, f.size)) { fetched += f.size || 0; console.log(`  ${path.join(sub, f.rel)}`); }
            }
        }
        total += demoSize;
        console.log(`${demo} : ${(demoSize / 1e6).toFixed(1)} MB`);
    }
    console.log(`Total ${(total / 1e6).toFixed(1)} MB${list ? "" : `, ${(fetched / 1e6).toFixed(1)} MB downloaded`}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
