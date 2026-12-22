/*
    Several fingers at once, which the mouse of nidium can't say: a surface registers its element and
    gets each finger that comes down in it, in its own coordinates, until it lifts. The mouse plays as
    one more finger on the surfaces that draw themselves.
*/
export interface Surface {
    element: NidiumElement;
    down(x: number, y: number, id: number | string): void;
    move?(x: number, y: number, id: number | string): void;
    up?(x: number, y: number, id: number | string): void;
    /* False for an element the mouse already drives by itself */
    mouse?: boolean;
}

interface Held { surface: Surface; left: number; top: number }

const surfaces: Surface[] = [];
const held = new Map<number | string, Held>();
/* While something covers the surfaces (the library), they get nothing */
let blocked = false;

export function blockSurfaces(on: boolean): void {
    blocked = on;
}

export function addSurface(surface: Surface): () => void {
    surfaces.push(surface);
    return () => {
        const i = surfaces.indexOf(surface);
        if (i >= 0) surfaces.splice(i, 1);
        for (const [id, h] of held) if (h.surface === surface) held.delete(id);
    };
}

function down(x: number, y: number, id: number | string, mouse: boolean): boolean {
    if (blocked) return false;
    for (let i = surfaces.length - 1; i >= 0; i--) {
        const surface = surfaces[i];
        if (mouse && surface.mouse === false) continue;
        const d = surface.element.getDimensions();
        if (x >= d.aleft && x < d.aleft + d.width && y >= d.atop && y < d.atop + d.height) {
            held.set(id, { surface, left: d.aleft, top: d.atop });
            surface.down(x - d.aleft, y - d.atop, id);
            return true;
        }
    }
    return false;
}

function move(x: number, y: number, id: number | string): void {
    const h = held.get(id);
    h?.surface.move?.(x - h.left, y - h.top, id);
}

function up(x: number, y: number, id: number | string): void {
    const h = held.get(id);
    held.delete(id);
    h?.surface.up?.(x - h.left, y - h.top, id);
}

window.on("finger", (e: any) => {
    if (e.phase === "start") {
        if (down(e.x, e.y, e.id, false)) e.preventDefault();
    } else if (held.has(e.id)) {
        e.preventDefault();
        if (e.phase === "move") move(e.x, e.y, e.id);
        else up(e.x, e.y, e.id);
    }
});
window.on("mousedown", (e: any) => { down(e.x, e.y, "mouse", true); });
window.on("mousemove", (e: any) => { move(e.x, e.y, "mouse"); });
window.on("mouseup", (e: any) => { up(e.x, e.y, "mouse"); });
