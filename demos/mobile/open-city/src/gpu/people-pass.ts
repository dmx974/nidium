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
import { P } from "./person-record.ts";
import type { Scene } from "./scene.ts";
import type { SceneGroup } from "./scene-group.ts";

const { platform } = require("OS");

/* The part of the height of the picture a person takes, under which the next level is enough */
const LEVELS = [0.9, 0.32, 0.1], LEVEL_COUNT = 4;
/* Meters from the player where nobody casts a shadow anymore */
const SHADOWS = 60;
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
    private seen!: PeopleList; private casting!: PeopleList;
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
        this.lists = gpu.buffer("lists of the people", MOST_DRAWN * 8, GPUBufferUsage.VERTEX);
        this.layout = gpu.layout("people", GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, ["read", "read", "uniform", "read"]);
        this.group = gpu.group("people", this.layout, [{ buffer: this.people }, { buffer: this.motion.bones }, { buffer: this.turn }, { buffer: this.dresses }]);
        this.pictures = new PeoplePictures(gpu, mipmaps, platform == "ios");
    }

    async prepare(scene: SceneGroup): Promise<void> {
        const [bodies, clips] = await Promise.all([readFile("assets/people.bin"), readFile("assets/motion.bin")]), file = readBodies(bodies), { looks, named } = file.head;
        this.wardrobe = new Wardrobe(file.head, MAX_PEOPLE);
        this.seen = new PeopleList(looks.length * 2 * LEVEL_COUNT); this.casting = new PeopleList(looks.length * 2 * LEVEL_COUNT);
        this.meshes = new PeopleMeshes(this.gpu, file, this.pictures, platform == "ios");
        /* Who is played is seen first */
        const names = (look: number, body: boolean): string[] => (body ? looks[look].body : looks[look].head).map((part) => part.picture), { head, body } = named[0], all = looks.flatMap((_, i) => [...names(i, false), ...names(i, true)]);
        const order = [...new Set([...names(head, false), ...names(body, true), ...all])].filter((name) => name);
        await Promise.all([
            this.pictures.prepare(order, new Set([...names(head, false), ...names(body, true)]).size - 1),
            this.motion.prepare(readLibrary(clips), file.bones), this.meshes.prepare(scene, this.layout, [head * 2, body * 2 + 1])
        ]);
    }

    send(scene: Scene): void {
        this.meshes.work(REFINES);
        const { queue } = this.gpu.device, { people, peopleCount } = scene, { seen, casting, wardrobe } = this;
        seen.clear(); casting.clear();
        this.meshes.triangles = 0;
        if (!peopleCount) return;
        const { eye, forward, player } = scene, tall = 1.75 / Math.tan(scene.fov / 2) / 2, { x: ex, y: ey, z: ez } = eye, { x: fx, y: fy, z: fz } = forward;
        for (let i = 0, o = 0; i < peopleCount; i++, o += PERSON_FLOATS) {
            const py = people[o + 1];
            if (py < -100) continue;
            this.dress(people, o, i);
            const px = people[o], pz = people[o + 2], x = px - ex, y = py + 0.9 - ey, z = pz - ez, ahead = x * fx + y * fy + z * fz, size = tall / Math.max(0.3, Math.sqrt(x * x + y * y + z * z));
            const level = size > LEVELS[0] ? 0 : size > LEVELS[1] ? 1 : size > LEVELS[2] ? 2 : 3, head = wardrobe.heads[i] << 3, body = wardrobe.bodies[i] << 3 | 4;
            if (ahead > -1.2) { seen.add(i, head | level); seen.add(i, body | level); }
            const dx = px - player.x, dz = pz - player.z;
            if (dx * dx + dz * dz < SHADOWS * SHADOWS) { const shade = level ? Math.min(LEVEL_COUNT - 1, level + 1) : 0; casting.add(i, head | shade); casting.add(i, body | shade); }
        }
        seen.gather(); casting.gather();
        queue.writeBuffer(this.people, 0, people, 0, peopleCount * PERSON_FLOATS);
        queue.writeBuffer(this.lists, 0, seen.people, 0, seen.count);
        queue.writeBuffer(this.lists, MOST_DRAWN * 4, casting.people, 0, casting.count);
        /* On its own, before the frame: who draws doesn't have to know */
        const encoder = this.gpu.device.createCommandEncoder({ label: "people" });
        this.motion.run(encoder, scene);
        this.turnNumbers[0] = this.motion.half * MAX_PEOPLE; this.turnNumbers[1] = (1 - this.motion.half) * MAX_PEOPLE;
        queue.writeBuffer(this.turn, 0, this.turnNumbers);
        queue.submit([encoder.finish()]);
    }

    draw(pass: GPURenderPassEncoder, shadow: boolean): void {
        const list = shadow ? this.casting : this.seen;
        if (!list.count) return;
        pass.setBindGroup(1, this.group);
        pass.setVertexBuffer(1, this.lists, shadow ? MOST_DRAWN * 4 : 0);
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
