/*
    The voices. Mono, 16 kHz, IMA ADPCM (4 bits per sample) in a standard WAV file: 8 KB per second, small enough to
    send as it is, and any player reads it. The encoder takes the samples as they come from the microphone.
*/

export const RATE = 16000;

const BLOCK = 512;
const PER_BLOCK = (BLOCK - 4) * 2 + 1;
const HEADER = 60;
const INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];
const STEP = new Int32Array([
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
    130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060,
    1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
    7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767
]);

const clamp16 = (v: number): number => (v > 32767 ? 32767 : v < -32768 ? -32768 : v);
const clampIndex = (v: number): number => (v < 0 ? 0 : v > 88 ? 88 : v);

/* What a code adds to the prediction, for the step it was made with */
function deltaOf(code: number, step: number): number {
    let delta = step >> 3;
    if (code & 4) delta += step;
    if (code & 2) delta += step >> 1;
    if (code & 1) delta += step >> 2;
    return code & 8 ? -delta : delta;
}

export class VoiceEncoder {
    private blocks: Uint8Array[] = [];
    private pending = new Float32Array(PER_BLOCK);
    private filled = 0;
    private index = 0;
    private samples = 0;
    /* The loudest sample of each 1/20 s: the waveform of the bubble */
    private peaks: number[] = [];
    private peak = 0;
    private counted = 0;

    get duration(): number {
        return this.samples / RATE;
    }

    push(samples: Float32Array): void {
        for (let i = 0; i < samples.length; i++) {
            const s = samples[i];
            this.peak = Math.max(this.peak, Math.abs(s));
            if (++this.counted >= RATE / 20) {
                this.peaks.push(this.peak);
                this.peak = 0;
                this.counted = 0;
            }
            this.pending[this.filled++] = s;
            if (this.filled == PER_BLOCK) {
                this.flush();
            }
        }
        this.samples += samples.length;
    }

    /* The waveform as |bars| characters, 0 to v: what a message carries of its sound */
    wave(bars = 44): string {
        return waveOf(this.peaks, bars);
    }

    /* The file */
    finish(): ArrayBuffer {
        if (this.filled) {
            this.pending.fill(0, this.filled);
            this.flush();
        }

        const size = this.blocks.length * BLOCK;
        const out = new Uint8Array(HEADER + size);
        writeHeader(out, size, this.samples);
        this.blocks.forEach((block, i) => out.set(block, HEADER + i * BLOCK));

        return out.buffer as ArrayBuffer;
    }

    private flush(): void {
        const out = new Uint8Array(BLOCK);
        let predicted = clamp16(Math.round(this.pending[0] * 32767));
        let index = this.index;

        out[0] = predicted & 255;
        out[1] = (predicted >> 8) & 255;
        out[2] = index;

        for (let i = 1; i < PER_BLOCK; i++) {
            const step = STEP[index];
            const diff = clamp16(Math.round(this.pending[i] * 32767)) - predicted;
            let left = Math.abs(diff);
            let code = diff < 0 ? 8 : 0;

            if (left >= step) { code |= 4; left -= step; }
            if (left >= step >> 1) { code |= 2; left -= step >> 1; }
            if (left >= step >> 2) { code |= 1; }

            predicted = clamp16(predicted + deltaOf(code, step));
            index = clampIndex(index + INDEX[code & 7]);
            out[4 + ((i - 1) >> 1)] |= (i - 1) & 1 ? code << 4 : code;
        }

        this.index = index;
        this.blocks.push(out);
        this.filled = 0;
    }
}

function writeHeader(out: Uint8Array, size: number, samples: number): void {
    const v = new DataView(out.buffer);
    const tag = (at: number, text: string): void => {
        for (let i = 0; i < 4; i++) out[at + i] = text.charCodeAt(i);
    };

    tag(0, "RIFF");
    v.setUint32(4, HEADER - 8 + size, true);
    tag(8, "WAVE");
    tag(12, "fmt ");
    v.setUint32(16, 20, true);
    v.setUint16(20, 0x11, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, RATE, true);
    v.setUint32(28, Math.round(RATE * BLOCK / PER_BLOCK), true);
    v.setUint16(32, BLOCK, true);
    v.setUint16(34, 4, true);
    v.setUint16(36, 2, true);
    v.setUint16(38, PER_BLOCK, true);
    tag(40, "fact");
    v.setUint32(44, 4, true);
    v.setUint32(48, samples, true);
    tag(52, "data");
    v.setUint32(56, size, true);
}

function waveOf(peaks: number[], bars: number): string {
    const top = Math.max(0.02, ...peaks);
    let wave = "";

    for (let i = 0; i < bars; i++) {
        const from = Math.floor(i * peaks.length / bars);
        const to = Math.max(from + 1, Math.floor((i + 1) * peaks.length / bars));
        const loudest = Math.max(0, ...peaks.slice(from, to));
        wave += Math.min(31, Math.round(Math.sqrt(loudest / top) * 31)).toString(32);
    }
    return wave;
}

/* The samples of a file the encoder made. The player reads the file by itself: this is for the tests */
export function decodeVoice(buffer: ArrayBuffer): Float32Array {
    const u = new Uint8Array(buffer);
    const v = new DataView(buffer);
    const out = new Float32Array(v.getUint32(48, true));
    let o = 0;

    for (let at = HEADER; at + BLOCK <= u.length; at += BLOCK) {
        let predicted = v.getInt16(at, true);
        let index = u[at + 2];
        if (o < out.length) {
            out[o++] = predicted / 32768;
        }
        for (let i = 1; i < PER_BLOCK && o < out.length; i++) {
            const byte = u[at + 4 + ((i - 1) >> 1)];
            const code = (i - 1) & 1 ? byte >> 4 : byte & 15;
            predicted = clamp16(predicted + deltaOf(code, STEP[index]));
            index = clampIndex(index + INDEX[code & 7]);
            out[o++] = predicted / 32768;
        }
    }
    return out;
}
