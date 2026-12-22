/* A page lies over the picture : where it shows nothing, the finger goes to the picture */

export function passThrough(el: NidiumElement | null): void {
    if (!el) return;
    const layers = [el, el.getParent() as NidiumElement | null];
    for (const layer of layers) if (layer) layer.pointerEvents = false;
}
