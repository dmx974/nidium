/*
 * The state of the launcher. The template reads it and follows it; nothing else holds a copy.
 * category, query and selected are saved between two runs.
 */
const { defineStore } = require("Store");
const { CATEGORIES } = require("./catalog.js");

const ALL = { id: "all", label: "All demos", color: "#e4e4e7", blurb: "" };

const useLauncher = defineStore("launcher", {
    state: () => ({
        category: "all",
        query: "",
        selected: "",          // the path of the selected demo
        items: []              // every demo, once the catalog is read
    }),
    getters: {
        /* the sidebar: "All demos" and the categories, with how many demos each has */
        categories() {
            return [ALL, ...CATEGORIES].map((c) => ({
                ...c,
                count: c.id === "all" ? this.items.length : this.items.filter((d) => d.cat === c.id).length
            }));
        },
        /* the demos of the grid: the category, and every word of the search somewhere in the demo */
        visible() {
            const words = this.query.toLowerCase().split(" ").filter(Boolean);
            return this.items.filter((d) => (this.category === "all" || d.cat === this.category) &&
                words.every((w) => d.search.includes(w)));
        },
        current() {
            return this.items.find((d) => d.path === this.selected) || null;
        }
    },
    actions: {
        /* the catalog is read: forget what was saved if it doesn't exist anymore */
        load(items, fallbackPath) {
            this.items = items;
            if (this.category !== "all" && !CATEGORIES.some((c) => c.id === this.category)) this.category = "all";
            if (!this.current) {
                const start = items.find((d) => d.path === fallbackPath) || items[0];
                this.selected = start ? start.path : "";
            }
        },
        /* the arrows: |dx| demos along the row, |dy| rows down, |perRow| demos in a row of the grid */
        move(dx, dy, perRow) {
            const list = this.visible;
            if (!list.length) return null;
            let i = list.findIndex((d) => d.path === this.selected);
            i = i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + dx + dy * perRow));
            this.selected = list[i].path;
            return i;
        }
    },
    persist: { key: "launcher", paths: ["category", "query", "selected"] }
});

module.exports = { useLauncher };
