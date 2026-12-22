/*
 * The dressed adults of the Microsoft Rocketbox library (MIT license, Copyright (c) 2020 Microsoft): from their FBX
 * files to the parts, the shapes and the bones of the file of the bodies.
 */
import { readFileSync } from "node:fs";
import { BONES, BONE_PARENT, Bone, Joint, T_POSE } from "../../src/animation/skeleton.ts";
import { Material } from "../../src/gpu/meshes/people/body-file.ts";
import type { Bones, Shape, Topology } from "./bodies.ts";
import { FbxScene, child, parseFbx } from "./fbx.ts";
import type { FbxNode } from "./fbx.ts";
import { add, around, between, cross, heading, lerp, multiply, rotate, sub, unit } from "./quat.ts";
import type { Quat, V3 } from "./quat.ts";

/* The name each of our bones has there; the ones of the right side by their first letters */
const NAMES: Partial<Record<Bone, string>> = {
    [Bone.Hips]: "Pelvis", [Bone.Spine]: "Spine", [Bone.Spine1]: "Spine1", [Bone.Chest]: "Spine2", [Bone.Neck]: "Neck", [Bone.Head]: "Head", [Bone.Jaw]: "MJaw", [Bone.EyeL]: "LEye", [Bone.EyeR]: "REye",
    [Bone.ClavicleL]: "L Clavicle", [Bone.ArmL]: "L UpperArm", [Bone.ForearmL]: "L Forearm", [Bone.HandL]: "L Hand", [Bone.ClavicleR]: "R Clavicle", [Bone.ArmR]: "R UpperArm", [Bone.ForearmR]: "R Forearm", [Bone.HandR]: "R Hand",
    [Bone.ThighL]: "L Thigh", [Bone.CalfL]: "L Calf", [Bone.FootL]: "L Foot", [Bone.ToeL]: "L Toe0", [Bone.ThighR]: "R Thigh", [Bone.CalfR]: "R Calf", [Bone.FootR]: "R Foot", [Bone.ToeR]: "R Toe0",
    [Bone.LidTopL]: "LEyeBlinkTop", [Bone.LidLowL]: "LEyeBlinkBottom", [Bone.LidTopR]: "REyeBlinkTop", [Bone.LidLowR]: "REyeBlinkBottom", [Bone.BrowInL]: "LInnerEyebrow", [Bone.BrowOutL]: "LOuterEyebrow", [Bone.BrowInR]: "RInnerEyebrow", [Bone.BrowOutR]: "ROuterEyebrow",
    [Bone.BrowMid]: "MMiddleEyebrow", [Bone.LipTop]: "MUpperLip", [Bone.LipTopL]: "LUpperlip", [Bone.LipTopR]: "RUpperlip", [Bone.SnarlL]: "LCaninus", [Bone.SnarlR]: "RCaninus", [Bone.CornerL]: "LMouthCorner", [Bone.CornerR]: "RMouthCorner", [Bone.CheekL]: "LCheek", [Bone.CheekR]: "RCheek",
    [Bone.MasseterL]: "LMasseter", [Bone.MasseterR]: "RMasseter", [Bone.Nose]: "MNose", [Bone.LipLow]: "MBottomLip", [Bone.LipLowL]: "LMouthBottom", [Bone.LipLowR]: "RMouthBottom", [Bone.Tongue]: "MTongue"
};
for (const [side, first] of [["L", Bone.FingersL], ["R", Bone.FingersR]] as const) for (let f = 0; f < 5; f++) for (let e = 0; e < 3; e++) NAMES[first + f * 3 + e as Bone] = `${side} Finger${f}${e || ""}`;

const CM = 0.01;
const numbers = (node: FbxNode | undefined): ArrayLike<number> => node!.values.find((v) => typeof v == "object") as Float64Array | Int32Array;

/* The picture a part has */
export type Look = "body" | "head" | "hat" | "opacity" | "equipment" | "glasses";
export interface Person { bones: Bones; parts: { topology: Topology; shape: Shape; look: Look }[]; height: number }

