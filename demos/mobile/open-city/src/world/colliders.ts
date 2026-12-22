/*
 * What stops a car, a person, a shot or the camera: boxes along the axes (the buildings) and posts (circles), found
 * through a grid of cells of 16 m. Everything is flat arrays, made once: a query allocates nothing.
 *
 * A box has a top one can stand on, and a foot: what is lower than a step or higher than a head stops nobody.
 */

/* What is under the first is stepped over, what starts over the second is walked under */
const STEP = 0.4, HEAD = 1.8;
const BOX = 6, POST = 4;
const CELL = 16, X0 = -140, Z0 = -580, ACROSS = 48, DOWN = 73;

/* What a query found, given again at the next one */
export interface Contact {
    /* How far out it has to go, and in what direction */
    depth: number;
    nx: number;
    nz: number;
}

export class Colliders {
    readonly contact: Contact = { depth: 0, nx: 0, nz: 0 };
    private boxes: number[] = [];       /* min x, min z, max x, max z, top, foot */
    private posts: number[] = [];       /* x, z, radius, top */
    private cells: Int32Array = new Int32Array(0);
    /* Boxes by their index, posts by -1 - index */
    private items: Int32Array = new Int32Array(0);

    box(x: number, z: number, sx: number, sz: number, top: number, foot = -100): void {
        this.boxes.push(x - sx / 2, z - sz / 2, x + sx / 2, z + sz / 2, top, foot);
    }

    post(x: number, z: number, radius: number, top = 6): void {
        this.posts.push(x, z, radius, top);
    }

    /* Fills the grid, once everything is there */
    build(): void {
        const lists: number[][] = Array.from({ length: ACROSS * DOWN }, () => []);
        const put = (id: number, x0: number, z0: number, x1: number, z1: number): void => {
            for (let j = row(z0); j <= row(z1); j++) for (let i = column(x0); i <= column(x1); i++) lists[j * ACROSS + i].push(id);
        };
        for (let b = 0; b < this.boxes.length; b += BOX) put(b / BOX, this.boxes[b], this.boxes[b + 1], this.boxes[b + 2], this.boxes[b + 3]);
        for (let p = 0; p < this.posts.length; p += POST) {
            const x = this.posts[p], z = this.posts[p + 1], r = this.posts[p + 2];
            put(-1 - p / POST, x - r, z - r, x + r, z + r);
        }
        this.cells = new Int32Array(lists.length + 1);
        this.items = new Int32Array(lists.reduce((n, list) => n + list.length, 0));
        let at = 0;
        lists.forEach((list, i) => {
            this.cells[i] = at;
            for (const id of list) this.items[at++] = id;
        });
        this.cells[lists.length] = at;
    }

    /* The deepest thing a circle is in, for who has its feet at y, in this.contact; false when it's free */
    touch(x: number, z: number, radius: number, y = 0): boolean {
        const c = this.contact;
        c.depth = 0;
        for (let j = row(z - radius); j <= row(z + radius); j++) {
            for (let i = column(x - radius); i <= column(x + radius); i++) {
                const cell = j * ACROSS + i;
                for (let k = this.cells[cell]; k < this.cells[cell + 1]; k++) {
                    const id = this.items[k];
                    if (id >= 0) {
                        const b = id * BOX;
                        if (this.boxes[b + 4] > y + STEP && this.boxes[b + 5] < y + HEAD) this.touchBox(b, x, z, radius);
                    } else if (this.posts[(-1 - id) * POST + 3] > y + STEP) this.touchPost((-1 - id) * POST, x, z, radius);
                }
            }
        }
        return c.depth > 0;
    }

    /* The highest top at a place that isn't over a height: what one stands on; -Infinity without */
    top(x: number, z: number, below: number): number {
        const cell = row(z) * ACROSS + column(x);
        let best = -Infinity;
        for (let k = this.cells[cell]; k < this.cells[cell + 1]; k++) {
            const b = this.items[k] * BOX;
            if (b < 0 || this.boxes[b + 4] > below || this.boxes[b + 4] <= best) continue;
            if (x > this.boxes[b] && z > this.boxes[b + 1] && x < this.boxes[b + 2] && z < this.boxes[b + 3]) best = this.boxes[b + 4];
        }
        return best;
    }

    /* How far a ray goes before a box: what the camera asks, and a shot */
    cast(x: number, y: number, z: number, dx: number, dy: number, dz: number, length: number): number {
        const steps = Math.ceil(length / 0.5);
        for (let s = 1; s <= steps; s++) {
            const t = Math.min(length, s * 0.5), px = x + dx * t, py = y + dy * t, pz = z + dz * t;
            const cell = row(pz) * ACROSS + column(px);
            for (let k = this.cells[cell]; k < this.cells[cell + 1]; k++) {
                const b = this.items[k] * BOX;
                if (b < 0 || py > this.boxes[b + 4] || py < this.boxes[b + 5]) continue;
                if (px > this.boxes[b] && pz > this.boxes[b + 1] && px < this.boxes[b + 2] && pz < this.boxes[b + 3]) return Math.max(0, t - 0.5);
            }
        }
        return length;
    }

    private touchBox(b: number, x: number, z: number, radius: number): void {
        const x0 = this.boxes[b], z0 = this.boxes[b + 1], x1 = this.boxes[b + 2], z1 = this.boxes[b + 3];
        const qx = x < x0 ? x0 : x > x1 ? x1 : x, qz = z < z0 ? z0 : z > z1 ? z1 : z, dx = x - qx, dz = z - qz;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d >= radius) return;
        if (d > 1e-4) {
            this.keep(radius - d, dx / d, dz / d);
            return;
        }
        /* Its center is inside: out by the closest side */
        const left = x - x0, right = x1 - x, near = z - z0, far = z1 - z, least = Math.min(left, right, near, far);
        this.keep(least + radius, least == left ? -1 : least == right ? 1 : 0, least == left || least == right ? 0 : least == near ? -1 : 1);
    }

    private touchPost(p: number, x: number, z: number, radius: number): void {
        const dx = x - this.posts[p], dz = z - this.posts[p + 1], d = Math.sqrt(dx * dx + dz * dz), r = this.posts[p + 2] + radius;
        if (d < r) this.keep(r - d, d > 1e-4 ? dx / d : 1, d > 1e-4 ? dz / d : 0);
    }

    private keep(depth: number, nx: number, nz: number): void {
        const c = this.contact;
        if (depth > c.depth) { c.depth = depth; c.nx = nx; c.nz = nz; }
    }
}

function column(x: number): number {
    const i = Math.floor((x - X0) / CELL);
    return i < 0 ? 0 : i >= ACROSS ? ACROSS - 1 : i;
}

function row(z: number): number {
    const j = Math.floor((z - Z0) / CELL);
    return j < 0 ? 0 : j >= DOWN ? DOWN - 1 : j;
}
