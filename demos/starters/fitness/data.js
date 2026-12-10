/* Fake data for Stride: today's goals, a week of workouts, the heart rate of each day. */
"use strict";

const RING_DEFS = [
    { key: "move", label: "Move", unit: "kcal", goal: 700, value: 548, colors: ["#ff2d55", "#ff8fa8"] },
    { key: "exercise", label: "Exercise", unit: "min", goal: 45, value: 38, colors: ["#84cc16", "#d9f99d"] },
    { key: "stand", label: "Stand", unit: "h", goal: 12, value: 11, colors: ["#06b6d4", "#a5f3fc"] }
];

const WEEK = [
    { day: "Mon", name: "Morning run", icon: "ion-android-walk", min: 42, kcal: 410, avg: 142, max: 171 },
    { day: "Tue", name: "Cycling", icon: "ion-android-bicycle", min: 65, kcal: 520, avg: 131, max: 158 },
    { day: "Wed", name: "Strength", icon: "ion-ios-body", min: 50, kcal: 330, avg: 118, max: 149 },
    { day: "Thu", name: "Intervals", icon: "ion-flame", min: 30, kcal: 380, avg: 155, max: 182 },
    { day: "Fri", name: "Easy jog", icon: "ion-android-walk", min: 35, kcal: 290, avg: 128, max: 150 },
    { day: "Sat", name: "Long ride", icon: "ion-android-bicycle", min: 110, kcal: 860, avg: 136, max: 165 },
    { day: "Sun", name: "Football", icon: "ion-ios-football", min: 75, kcal: 640, avg: 139, max: 176 }
];

const store = reactive({ screen: "today", workout: 0 });

const fmtClock = (ms) => {
    const t = Math.floor(ms / 100), tenths = t % 10, s = Math.floor(t / 10) % 60, m = Math.floor(t / 600);
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0") + "." + tenths;
};
const fmtSplit = (ms) => fmtClock(ms).slice(0, -2);
