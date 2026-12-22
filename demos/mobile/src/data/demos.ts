/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/* What the home screen shows, in this order. The covers are pictures of the demos themselves. */
export interface Demo {
    /* Its directory, next to this application */
    readonly id: string;
    readonly title: string;
    readonly tagline: string;
    readonly tags: readonly string[];
    readonly accent: string;
}

const ALL: readonly Demo[] = [
    {
        id: "open-city",
        title: "Santa Coralina",
        tagline: "A city that lives day and night",
        tags: ["WebGPU", "Physics", "Audio"],
        accent: "#ff8a4c"
    },
    {
        id: "messenger",
        title: "Tern",
        tagline: "Live chats over a WebSocket",
        tags: ["WebSocket", "Server", "UI kit"],
        accent: "#4aa8ff"
    },
    {
        id: "feed",
        title: "Meridian",
        tagline: "The news, one swipe at a time",
        tags: ["Network", "Video", "Gestures"],
        accent: "#ff4f79"
    },
    {
        id: "liquid",
        title: "Liquid",
        tagline: "Fluids and particles under ten fingers",
        tags: ["WebGPU compute", "Multitouch"],
        accent: "#5ee8e1"
    },
    {
        id: "groove",
        title: "Groove",
        tagline: "A studio of beats that fits a pocket",
        tags: ["Audio thread", "Sequencer"],
        accent: "#ffc53d"
    },
    {
        id: "marble",
        title: "Aerie",
        tagline: "Tilt, roll, and don't look down",
        tags: ["3D", "Physics", "Levels"],
        accent: "#a78bfa"
    },
    {
        id: "darkroom",
        title: "Darkroom",
        tagline: "A photo lab that develops on the GPU",
        tags: ["Shaders", "Editor"],
        accent: "#f472b6"
    }
];

/* The ones that are there: a copy of this directory can have some of them only */
export const DEMOS: readonly Demo[] = ALL.filter((demo) => File.statSync(`${demo.id}/index.nml`));
