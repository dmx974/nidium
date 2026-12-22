/* Pictures and voices. The microphone is the virtual one: nothing listens */

import { Recorder } from "../../src/audio/recorder.ts";
import { useConversation } from "../../src/conversation.ts";
import { entryKey } from "../../src/rows.ts";
import { useSession } from "../../src/session.ts";
import { useAppStore } from "../../src/store.ts";
import type { Message } from "../../src/protocol/types.ts";
import { check } from "../checks.ts";
import { icon, middleOf, pinch, swipe, tap, until, wait } from "../fingers.ts";
import { openChat } from "./chats.ts";
import { bubbleOf } from "./messages.ts";

const last = (kind: string, isMine: boolean): Message | undefined => {
    const { client } = useSession();
    return [...useConversation().chat!.messages.values()].filter((m) => m.kind == kind && (m.from == client!.me) == isMine).pop();
};

async function picture(): Promise<void> {
    await openChat("Iris");
    window.simulateFileDialog(null);
    await tap(middleOf(icon("paperclip")));
    await wait(200);
    check("a file dialog that is cancelled sends nothing", !last("photo", true));
    window.simulateFileDialog(["tests/picture.png"]);
    await tap(middleOf(icon("paperclip")));
    check("a picture is sent from the file dialog", await until(() => last("photo", true)));
    const { w = 0, h = 0 } = last("photo", true)?.media || {};
    check("with its size", w == 640 && h == 400, `${w}x${h}`);
    check("Iris paints one", await until(() => last("photo", false), 12000));
    await until(() => useSession().pictures?.get(last("photo", false)!.media!.id));
    await wait(700);
}

async function viewer(): Promise<void> {
    const store = useAppStore(), shot = last("photo", false)!;
    await tap(bubbleOf(shot));
    check("a tap opens the picture", await until(() => store.viewer == entryKey(shot)));
    await wait(400);
    await pinch({ x: 201, y: 437 }, 90);
    await swipe({ x: 200, y: 300 }, { x: 240, y: 620 }, 90);
    await wait(600);
    check("zoomed, a finger moves it and it stays", store.viewer);
    await tap({ x: 201, y: 437 }, 2);
    await wait(500);
    await swipe({ x: 200, y: 300 }, { x: 205, y: 640 }, 120);
    check("and thrown down it goes away", await until(() => !store.viewer));
}

async function recorder(): Promise<void> {
    const recorder = new Recorder(), { sampleRate } = Audio.getContext();
    const tone = Float32Array.from({ length: sampleRate }, (_, i) => 0.5 * Math.sin(i * 2 * Math.PI * 220 / sampleRate));
    const microphone = recorder.start("virtual") as AudioNode & { inject(samples: Float32Array, channels: number, loop: boolean): void };
    microphone.inject(tone, 1, true);
    await wait(1200);
    const { level } = recorder, { seconds, wave, file } = recorder.stop();
    check("the recorder hears what is played to it", Math.abs(level - 0.5) < 0.08, level.toFixed(2));
    check("for as long", Math.abs(seconds - 1.2) < 0.3 && file.byteLength > 4000, `${seconds.toFixed(2)} s, ${file.byteLength} bytes, ${wave}`);
}

async function voice(): Promise<void> {
    await openChat("Pico");
    const { player } = useSession(), { x, y } = middleOf(icon("mic"));
    window.touch("start", 1, x, y);
    await wait(1300);
    window.touch("end", 1, x, y);
    check("a voice is sent when the finger goes up", await until(() => last("voice", true)), `${last("voice", true)?.media?.dur?.toFixed(2)} s`);
    const sent = last("voice", true)?.seq;
    window.touch("start", 1, x, y);
    await wait(700);
    for (let i = 1; i <= 8; i++) {
        window.touch("move", 1, x - i * 16, y);
        await wait(16);
    }
    window.touch("end", 1, x - 128, y);
    await wait(300);
    check("and thrown away by a finger that goes left", useConversation().chat!.waiting.length == 0 && last("voice", true)?.seq == sent);
    check("Pico hums an answer", await until(() => last("voice", false), 12000));
    const tune = last("voice", false)!, key = entryKey(tune);
    check("its file comes", await until(() => useSession().client!.files.get(tune.media!.id)));
    useConversation().playVoice(tune);
    check("it plays", await until(() => player.stateOf(key).at > 0.05, 4000), player.stateOf(key).at.toFixed(2));
    player.stop();
}

export const steps = [picture, viewer, recorder, voice];
