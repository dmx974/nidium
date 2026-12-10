/* Fake weather data (a module: require("./data.js"))
   Fake weather data: a few cities, each with a condition, a time of day, 24 hours and 10 days (all generated). */
"use strict";

const WX_LABELS = {
    clear: "Clear", partly: "Partly cloudy", cloudy: "Overcast", rain: "Rain", storm: "Thunderstorm", snow: "Snow", fog: "Fog"
};

const WX_ICONS = {
    clear: ["ion-ios-sunny", "ion-ios-moon"], partly: ["ion-ios-partlysunny", "ion-ios-cloudy-night"],
    cloudy: ["ion-ios-cloudy", "ion-ios-cloudy"], rain: ["ion-ios-rainy", "ion-ios-rainy"],
    storm: ["ion-ios-thunderstorm", "ion-ios-thunderstorm"], snow: ["ion-ios-snowy", "ion-ios-snowy"],
    fog: ["ion-ios-cloudy", "ion-ios-cloudy"]
};

function wxIcon(cond, hour) {
    return WX_ICONS[cond][hour >= 6 && hour < 20 ? 0 : 1];
}

// A small seeded random generator, so that a city always has the same forecast
function wxRandom(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function wxCity(def) {
    const rnd = wxRandom(def.seed);
    const hourly = [];
    for (let i = 0; i < 24; i++) {
        const hour = (def.hour + i) % 24;
        const swing = Math.cos(((hour - 15) / 24) * Math.PI * 2);
        const cond = rnd() < 0.2 ? def.alt : def.condition;
        hourly.push({ hour, temp: Math.round(def.temp - 3 + swing * def.swing + (rnd() - 0.5) * 1.5), cond, rain: cond == "rain" || cond == "storm" ? Math.round(50 + rnd() * 45) : Math.round(rnd() * 25) });
    }
    hourly[0].temp = def.temp;
    hourly[0].cond = def.condition;
    const names = ["Today", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Mon", "Tue"];
    const days = [];
    let base = def.temp;
    for (let i = 0; i < 10; i++) {
        base += (rnd() - 0.5) * 4;
        const cond = i == 0 ? def.condition : ["clear", "partly", "cloudy", "rain", def.condition, "partly"][Math.floor(rnd() * 6)];
        days.push({ name: names[i], cond, hi: Math.round(base + def.swing * 0.6), lo: Math.round(base - def.swing * 0.8 - 2) });
    }
    return Object.assign({ hourly, days }, def);
}

const WX_CITIES = [
    wxCity({ id: "lumen", name: "Lumen Bay", region: "Coastal plain", condition: "clear", alt: "partly", hour: 13, temp: 27, feels: 29, swing: 5, wind: 14, dir: 45, gust: 23, uv: 8, humidity: 46, pressure: 1016, vis: 24, rise: 6.4, set: 20.6, seed: 11 }),
    wxCity({ id: "north", name: "Northfield", region: "Highlands", condition: "snow", alt: "cloudy", hour: 15, temp: -3, feels: -8, swing: 3, wind: 22, dir: 320, gust: 38, uv: 1, humidity: 82, pressure: 1004, vis: 6, rise: 7.8, set: 16.3, seed: 23 }),
    wxCity({ id: "harbor", name: "Port Meridian", region: "Harbor district", condition: "storm", alt: "rain", hour: 21, temp: 16, feels: 15, swing: 3, wind: 41, dir: 225, gust: 66, uv: 0, humidity: 91, pressure: 992, vis: 5, rise: 6.9, set: 19.4, seed: 37 }),
    wxCity({ id: "ember", name: "Ember Springs", region: "Desert basin", condition: "clear", alt: "clear", hour: 23, temp: 21, feels: 20, swing: 11, wind: 8, dir: 100, gust: 12, uv: 0, humidity: 18, pressure: 1011, vis: 40, rise: 5.9, set: 20.1, seed: 53 }),
    wxCity({ id: "mist", name: "Mistral Vale", region: "River valley", condition: "fog", alt: "cloudy", hour: 7, temp: 9, feels: 8, swing: 4, wind: 5, dir: 180, gust: 9, uv: 1, humidity: 97, pressure: 1019, vis: 1, rise: 6.7, set: 19.0, seed: 71 }),
    wxCity({ id: "rain", name: "Willow Creek", region: "Wetlands", condition: "rain", alt: "cloudy", hour: 11, temp: 13, feels: 11, swing: 3, wind: 19, dir: 250, gust: 31, uv: 2, humidity: 88, pressure: 1001, vis: 7, rise: 7.1, set: 18.7, seed: 89 })
];

const wxTemp = (c, unit) => unit == "F" ? Math.round(c * 9 / 5 + 32) : Math.round(c);
const wxHour = (h) => (h % 12 == 0 ? 12 : h % 12) + (h < 12 ? "am" : "pm");
const wxClock = (h) => { const m = Math.round((h % 1) * 60); const hh = Math.floor(h) + (m == 60 ? 1 : 0); return hh + ":" + String(m % 60).padStart(2, "0"); };

module.exports = { WX_LABELS, WX_ICONS, WX_CITIES, wxIcon, wxTemp, wxHour, wxClock };