export function readPerson(path: string): Person {
    const scene = new FbxScene(parseFbx(readFileSync(path) as Uint8Array<ArrayBuffer>)), geometry = scene.all("Geometry", "Mesh").sort((a, b) => numbers(child(b, "Vertices")).length - numbers(child(a, "Vertices")).length)[0], model = scene.above(geometry, "Model")[0];
    const names = new Map(Object.entries(NAMES).map(([bone, name]) => [name!.toLowerCase(), +bone])), points = numbers(child(geometry, "Vertices")), count = points.length / 3;
    const bind: (V3 | null)[] = Array(BONES).fill(null), weights: [number, number][][] = Array.from({ length: count }, () => []);
    let into: number[] | null = null;
    for (const cluster of scene.below(scene.below(geometry, "Deformer")[0], "Deformer")) {
        const name = FbxScene.nameOf(scene.below(cluster, "Model")[0]).replace(/^Bip\d+ ?/, "").toLowerCase(), bone = names.get(name) ?? (name.includes("toe") ? Bone.ToeL : Bone.Hips), at = numbers(child(cluster, "TransformLink")), list = child(cluster, "Indexes"), much = child(cluster, "Weights");
        if (names.has(name)) bind[bone] = [at[12] * CM, at[13] * CM, at[14] * CM];
        /* From the mesh to the world: what the bone does to the place the mesh had for it */
        if (!into) into = product(at, numbers(child(cluster, "Transform")));
        if (list && much) for (let i = 0; i < numbers(list).length; i++) weights[numbers(list)[i]].push([bone, numbers(much)[i]]);
    }
    const m = into!, places = Array.from({ length: count }, (_, i): V3 => { const [x, y, z] = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]; return [0, 1, 2].map((k) => (m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]) * CM) as unknown as V3; });
    const bones = complete(bind), materials = scene.below(model, "Material").map((q) => FbxScene.nameOf(q).toLowerCase());
    const spread = weights.map((list, i) => share(list, places[i], bones.bind));

    const index = numbers(child(geometry, "PolygonVertexIndex")), normals = numbers(child(child(geometry, "LayerElementNormal"), "Normals")), layer = child(geometry, "LayerElementUV")!, uv = numbers(child(layer, "UV")), uvAt = numbers(child(layer, "UVIndex")), which = numbers(child(child(geometry, "LayerElementMaterial"), "Materials"));
    const soups = new Map<string, Soup>();
    for (let i = 0, face = 0, start = 0; i < index.length; i++) {
        if (index[i] >= 0) continue;
        const name = materials[which.length > 1 ? which[face] : which[0]] || "";
        /* What it holds comes from elsewhere, and the glasses have a picture of their own, which nothing else needs */
        if (name.includes("pistol") || name.includes("glasses")) { start = i + 1; face++; continue; }
        const look: Look = name.includes("_hat") ? "hat" : name.includes("head") ? "head" : name.includes("opacity") ? "opacity" : name.includes("equipment") ? "equipment" : "body", corners: number[] = [];
        const eye = look == "head" && [start, start + 1, start + 2].every((c) => { const v = index[c] < 0 ? ~index[c] : index[c]; return weights[v].length > 0 && weights[v].every(([b]) => b == Bone.EyeL || b == Bone.EyeR); }), key = eye ? "eye" : look;
        const soup = soups.get(key) || soups.set(key, new Soup(look)).get(key)!;
        for (let c = start; c <= i; c++) {
            const v = index[c] < 0 ? ~index[c] : index[c], n = [0, 1, 2].map((k) => m[k] * normals[c * 3] + m[4 + k] * normals[c * 3 + 1] + m[8 + k] * normals[c * 3 + 2]) as unknown as V3;
            corners.push(soup.vertex(v, places[v], unit(n), uv[uvAt[c] * 2], uv[uvAt[c] * 2 + 1], spread[v]));
        }
        for (let c = 2; c < corners.length; c++) soup.triangles.push(corners[0], corners[c - 1], corners[c]);
        start = i + 1; face++;
    }
    const kind = { eye: Material.Eye, head: Material.Skin, body: Material.Cloth, equipment: Material.Gear, hat: Material.Gear, opacity: Material.Hair } as Record<string, Material>;
    return {
        bones, height: Math.max(...places.map((p) => p[1])),
        parts: [...soups].map(([key, soup]) => ({ look: soup.look, topology: soup.topology(key, kind[key]), shape: soup.shape }))
    };
}

/* What a part is gathered in: a vertex for each place, normal and place in the picture */
class Soup {
    private readonly names = new Map<string, number>();
    private readonly positions: number[] = []; private readonly normals: number[] = []; private readonly uv: number[] = []; private readonly joints: number[] = []; private readonly weights: number[] = [];
    readonly triangles: number[] = [];
    constructor(readonly look: Look) {}
    vertex(name: number, p: V3, n: V3, u: number, v: number, four: [number, number][]): number {
        const key = `${name} ${n.map((q) => q.toFixed(2)).join()} ${u.toFixed(4)} ${v.toFixed(4)}`, known = this.names.get(key);
        if (known !== undefined) return known;
        const at = this.positions.length / 3;
        this.names.set(key, at);
        this.positions.push(...p); this.normals.push(...n); this.uv.push(u - Math.floor(u), 1 - (v - Math.floor(v)));
        for (let c = 0; c < 4; c++) { this.joints.push(four[c]?.[0] ?? 0); this.weights.push(four[c]?.[1] ?? 0); }
        return at;
    }
    topology(name: string, material: Material): Topology { return { name, material, uv: new Float32Array(this.uv), joints: new Uint8Array(this.joints), weights: new Float32Array(this.weights), levels: [new Uint32Array(this.triangles)] }; }
    get shape(): Shape { return { positions: new Float32Array(this.positions), normals: new Float32Array(this.normals) }; }
}

function product(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
    const out = Array(16).fill(0) as number[];
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return out;
}

