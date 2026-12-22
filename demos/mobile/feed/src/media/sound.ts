/*
    The sound of the videos: one gain for all of them. Nothing is made before someone touched the
    screen, and it's muted until then.
*/

const LEVEL = 0.8, CHANNELS = 2;

let context: AudioContext | undefined;
let gain: AudioNode | undefined;
let muted = true;

function output(): { context: AudioContext; gain: AudioNode } {
    if (!context || !gain) {
        context = Audio.getContext();
        gain = context.createNode("gain", CHANNELS, CHANNELS);
        const target = context.createNode("target", CHANNELS, 0);
        for (let i = 0; i < CHANNELS; i++) context.connect(gain.output[i], target.input[i]);
        gain.set("gain", muted ? 0 : LEVEL);
    }
    return { context, gain };
}

export function setMuted(value: boolean): void {
    muted = value;
    gain?.set("gain", muted ? 0 : LEVEL);
}

/* Wires the sound of a video. Its node goes with the video */
export function listenTo(video: Video): void {
    const node = video.getAudioNode();
    if (!node) return;
    const { context, gain } = output();
    /* A mono sound goes to both sides */
    for (let i = 0; i < CHANNELS; i++) {
        context.connect(node.output[Math.min(i, node.output.length - 1)], gain.input[i]);
    }
}
