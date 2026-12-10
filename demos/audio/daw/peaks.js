/*
    The waveforms are drawn by the GPU from two textures:

    - the samples of all the sources, one after the other (one float per texel);
    - their peaks: for each source, the minimum and the maximum of every 4, 16, 64... samples
      (level 1, 2, 3...), each level 4 times smaller than the one before.

    A texel is found from its address: x = address % WIDTH, y = address / WIDTH. Whatever the zoom,
    a pixel of a waveform then reads at most 5 texels of the level whose texels are 1 to 4 pixels wide.
*/
(function() {

const DAW = window.DAW = window.DAW || {};
const WIDTH = 4096, LEVELS = 8;

class Peaks {
    constructor(sources) {
        let sampleCount = 0, peakCount = 0;

        for (const source of sources) {
            source.base = sampleCount;
            source.levels = [{ base: sampleCount, count: source.length }];
            sampleCount += source.length;

            let count = source.length;
            for (let level = 1; level <= LEVELS; level++) {
                count = Math.ceil(count / 4);
                source.levels.push({ base: peakCount, count });
                peakCount += count;
            }
        }

        this.width = WIDTH;
        this.levels = LEVELS;
        this.sampleRows = Math.max(1, Math.ceil(sampleCount / WIDTH));
        this.peakRows = Math.max(1, Math.ceil(peakCount / WIDTH));
        this.samples = new Float32Array(this.sampleRows * WIDTH);
        // Pairs: minimum, maximum
        this.peaks = new Float32Array(this.peakRows * WIDTH * 2);

        for (const source of sources) {
            this.samples.set(source.data, source.base);

            // Level 1 from the samples, the others from the level before
            let from = source.data, fromPairs = false, fromBase = 0, fromCount = source.length;
            for (let level = 1; level <= LEVELS; level++) {
                const { base, count } = source.levels[level], out = this.peaks;
                for (let i = 0; i < count; i++) {
                    let lo = Infinity, hi = -Infinity;
                    const end = Math.min(fromCount, i * 4 + 4);
                    for (let k = i * 4; k < end; k++) {
                        const a = fromPairs ? from[(fromBase + k) * 2] : from[k];
                        const b = fromPairs ? from[(fromBase + k) * 2 + 1] : a;
                        if (a < lo) lo = a;
                        if (b > hi) hi = b;
                    }
                    out[(base + i) * 2] = lo;
                    out[(base + i) * 2 + 1] = hi;
                }
                from = this.peaks;
                fromPairs = true;
                fromBase = base;
                fromCount = count;
            }
        }
    }

    // The level to draw with |spp| samples per pixel, and how many of its texels a pixel covers
    static levelFor(spp) {
        let level = 0, tpp = spp;
        while (tpp >= 4 && level < LEVELS) {
            tpp /= 4;
            level++;
        }
        return { level, tpp, scale: Math.pow(4, level) };
    }
}

DAW.Peaks = Peaks;

})();