/* A hand turns half of its forearm with it, a shoulder half of its arm: what is far from the joint follows less */
function share(list: [number, number][], p: V3, bind: readonly V3[]): [number, number][] {
    const out = new Map<number, number>(), put = (b: number, w: number): void => { out.set(b, (out.get(b) || 0) + w); };
    for (const [b, w] of list) {
        const twist = b == Bone.ForearmL || b == Bone.ForearmR || b == Bone.ArmL || b == Bone.ArmR || b == Bone.ThighL || b == Bone.ThighR;
        if (!twist) { put(b, w); continue; }
        const from = bind[b], to = bind[b + 2], d = sub(to, from), t = Math.min(1, Math.max(0, ((p[0] - from[0]) * d[0] + (p[1] - from[1]) * d[1] + (p[2] - from[2]) * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2)));
        const forearm = b == Bone.ForearmL || b == Bone.ForearmR, k = forearm ? Math.min(1, t * 1.25) : 1 - t;
        put(b, w * (1 - k)); put(b + 1, w * k);
    }
    const four = [...out].filter(([, w]) => w > 0.002).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = four.reduce((s, [, w]) => s + w, 0) || 1;
    return four.length ? four.map(([b, w]) => [b, w / sum]) : [[Bone.Hips, 1]];
}

/* The bones the library doesn't have, then the T pose: how each one turns to it, and where it is then */
function complete(found: (V3 | null)[]): Bones {
    const at = found as V3[], missing = (b: Bone): boolean => !at[b];
    for (const [a, t, b] of [[Bone.ArmL, Bone.ArmTwistL, Bone.ForearmL], [Bone.ArmR, Bone.ArmTwistR, Bone.ForearmR], [Bone.ForearmL, Bone.ForearmTwistL, Bone.HandL], [Bone.ForearmR, Bone.ForearmTwistR, Bone.HandR], [Bone.ThighL, Bone.ThighTwistL, Bone.CalfL], [Bone.ThighR, Bone.ThighTwistR, Bone.CalfR]]) at[t] = lerp(at[a], at[b], 0.5);
    at[Bone.Back] = add(at[Bone.Head], [0, 0.06, -0.08]); at[Bone.Front] = add(at[Bone.Chest], [0, 0.04, 0.09]); at[Bone.Hem] = add(at[Bone.Hips], [0, 0.06, 0]);
    for (let b = 0; b < BONES; b++) if (missing(b)) throw new Error(`No bone for ${Bone[b]}`);
    const turn: Quat[] = Array.from({ length: BONES }, (): Quat => [0, 0, 0, 1]), t = (j: Joint): V3 => [...T_POSE[j]] as V3;
    for (const [left, clavicle] of [[true, Bone.ClavicleL], [false, Bone.ClavicleR]] as const) {
        const arm = clavicle + 1, fore = clavicle + 3, hand = clavicle + 5, finger = clavicle + 6, side = left ? 1 : -1, along: V3 = [side, 0, 0];
        turn[arm] = turn[arm + 1] = between(sub(at[fore], at[arm]), sub(t(left ? Joint.ForearmL : Joint.ForearmR), t(left ? Joint.ArmL : Joint.ArmR)));
        turn[fore] = between(sub(at[hand], at[fore]), along);
        /* The palm looks down: the fingers from the first to the last go back */
        const out = unit(sub(at[finger + 6], at[hand])), row = sub(at[finger + 3], at[finger + 12]), up = unit(cross(row, out)), first = between(out, along), after = rotate(first, up);
        const roll = Math.atan2(side * after[2], side * after[1]);
        turn[hand] = multiply(around([1, 0, 0], -roll), first);
        /* The forearm turns with it halfway */
        turn[fore + 1] = turn[fore];
        for (let f = 0; f < 5; f++) for (let e = 0; e < 3; e++) {
            const b = finger + f * 3 + e, a = e < 2 ? at[b] : at[b - 1], c = e < 2 ? at[b + 1] : at[b], d = rotate(turn[hand], unit(sub(c, a)));
            /* A finger is straight in the T pose; the thumb keeps its own way */
            turn[b] = f ? multiply(between(d, unit([side, 0, d[2] * 0.6])), turn[hand]) : turn[hand];
        }
    }
    for (const [thigh, hip, knee, foot] of [[Bone.ThighL, Joint.ThighL, Joint.CalfL, Joint.FootL], [Bone.ThighR, Joint.ThighR, Joint.CalfR, Joint.FootR]] as const) {
        turn[thigh] = turn[thigh + 1] = between(sub(at[thigh + 2], at[thigh]), sub(t(knee), t(hip)));
        turn[thigh + 2] = between(sub(at[thigh + 3], at[thigh + 2]), sub(t(foot), t(knee)));
        /* The sole stays flat: only where the toes go */
        const d = sub(at[thigh + 4], at[thigh + 3]), g = sub(t(foot + 1), t(foot));
        turn[thigh + 3] = turn[thigh + 4] = heading(Math.atan2(g[0], g[2]) - Math.atan2(d[0], d[2]));
    }
    const rest: V3[] = [];
    for (let b = 0; b < BONES; b++) {
        const p = BONE_PARENT[b];
        rest.push(p < 0 ? [...at[b]] as V3 : add(rest[p], rotate(turn[p], sub(at[b], at[p]))));
    }
    return { rest, bind: at, turn };
}
