/* The small sounds of the interface: computed by nidium, never loud, and none before the first touch */

import * as Sound from "Sound";

export type SoundName = "sent" | "received" | "record" | "react";

const SOUNDS: Record<SoundName, () => void> = {
    sent: () => Sound.ui("pop", { pitch: 620, intensity: 0.25, gain: 0.35 }),
    received: () => Sound.ui("pop", { pitch: 440, intensity: 0.2, gain: 0.3 }),
    record: () => Sound.ui("tick", { gain: 0.4 }),
    react: () => Sound.ui("pop", { pitch: 880, intensity: 0.2, gain: 0.3 })
};

let touched = false;

export function allowSounds(): void {
    touched = true;
}

export function playSound(name: SoundName, enabled: boolean): void {
    if (touched && enabled) {
        SOUNDS[name]();
    }
}
