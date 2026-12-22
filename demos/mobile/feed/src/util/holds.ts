/*
    A press that is held, then dragged away, leaves its element waiting for the end of the hold: its next
    tap would end it, and give no click. Told at each press, what is under the finger starts afresh.
*/

interface Held {
    __mousehold__?: boolean;
    getParent?(): Held | null;
}

export function forgetHolds(pressed: unknown): void {
    for (let element = pressed as Held | null | undefined; element; element = element.getParent?.()) {
        if (element.__mousehold__) element.__mousehold__ = false;
    }
}
