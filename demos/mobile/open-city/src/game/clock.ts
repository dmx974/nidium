/*
 * The time of the day and the weather: where the sun and the moon are, and what follows.
 */
import { TAU, clamp, ease, mix, smooth } from "../core/math.ts";
import type { Point3, SkyState } from "../gpu/scene.ts";

export enum Weather { Clear, Cloudy, Rain }

/* Where the sun is at its highest, and where it sets: over the sea, seen along Ocean Row */
const NOON: Point3 = { x: 0.099, y: 0.970, z: 0.220 }, SUNSET: Point3 = { x: -0.64, y: 0, z: -0.768 };
const NOON_HOUR = 13, HALF_DAY = 6.6;
/* Hours of the city in a second */
const PACE = 1 / 60;

const COVER: Record<Weather, number> = { [Weather.Clear]: 0.2, [Weather.Cloudy]: 0.62, [Weather.Rain]: 0.94 };

export class Clock {
    hour = 18.6;
    /* 0 stops the time */
    speed = 1;
    weather = Weather.Clear;
    private cover = COVER[Weather.Clear];
    private rain = 0;
    private wet = 0;
    private nextFlash = 8;
    private flash = 0;
    private jump = true;

    setHour(hour: number): void {
        this.hour = (hour + 24) % 24;
        this.jump = true;
    }

    setWeather(weather: Weather, atOnce = false): void {
        this.weather = weather;
        if (!atOnce) return;
        this.cover = COVER[weather];
        this.rain = weather == Weather.Rain ? 1 : 0;
        this.wet = this.rain;
        this.jump = true;
    }

    /* True when there was a lightning at this step: its thunder follows */
    update(dt: number, sky: SkyState): boolean {
        this.hour = (this.hour + dt * PACE * this.speed) % 24;
        const raining = this.weather == Weather.Rain;
        this.cover += (COVER[this.weather] - this.cover) * ease(0.09, dt);
        this.rain += ((raining && this.cover > 0.75 ? 1 : 0) - this.rain) * ease(0.35, dt);
        this.wet += ((raining ? this.rain : 0) - this.wet) * ease(raining ? 0.25 : 0.03, dt);
        const thunder = this.updateLightning(dt);
        this.fill(sky);
        if (this.jump) sky.jump = true;
        this.jump = false;
        return thunder;
    }

    private updateLightning(dt: number): boolean {
        this.flash = Math.max(0, this.flash - dt * 3.2);
        if (this.rain < 0.6) return false;
        this.nextFlash -= dt;
        if (this.nextFlash > 0) return false;
        this.nextFlash = 6 + Math.random() * 16;
        this.flash = 1;
        return true;
    }

    private fill(sky: SkyState): void {
        const a = (this.hour - NOON_HOUR) / HALF_DAY * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
        /* Under the horizon it goes round the other way: only its height counts then */
        sky.sun.x = NOON.x * c + SUNSET.x * s; sky.sun.y = NOON.y * c; sky.sun.z = NOON.z * c + SUNSET.z * s;
        normalize(sky.sun);
        const height = sky.sun.y, day = smooth(-0.10, 0.25, height);
        sky.keyIsSun = height > -0.035;
        if (sky.keyIsSun) {
            /* It lights a little from above when it sets: shadows that are endless show nothing */
            sky.key.x = sky.sun.x; sky.key.y = Math.max(height, 0.03); sky.key.z = sky.sun.z;
        } else {
            const m = (this.hour + 24 - 19) % 24 / 12 * Math.PI;
            sky.key.x = 0.55 * Math.cos(m); sky.key.y = 0.35 + 0.45 * Math.sin(m); sky.key.z = -0.55;
        }
        normalize(sky.key);
        sky.night = 1 - smooth(-0.16, 0.0, height);
        sky.lamps = Math.max(1 - smooth(-0.02, 0.07, height), smooth(0.8, 0.95, this.cover) * 0.6);
        sky.clouds = this.cover;
        sky.storm = smooth(0.7, 0.94, this.cover);
        sky.rain = clamp(this.rain, 0, 1);
        sky.wet = clamp(this.wet, 0, 1);
        sky.haze = mix(mix(0.00022, 0.00012, day), 0.0011, sky.storm);
        const gust = 0.5 + 0.5 * Math.sin(this.hour * TAU * 1.7);
        sky.windX = 0.45 + 0.25 * gust + sky.storm * 0.7;
        sky.windZ = 0.2 + 0.15 * gust;
        sky.flash = this.flash * (0.6 + 0.4 * Math.sin(this.flash * 40));
    }
}

function normalize(p: Point3): void {
    const l = 1 / Math.hypot(p.x, p.y, p.z);
    p.x *= l; p.y *= l; p.z *= l;
}
