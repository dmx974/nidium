/*
 * Fingers and the mouse, as one stream of pointers that came down on the matter and not on a control. nidium also
 * makes a mouse of the first finger: that mouse is left out.
 */
export interface PointerListener {
    /** |x| and |y| in points */
    down(id: number, x: number, y: number): void;
    move(id: number, x: number, y: number): void;
    up(id: number, x: number, y: number): void;
}

const MOUSE = -1;
const ECHO = 1000;                  // milliseconds a mouse is a finger for, after a finger

interface MousePoint { readonly x: number; readonly y: number; readonly which?: number }

/** |free|: whether what is at a point of the window is the matter */
export function listenToPointers(listener: PointerListener, free: (x: number, y: number) => boolean): void {
    const down = new Set<number>();
    let lastFinger = -ECHO;

    const start = (id: number, x: number, y: number): void => {
        if (free(x, y)) {
            down.add(id);
            listener.down(id, x, y);
        }
    };
    const move = (id: number, x: number, y: number): void => {
        if (down.has(id)) {
            listener.move(id, x, y);
        }
    };
    const end = (id: number, x: number, y: number): void => {
        if (down.delete(id)) {
            listener.up(id, x, y);
        }
    };
    const echo = (): boolean => performance.now() - lastFinger < ECHO;

    window.on("finger", (event: NidiumFingerEvent) => {
        lastFinger = performance.now();
        const handle = event.phase == "start" ? start : event.phase == "move" ? move : end;
        handle(event.id, event.x, event.y);
    });
    window.on("mousedown", (event: MousePoint) => {
        if (!echo() && (event.which ?? 1) == 1) {
            start(MOUSE, event.x, event.y);
        }
    });
    window.on("mousemove", (event: MousePoint) => move(MOUSE, event.x, event.y));
    window.on("mouseup", (event: MousePoint) => end(MOUSE, event.x, event.y));
}
