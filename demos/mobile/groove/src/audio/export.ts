/*
    The pattern played once from its intro to its peak (12 bars) while the tap at the end of the graph
    copies it, effects included, then written as a 16 bit WAV in the private storage. It takes as long
    as the music lasts, since it's the real graph.
*/
import { bridge, send, type TapMessage } from "./bridge.ts";
import { boot, song } from "./session.ts";

const ARRANGEMENT = [0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 3, 3];

export interface WavInfo {
    name: string;
    frames: number;
    sampleRate: number;
    bytes: number;
}

export interface ExportJob {
    seconds: number;
    done: Promise<WavInfo | null>;
}

let running = false;

export function exportWav(arrange: number[] = ARRANGEMENT): ExportJob | null {
    if (running || !boot()) return null;
    running = true;
    const dsp = bridge.graph!.dsp, name = song().name;
    const seconds = arrange.length * 4 * 60 / song().bpm + 1.5;
    const chunks: Float32Array[] = [];
    const done = new Promise<WavInfo | null>((resolve) => {
        bridge.onTap = (message: TapMessage) => {
            if ("chunk" in message) { chunks.push(...message.chunk); return; }
            bridge.onTap = null;
            encode(chunks, (pcm) => {
                running = false;
                resolve(write(name, pcm, dsp.sampleRate));
            });
        };
    });
    send({ t: "stop" });
    bridge.graph!.tap.set("record", Math.ceil(seconds * dsp.sampleRate));
    send({ t: "play", arrange });
    return { seconds, done };
}

/* Float to 16 bits, a few chunks at each turn: the screen goes on */
function encode(chunks: Float32Array[], done: (pcm: Int16Array) => void): void {
    let total = 0;
    for (let i = 0; i < chunks.length; i += 2) total += chunks[i].length;
    const pcm = new Int16Array(total * 2);
    let n = 0, i = 0;
    const step = (): void => {
        for (const until = Math.min(chunks.length, i + 8); i < until; i += 2) {
            const left = chunks[i], right = chunks[i + 1];
            for (let k = 0; k < left.length; k++) {
                pcm[n++] = Math.max(-1, Math.min(1, left[k])) * 32767;
                pcm[n++] = Math.max(-1, Math.min(1, right[k])) * 32767;
            }
        }
        if (i < chunks.length) setTimeout(step, 0);
        else done(pcm);
    };
    step();
}

function write(title: string, pcm: Int16Array, sampleRate: number): WavInfo | null {
    /* The silence before the first note is left out */
    let start = 0;
    while (start < pcm.length && Math.abs(pcm[start]) < 40 && Math.abs(pcm[start + 1]) < 40) start += 2;
    const body = pcm.subarray(start);
    const head = new DataView(new ArrayBuffer(44));
    const tag = (at: number, text: string) => { for (let i = 0; i < 4; i++) head.setUint8(at + i, text.charCodeAt(i)); };
    tag(0, "RIFF"); head.setUint32(4, 36 + body.byteLength, true); tag(8, "WAVE"); tag(12, "fmt ");
    head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 2, true);
    head.setUint32(24, sampleRate, true); head.setUint32(28, sampleRate * 4, true);
    head.setUint16(32, 4, true); head.setUint16(34, 16, true);
    tag(36, "data"); head.setUint32(40, body.byteLength, true);
    const name = title.replace(/[^A-Za-z0-9]+/g, "_") + ".wav";
    try {
        const file = new File("private://" + name);
        file.openSync("w+");
        file.writeSync(head.buffer as ArrayBuffer);
        file.writeSync(body.slice().buffer as ArrayBuffer);
        file.close();
    } catch (e) {
        console.log("[groove] export: " + e);
        return null;
    }
    return { name, frames: body.length / 2, sampleRate, bytes: 44 + body.byteLength };
}
