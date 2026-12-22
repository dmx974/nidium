/* A picture and a voice, from one application to the other */

import type { Chat } from "../../src/net/chat.ts";
import { VoiceEncoder, decodeVoice } from "../../src/audio/adpcm.ts";
import { postcard } from "../../src/bots/postcard.ts";
import { LIMITS } from "../../src/protocol/wire.ts";
import { ok, until, type Crew } from "./harness.ts";

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length == b.length && a.every((v, i) => v == b[i]);

/* Returns the id of the picture and its size */
export async function testFiles({ ada, ben }: Crew, a: Chat, b: Chat): Promise<{ id: string; size: number }> {
    const { bytes, w, h, thumb } = postcard(7);
    ada.post(a, { text: "look", file: { kind: "photo", bytes: bytes.buffer as ArrayBuffer, media: { w, h, thumb } } });
    await until(() => b.last == 3);
    const { id } = b.messages.get(3)!.media!;
    await until(() => ben.files.get(id));
    ok("a picture arrives whole", same(bytes, new Uint8Array(ben.files.get(id) || new ArrayBuffer(0))),
        `${bytes.length} bytes in ${Math.ceil(bytes.length / LIMITS.chunk)} frames`);

    const encoder = new VoiceEncoder();
    const tone = Float32Array.from({ length: 32000 }, (_, i) => 0.5 * Math.sin(i / 16000 * 440 * 2 * Math.PI));
    encoder.push(tone);
    const file = encoder.finish();
    ben.post(b, { file: { kind: "voice", bytes: file, media: { dur: encoder.duration, wave: encoder.wave() } } });
    await until(() => a.last == 4 && ada.files.get(a.messages.get(4)!.media!.id));
    const heard = decodeVoice(ada.files.get(a.messages.get(4)!.media!.id)!);
    const error = Math.sqrt(heard.reduce((sum, v, i) => sum + (i < 100 ? 0 : (v - tone[i]) ** 2), 0) / tone.length);
    ok("a voice arrives, and sounds as it was", heard.length == tone.length && error < 0.02, "error " + error.toFixed(4));

    const bad = ada.post(a, { file: { kind: "photo", bytes: new ArrayBuffer(5000), media: { w: 1, h: 1 } } });
    ok("a file that isn't a picture is refused", await until(() => /picture/.test(bad.failed || "")));
    ada.cancelPost(bad);
    return { id, size: bytes.length };
}
