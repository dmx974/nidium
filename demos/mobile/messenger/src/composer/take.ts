/* A voice that is being recorded: what the composer shows of it, a few times a second */

import { Recorder, type Device, type Recording } from "../audio/recorder.ts";

const REPORT_MS = 60;
/* Shorter than this is a slip of the finger */
const SHORTEST = 0.5;

export interface TakeState {
    isOn: boolean;
    /* The finger can go: it goes on until it's sent or thrown away */
    isLocked: boolean;
    seconds: number;
    level: number;
}

export function useTake(device: () => Device, failed: (reason: string) => void) {
    const state = ref<TakeState>({ isOn: false, isLocked: false, seconds: 0, level: 0 });
    const recorder = new Recorder();
    let timer: number | undefined;

    function start(): void {
        try {
            take.microphone = recorder.start(device());
        } catch (e) {
            failed(`The microphone can't be used: ${(e as Error).message}`);
            return;
        }
        state.value = { isOn: true, isLocked: false, seconds: 0, level: 0 };
        timer = setInterval(() => {
            state.value = { ...state.value, seconds: recorder.seconds, level: recorder.level };
        }, REPORT_MS);
    }

    /* null: there was nothing to send */
    function stop(): Recording | null {
        clearInterval(timer);
        if (!state.value.isOn) {
            return null;
        }
        const recording = recorder.stop();
        state.value = { isOn: false, isLocked: false, seconds: 0, level: 0 };
        return recording.seconds >= SHORTEST ? recording : null;
    }

    const lock = (): void => { state.value = { ...state.value, isLocked: true }; };

    const take = { state, start, stop, lock, microphone: null as AudioNode | null };
    return take;
}
