/* The one way things come and go here: opacity and a small move, applied when the window is composed. */
const { Easing, setAnimation } = require("AnimationBlock");

export interface Place { opacity?: number; translateX?: number; translateY?: number }

const running = new WeakMap<NidiumElement, { cancel(): void }>();

/** Brings |element| to |place|. A move that is asked replaces the one that was going on */
export function glide(element: NidiumElement | null, place: Place, duration = 420): void {
    if (!element) {
        return;
    }
    running.get(element)?.cancel();
    /* What can't be seen isn't drawn, and takes no press */
    element.visible = true;
    const move = setAnimation((target: Place) => { Object.assign(target, place); }, duration, Easing.Cubic.Out, element);
    move.onFinish = () => { element.visible = place.opacity !== 0; };
    running.set(element, move);
}
