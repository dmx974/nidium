/* The one way things come and go here: opacity and a small move, applied when the window is composed. */

export interface Place { opacity?: number; translateX?: number; translateY?: number }

/** Brings |element| to |place|. A move that is asked replaces the one that was going on */
export function glide(element: NidiumElement | null, place: Place, duration = 420): void {
    if (!element) {
        return;
    }
    /* What can't be seen isn't drawn, and takes no press */
    element.visible = true;
    const move = Animate(duration, Animate.ease.outCubic, () => { Object.assign(element, place); });
    void move.finished.then((finished) => {
        if (finished) {
            element.visible = place.opacity !== 0;
        }
    });
}
