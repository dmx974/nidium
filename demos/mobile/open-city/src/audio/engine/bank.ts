/*
 * The sounds of the game, computed when it starts: instruments, drums, engines, tires, sea. This function runs on
 * the audio thread, where it's sent as text: it can use nothing but what is inside.
 *
 * They're made a few samples at a time between the blocks that are heard, so that nothing waits for them.
 */
export interface Sample {
    data: Float32Array;
    /* Its own height, in hertz, and where it goes on from when it ends (-1: it ends) */
    pitch: number;
    loop: number;
    ready: boolean;
}

export interface Bank {
    readonly rate: number;
    readonly samples: Record<string, Sample>;
    /* Makes the next ones; false once there are no more */
    work(count: number): boolean;
}

export function soundBank(): Bank {
    const RATE = 24000, TAU = Math.PI * 2;
    const samples: Record<string, Sample> = {};
    const todo: { sample: Sample; at: number; make: (t: number, i: number) => number }[] = [];
    let seed = 7;
    const noise = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
    const sin = (f: number, t: number): number => Math.sin(TAU * f * t);
    const fall = (t: number, time: number): number => Math.exp(-t / time);

    /* A looped sound ends as it starts: its last part is faded into what comes before the loop */
    const add = (name: string, seconds: number, pitch: number, loop: number, make: (t: number, i: number) => number): void => {
        const sample = { data: new Float32Array(Math.round(seconds * RATE) + 2), pitch, loop: loop < 0 ? -1 : Math.round(loop * RATE), ready: false };
        samples[name] = sample;
        todo.push({ sample, at: 0, make });
    };
    /* A filter with one pole, and one that rings */
    const low = (hertz: number): ((x: number) => number) => { const k = 1 - Math.exp(-TAU * hertz / RATE); let y = 0; return (x) => (y += (x - y) * k); };
    const ring = (hertz: number, width: number): ((x: number) => number) => {
        const r = Math.exp(-Math.PI * width / RATE), a = 2 * r * Math.cos(TAU * hertz / RATE), b = -r * r, g = (1 - r) * 2;
        let y1 = 0, y2 = 0;
        return (x) => { const y = x * g + a * y1 + b * y2; y2 = y1; y1 = y; return y; };
    };

    /* What is heard first */
    const sea = low(420), swell = low(90);
    add("sea", 5, 0, 1, (t) => { const n = noise(); return sea(n) * (1.5 + Math.sin(TAU * t / 4) * 0.7) + swell(n) * 2.2; });
    const breeze = low(520);
    add("wind", 2.5, 0, 0.5, () => breeze(noise()) * 1.6);

    /* An engine: the strokes of six cylinders, none quite like the others; one that idles and one that works */
    const strokes = [1, 0.86, 0.95, 0.90, 1.04, 0.82], fire = 60, cycle = strokes.length / fire;
    const exhaust = low(260), rasp = ring(700, 500);
    add("idle", cycle * 5, fire, cycle, (t) => {
        const k = t * fire, n = Math.floor(k), x = k - n, s = strokes[n % 6];
        return exhaust(s * Math.exp(-x * 5) * Math.sin(TAU * x * 1.5) * 2.4 + noise() * 0.05 * s) * 1.5;
    });
    const open = low(1500);
    add("work", cycle * 5, fire, cycle, (t) => {
        const k = t * fire, n = Math.floor(k), x = k - n, s = strokes[n % 6], p = s * Math.exp(-x * 3.2) * Math.sin(TAU * (x * 2 + 0.1 * Math.sin(TAU * x)));
        return open(p * 1.1 + rasp(p + noise() * 0.14 * s) * 0.8);
    });

    const squeal = ring(980, 70), squeal2 = ring(1310, 90), rubber = low(900);
    add("tires", 1.5, 0, 0.4, () => { const n = noise(); return squeal(n) * 2.6 + squeal2(n) * 1.8 + rubber(n) * 0.35; });
    const drops = low(5000); let before = 0;
    add("rain", 2, 0, 0.5, () => { const n = drops(noise()), y = n - before; before = n; return y * 0.9 + (noise() > 0.9985 ? noise() * 0.5 : 0); });
    add("horn", 0.6, 0, 0.2, (t) => { let y = 0; for (const f of [415, 520]) y += sin(f, t) + sin(f * 2, t) * 0.55 + sin(f * 3, t) * 0.4 + sin(f * 5, t) * 0.12; return y * 0.24 * Math.min(1, t * 90); });
    add("siren", 0.4, 600, 0.1, (t) => (sin(600, t) + sin(1200, t) * 0.35 + sin(1800, t) * 0.22) * 0.55);

    const body = ring(95, 40), sheet = ring(430, 90), glass = ring(3100, 160);
    add("impact", 0.8, 60, -1, (t) => { const n = noise() * fall(t, 0.05); return body(n) * 5 + sheet(n) * 2.4 + glass(noise() * fall(t, 0.16)) * 0.5 + n * 0.5; });
    /* A crack, the air it pushes, and the streets that answer */
    const muzzle = low(2600), street = low(700);
    add("shot", 0.7, 60, -1, (t) => muzzle(noise()) * 2.0 * fall(t, 0.022) + sin(92 - t * 120, t) * 0.8 * fall(t, 0.05) + street(noise()) * 0.7 * fall(t, 0.16));
    const boom = low(150), debris = low(1800);
    add("blast", 2.6, 60, -1, (t) => boom(noise()) * 7 * fall(t, 0.5) + debris(noise()) * 1.4 * fall(t, 0.12) + Math.sin(TAU * (52 * t - 3 * Math.exp(-t * 9))) * 0.7 * fall(t, 0.4));
    const flesh = low(480);
    add("punch", 0.25, 60, -1, (t) => flesh(noise()) * 3.4 * fall(t, 0.025) + sin(88, t) * 0.9 * fall(t, 0.04));
    const bolt = ring(2300, 220);
    add("click", 0.16, 60, -1, (t) => bolt(noise() * (fall(t, 0.004) + (t > 0.07 ? fall(t - 0.07, 0.005) : 0))) * 6);
    const latch = ring(210, 60);
    add("door", 0.35, 60, -1, (t) => latch(noise() * (fall(t, 0.012) + (t > 0.09 ? 0.8 * fall(t - 0.09, 0.02) : 0))) * 5);
    const sky = low(110), crack = low(900);
    add("thunder", 4, 60, -1, (t) => (sky(noise()) * 6 * Math.min(1, t * 6) * fall(t, 1.3) * (0.7 + 0.3 * Math.sin(t * 17) * Math.sin(t * 5.3)) + crack(noise()) * 0.7 * fall(t, 0.18)));

    /* The band. Everything is played at C4 (MIDI 60) and moved from there; the basses at C2 */
    const C4 = 261.6256, C2 = C4 / 4;
    add("kick", 0.42, C4, -1, (t) => Math.sin(TAU * (48 * t - 5.2 * Math.exp(-t * 34))) * fall(t, 0.13) * 1.1);
    const wires = low(5200);
    add("snare", 0.34, C4, -1, (t) => (sin(190, t) * fall(t, 0.05) * 0.8 + wires(noise()) * 0.9 * fall(t, 0.10)) * Math.min(1, (0.34 - t) * 18));
    let last = 0;
    const tick = (time: number) => (t: number): number => { const n = noise(), y = n - last; last = n; return y * 0.42 * fall(t, time) * Math.min(1, t * 900); };
    add("hat", 0.16, C4, -1, tick(0.032));
    add("shaker", 0.12, C4, -1, (t) => tick(0.028)(t) * Math.min(1, t * 70));
    const wood = ring(1750, 160);
    add("rim", 0.12, C4, -1, (t) => wood(noise() * fall(t, 0.004)) * 5 + sin(820, t) * fall(t, 0.012) * 0.4);
    add("tom", 0.5, C4, -1, (t) => Math.sin(TAU * (118 * t - 2.2 * Math.exp(-t * 16))) * fall(t, 0.16));
    add("keys", 2.0, C4, -1, (t) => Math.sin(TAU * C4 * t + 1.5 * fall(t, 0.35) * sin(C4, t) + 0.5 * fall(t, 0.05) * sin(C4 * 14, t)) * fall(t, 0.75) * Math.min(1, t * 400));
    add("nylon", 1.4, C4, -1, (t) => {
        let y = 0;
        for (let k = 1; k < 8; k++) y += sin(C4 * k * (1 + k * k * 0.00012), t) * Math.sin(k * 0.55) / k * fall(t, 0.55 / (0.6 + k * 0.4));
        return y * 1.1 * Math.min(1, t * 600);
    });
    add("bass", 1.0, C2, -1, (t) => { let y = 0; for (let k = 1; k < 7; k++) y += sin(C2 * k, t) / k * fall(t, 0.9 / k); return y * 0.7 * Math.min(1, t * 220); });
    add("synth", 0.7, C2, -1, (t) => { let y = 0; for (let k = 1; k < 16; k++) y += sin(C2 * k, t) / k * fall(t, 1.4 / k); return y * 0.6 * Math.min(1, t * 400); });
    add("blip", 0.5, C4, -1, (t) => { let y = 0; for (let k = 1; k < 9; k += 2) y += sin(C4 * k, t) / k * fall(t, 0.22 / k); return y * Math.min(1, t * 500); });
    /* Three strings a little apart: the beats between them close with the loop of two seconds */
    add("pad", 2.6, C4, 0.6, (t) => { let y = 0; for (const f of [C4 - 0.5, C4, C4 + 0.5]) for (let k = 1; k < 6; k++) y += sin(Math.round(f * k * 2) / 2, t + k * 0.013) / (k * k * 0.7 + 0.3); return y * 0.24; });
    const reed = 262;
    add("flute", 1.2, reed, 0.2, (t) => (sin(reed, t) + sin(reed * 2, t) * 0.22 + sin(reed * 3, t) * 0.07) * 0.8);
    add("lead", 1.2, reed, 0.2, (t) => { let y = 0; for (let k = 1; k < 10; k++) y += sin(reed * k, t) / k * (1 - k / 11); return y * 0.6; });

    const finish = (sample: Sample): void => {
        const { data, loop } = sample, end = data.length - 2, blend = Math.min(loop, 900);
        for (let i = 0; i < blend && loop > 0 && sample.pitch == 0; i++) {
            const k = i / blend;
            data[end - blend + i] = data[end - blend + i] * Math.sqrt(1 - k) + data[loop - blend + i] * Math.sqrt(k);
        }
        /* All as loud: the mixer has the levels */
        let peak = 0.001;
        for (let i = 0; i < end; i++) peak = Math.max(peak, Math.abs(data[i]));
        for (let i = 0; i < end; i++) data[i] /= peak;
        data[end] = data[end + 1] = loop < 0 ? 0 : data[loop];
        sample.ready = true;
    };

    return {
        rate: RATE, samples,
        work(count: number): boolean {
            while (count > 0 && todo.length) {
                const job = todo[0], { data } = job.sample, end = Math.min(data.length, job.at + count);
                for (let i = job.at; i < end; i++) data[i] = job.make(i / RATE, i);
                count -= end - job.at;
                job.at = end;
                if (end < data.length) break;
                finish(job.sample);
                todo.shift();
            }
            return todo.length > 0;
        }
    };
}
