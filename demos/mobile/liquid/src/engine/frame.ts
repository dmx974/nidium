/* The numbers every shader reads (|Frame| in gpu/common.wgsl.ts), written once per frame in the same memory. */
import { FRAME_FLOATS, TOUCHES } from "../gpu/common.wgsl.ts";
import type { Gpu } from "../gpu/device.ts";
import type { Touches } from "../input/touches.ts";
import type { FrameContext } from "../worlds/world.ts";

export class FrameUniforms {
    private readonly numbers = new Float32Array(FRAME_FLOATS);

    write(gpu: Gpu, width: number, height: number, frame: FrameContext, touches: Touches): void {
        const n = this.numbers, safe = window.safeAreaInsets;
        n[0] = width; n[1] = height; n[2] = width / height; n[3] = TOUCHES;
        /* A float has few decimals left after an hour */
        n[4] = frame.time % 3600; n[5] = frame.dt; n[6] = frame.level; n[7] = frame.beat;
        n[8] = safe.top; n[9] = safe.right; n[10] = safe.bottom; n[11] = safe.left;
        n[12] = Math.random();
        touches.write(n, 16);
        gpu.queue.writeBuffer(gpu.frame, 0, n);
    }
}
