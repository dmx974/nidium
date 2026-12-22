/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* The clips: 30 of them, 1280 by 720 at 60 pictures per second, 8 seconds each */

export const CLIPS = 30;
export const CLIP = { width: 1280, height: 720, rate: 60, frames: 480, keyEvery: 30, bitrate: 5_000_000 };
export const DURATION = CLIP.frames / CLIP.rate;
export const fileOf = (clip) => `clips/mp4/${clip}.mp4`;
