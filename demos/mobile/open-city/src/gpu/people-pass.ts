/*
 * The people: who is seen and in how much detail is chosen here (they are few), the GPU moves them
 * (src/animation/motion-pass.ts) and their bodies follow their bones in the vertex shader.
 */
import { MotionPass } from "../animation/motion-pass.ts";
import { readLibrary } from "../animation/library.ts";
import type { Gpu } from "./gpu.ts";
import { MAX_PEOPLE, PERSON_FLOATS } from "./limits.ts";
import { readBodies } from "./meshes/people/body-file.ts";
import { DRESS_FLOATS, Wardrobe } from "./meshes/people/wardrobe.ts";
import { MOST_DRAWN, PeopleList } from "./people-list.ts";
import { PeopleMeshes } from "./people-meshes.ts";
import { PeoplePictures } from "./people-pictures.ts";
import type { Mipmaps } from "./mipmaps.ts";
import { PeopleShadows } from "./people-shadows.ts";
import { P } from "./person-record.ts";
import type { Scene } from "./scene.ts";
import type { SceneGroup } from "./scene-group.ts";

const { platform } = require("OS");

/* The part of the height of the picture a person takes, under which the next level is enough */
const LEVELS = [0.9, 0.32, 0.1], LEVEL_COUNT = 4;
/* Half of a body, on its feet or on the ground */
const BODY = 1.4;
/* Milliseconds a frame gives to the finer levels while they are made, in the first seconds */
const REFINES = 3;

export class PeoplePass {
    readonly people: GPUBuffer;
    private readonly motion: MotionPass;
    private readonly layout: GPUBindGroupLayout;
    private readonly group: GPUBindGroup;
    private readonly turn: GPUBuffer;
    private readonly turnNumbers = new Uint32Array(4);
    private readonly lists: GPUBuffer;
    private readonly dresses: GPUBuffer;
    private readonly pictures: PeoplePictures;
    private seen!: PeopleList; private shadows!: PeopleShadows;
    private wardrobe!: Wardrobe;
    private meshes!: PeopleMeshes;
    /* Who each record was dressed as */
    private readonly dressed = new Float64Array(MAX_PEOPLE).fill(NaN);
    private readonly sizes = new Float32Array(MAX_PEOPLE);
    /* Triangles of the last frame, for who measures */
    get triangles(): number { return this.meshes.triangles; }

    constructor(private readonly gpu: Gpu, mipmaps: Mipmaps) {
        this.people = gpu.buffer("people", MAX_PEOPLE * PERSON_FLOATS * 4, GPUBufferUsage.STORAGE);
        this.dresses = gpu.buffer("looks of the people", MAX_PEOPLE * DRESS_FLOATS * 4, GPUBufferUsage.STORAGE);
        this.motion = new MotionPass(gpu, this.people);
        this.turn = gpu.uniform("turn of the people", 4);
        this.lists = gpu.buffer("lists of the people", MOST_DRAWN * 4 * 5, GPUBufferUsage.VERTEX);
        this.layout = gpu.layout("people", GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, ["read", "read", "uniform", "read"]);
        this.group = gpu.group("people", this.layout, [{ buffer: this.people }, { buffer: this.motion.bones }, { buffer: this.turn }, { buffer: this.dresses }]);
        this.pictures = new PeoplePictures(gpu, mipmaps, platform == "ios");
    }

    async prepare(scene: SceneGroup): Promise<void> {
        const [bodies, clips] = await Promise.all([readFile("assets/people.bin"), readFile("assets/motion.bin")]), file = readBodies(bodies), { looks, named } = file.head;
        this.wardrobe = new Wardrobe(file.head, MAX_PEOPLE);
        this.seen = new PeopleList(looks.length * 2 * LEVEL_COUNT); this.shadows = new PeopleShadows(looks.length * 2 * LEVEL_COUNT);
        this.meshes = new PeopleMeshes(this.gpu, file, this.pictures, platform == "ios");
        /* Who is played is seen first */
        const names = (look: number, body: boolean): string[] => (body ? looks[look].body : looks[look].head).map((part) => part.picture), { head, body } = named[0], all = looks.flatMap((_, i) => [...names(i, false), ...names(i, true)]);
        const order = [...new Set([...names(head, false), ...names(body, true), ...all])].filter((name) => name);
        await Promise.all([
            this.pictures.prepare(order, new Set([...names(head, false), ...names(body, true)]).size - 1),
            this.motion.prepare(readLibrary(clips), file.bones), this.meshes.prepare(scene, this.layout, [head * 2, body * 2 + 1])
        ]);
    }

