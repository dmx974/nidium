/*
 * The clips as they are kept in a file and given to the GPU: 37 words a frame, 30 frames a second.
 *
 *   0 to 32   the rotations of the 22 joints from their parent, 48 bits each: the three smallest numbers of the quaternion
 *   33        the hips from the root of the clip: x and z (16 bits each, 2 m)
 *   34        their height (16 bits, 2 m), how many frames are left in the clip (8 bits), the feet that are on the ground (2 bits)
 *   35        the velocity of the root along its own axes: x and z (16 bits each, 16 m/s)
 *   36        how fast it turns (16 bits, 16 rad/s)
 *
 * The root is on the ground under the hips and looks where they do. For the clips somebody walks and runs in, each frame
 * also has 28 numbers (16 bits each) that tell it from the others: where the feet are, their speed, the one of the
 * hips, and where the root is and looks 1/3, 2/3 and 1 second later. The GPU looks for the closest ones to what is wanted.
 */

export const FRAME_WORDS = 37;
export const FEATURES = 28, FEATURE_WORDS = FEATURES / 2;
/* A feature is kept between -8 and 8 deviations from its average */
export const FEATURE_RANGE = 8;

export enum ClipFlag {
    /* Its end goes on with its start */
    Loop = 1,
    /* Only what is over the hips: the legs go on with what they did */
    Upper = 2,
    /* Only the right arm and the head */
    Arm = 4,
    /* The feet aren't on a ground: nothing is planted */
    Free = 8,
    /* What the game says of the time (0 to 1) is where it is in the clip */
    Timed = 16
}

/* Clips that aren't the one of an act or of a stance but another way to do it: their places after the acts */
export enum More { JumpRunning = 40, LandRunning, SitThinking, SitUpright, HandsOnHips, Shifting, Proud, Laughing }

export interface Clip { readonly name: string; readonly first: number; readonly count: number; readonly flags: number }

/* Frames the steps are looked for in: a manner to walk */
export interface Manner { readonly name: string; readonly first: number; readonly count: number }

export interface MotionHead {
    readonly version: number;
    readonly frames: number;
    readonly clips: readonly Clip[];
    readonly manners: readonly Manner[];
    /* The number of the clip of each Act (and of each More) and of each Stance, -1 for none */
    readonly acts: readonly number[];
    readonly stances: readonly number[];
    /* Of each feature: its average, and what it's divided by */
    readonly mean: readonly number[];
    readonly scale: readonly number[];
    /* The frames that have features: the first ones */
    readonly searched: number;
}

export interface MotionLibrary { readonly head: MotionHead; readonly poses: Uint32Array<ArrayBuffer>; readonly features: Uint32Array<ArrayBuffer> }

const MAGIC = 0x544f4d4e;          /* NMOT */

export function packLibrary(head: MotionHead, poses: Uint32Array, features: Uint32Array): ArrayBuffer {
    const text = Array.from(JSON.stringify(head), (c) => c.charCodeAt(0)), room = Math.ceil(text.length / 4), out = new Uint32Array(3 + room + poses.length + features.length);
    out[0] = MAGIC; out[1] = text.length; out[2] = room;
    new Uint8Array(out.buffer).set(text, 12);
    out.set(poses, 3 + room);
    out.set(features, 3 + room + poses.length);
    return out.buffer;
}

export function readLibrary(file: ArrayBuffer): MotionLibrary {
    const words = new Uint32Array(file, 0, file.byteLength >> 2);
    if (words[0] != MAGIC) throw new Error("This isn't a file of clips");
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 12, words[1]))) as MotionHead, at = 3 + words[2], size = head.frames * FRAME_WORDS;
    return { head, poses: words.subarray(at, at + size), features: words.subarray(at + size, at + size + head.searched * FEATURE_WORDS) };
}
