/*
 * The walls nothing is seen through: the boxes of the buildings, by which the GPU leaves out what is behind them. A box
 * is never bigger than what is drawn.
 */
const FLOATS = 8;

export class Occluders {
    count = 0;
    private data = new Float32Array(1024 * FLOATS);

    /* By its center on the ground */
    box(x: number, z: number, w: number, d: number, top: number): void {
        const o = this.count++ * FLOATS;
        if (o == this.data.length) {
            const more = new Float32Array(o * 2);
            more.set(this.data);
            this.data = more;
        }
        const { data } = this;
        data[o] = x - w / 2; data[o + 1] = z - d / 2; data[o + 2] = x + w / 2; data[o + 3] = z + d / 2; data[o + 4] = top;
    }

    /* The two corners, then the height of its top; as the shader reads them */
    get boxes(): Float32Array<ArrayBuffer> { return this.data.slice(0, Math.max(1, this.count) * FLOATS); }
}
