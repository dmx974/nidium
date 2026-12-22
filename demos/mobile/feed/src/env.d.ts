/* What the types of nidium don't have yet */

interface HTTPServer {
    stop(): void;
}

interface HTTPServerResponse {
    /* The client left before the end */
    onclose?: () => void;
}

interface NidiumMouseEvent {
    /* The mouse a finger made */
    touch?: boolean;
    layerX: number;
    layerY: number;
}

/* The "finger" event of the window */
interface FingerEvent {
    phase: "start" | "move" | "end" | "cancel";
    id: number;
    x: number;
    y: number;
    preventDefault(): void;
}

declare module "BackButton" {
    export function show(options?: { left?: number; top?: number }): { remove(): void } | null;
}

interface Paragraph {
    /* Another text, in the same object */
    begin(style: TextStyle, options: { align?: string; maxLines?: number; ellipsis?: string }): this;
}
