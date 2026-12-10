/*
 * Skyline: the state of the weather starter as a store. The sliders, the buttons and the panels read it
 * (the template), the sky follows it (index.nml).
 */
const { defineStore } = require("Store");
const { WX_CITIES } = require("./data.js");

const useWeather = defineStore("skyline", {
    state: () => ({ index: 0, unit: "C", hour: WX_CITIES[0].hour }),

    getters: {
        city() { return WX_CITIES[this.index]; }
    },

    actions: {
        /* A new city brings its own time of day */
        showCity(i) {
            this.index = i;
            this.hour = WX_CITIES[i].hour;
        },
        toggleUnit() {
            this.unit = this.unit == "C" ? "F" : "C";
        }
    }
});

module.exports = { useWeather };