    /* aspect: the width of the picture over its height, for who is out of its sides not to be drawn; a wide one until it's told */
    send(scene: Scene, aspect = 4): void {
        this.meshes.work(REFINES);
        const { queue } = this.gpu.device, { people, peopleCount } = scene, { seen, shadows, wardrobe } = this;
        seen.clear(); shadows.clear(scene);
        this.meshes.triangles = 0;
        if (!peopleCount) return;
        const { eye, forward } = scene, tall = 1.75 / Math.tan(scene.fov / 2) / 2, { x: ex, y: ey, z: ez } = eye, { x: fx, y: fy, z: fz } = forward;
        const half = Math.atan(Math.tan(scene.fov / 2) * aspect), wide = Math.sin(half), narrow = Math.cos(half), flat = 1 / Math.max(1e-3, Math.hypot(fx, fz)), rx = -fz * flat, rz = fx * flat;
        for (let i = 0, o = 0; i < peopleCount; i++, o += PERSON_FLOATS) {
            const py = people[o + 1];
            if (py < -100) continue;
            this.dress(people, o, i);
            const px = people[o], pz = people[o + 2], x = px - ex, y = py + 0.9 - ey, z = pz - ez, ahead = x * fx + y * fy + z * fz, size = tall / Math.max(0.3, Math.sqrt(x * x + y * y + z * z));
            const level = size > LEVELS[0] ? 0 : size > LEVELS[1] ? 1 : size > LEVELS[2] ? 2 : 3, head = wardrobe.heads[i] << 3, body = wardrobe.bodies[i] << 3 | 4;
            if (ahead > -BODY && Math.abs(x * rx + z * rz) * narrow - ahead * wide < BODY) { seen.add(i, head | level); seen.add(i, body | level); }
            shadows.add(i, px, py + 0.9, pz, head, body, level);
        }
        seen.gather();
        queue.writeBuffer(this.people, 0, people, 0, peopleCount * PERSON_FLOATS);
        queue.writeBuffer(this.lists, 0, seen.people, 0, seen.count);
        shadows.send(queue, this.lists, MOST_DRAWN * 4);
        /* On its own, before the frame: who draws doesn't have to know */
        const encoder = this.gpu.device.createCommandEncoder({ label: "people" });
        this.motion.run(encoder, scene);
        this.turnNumbers[0] = this.motion.half * MAX_PEOPLE; this.turnNumbers[1] = (1 - this.motion.half) * MAX_PEOPLE;
        queue.writeBuffer(this.turn, 0, this.turnNumbers);
        queue.submit([encoder.finish()]);
    }

    /* cascade: which map of the shadows it is; left out, everybody is in it */
    draw(pass: GPURenderPassEncoder, shadow: boolean, cascade = 2): void {
        const list = shadow ? this.shadows.lists[cascade] : this.seen;
        if (!list.count) return;
        pass.setBindGroup(1, this.group);
        pass.setVertexBuffer(1, this.lists, shadow ? MOST_DRAWN * 4 * (1 + cascade) : 0);
        this.meshes.draw(pass, list, shadow);
    }

    /* Again when somebody else has the record */
    private dress(people: Float32Array, o: number, i: number): void {
        const key = people[o + P.Seed] * 4096 + people[o + P.Outfit] * 128 + people[o + P.Costume] * 2 + people[o + P.Body];
        if (this.dressed[i] !== key) {
            this.dressed[i] = key;
            this.sizes[i] = this.wardrobe.dress(people, o, i);
            this.gpu.device.queue.writeBuffer(this.dresses, i * DRESS_FLOATS * 4, this.wardrobe.dresses, i * DRESS_FLOATS, DRESS_FLOATS);
        }
        /* For the motion: how tall it is, and which skeleton it has */
        people[o + P.Free0] = this.sizes[i]; people[o + P.Free1] = people[o + P.Body] > 0.5 ? 1 : 0;
    }
}

function readFile(path: string): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => File.read(path, (error, content) => error ? reject(new Error(`${path}: ${error}`)) : resolve(content as ArrayBuffer)));
}
