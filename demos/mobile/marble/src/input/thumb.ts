/* One thumb : a stick that appears where the finger came down, and a tap. It knows nothing of what is drawn. */

const REACH = 58;           // points of drag for a full tilt
const TAP_TIME = 260, TAP_MOVE = 14;

export class Thumb {
    held = false;
    /* The center of the stick, and the finger */
    ox = 0; oy = 0; kx = 0; ky = 0;
    /* What is asked, -1 to 1 each */
    tx = 0; tz = 0;
    private startX = 0;
    private startY = 0;
    private moved = 0;
    private since = 0;

    start(x: number, y: number): void {
        this.held = true;
        this.startX = this.ox = this.kx = x;
        this.startY = this.oy = this.ky = y;
        this.moved = 0;
        this.since = performance.now();
        this.tx = this.tz = 0;
    }

    move(x: number, y: number, sensitivity: number): void {
        if (!this.held) return;
        this.moved = Math.max(this.moved, Math.hypot(x - this.startX, y - this.startY));
        const reach = REACH / sensitivity;
        let dx = x - this.ox, dy = y - this.oy;
        const length = Math.hypot(dx, dy);
        // The center of the stick follows a thumb that goes further
        if (length > reach) {
            this.ox += dx * (1 - reach / length);
            this.oy += dy * (1 - reach / length);
            dx = x - this.ox;
            dy = y - this.oy;
        }
        this.kx = x;
        this.ky = y;
        this.tx = dx / reach;
        this.tz = dy / reach;
    }

    /* Returns true when it was a tap */
    end(cancelled = false): boolean {
        const tap = this.held && !cancelled && this.moved < TAP_MOVE && performance.now() - this.since < TAP_TIME;
        this.held = false;
        this.tx = this.tz = 0;
        return tap;
    }
}
