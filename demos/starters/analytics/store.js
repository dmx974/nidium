/*
 * Meridian: the state of the dashboard. The range changes the numbers, the table filters and sorts its own rows,
 * `hover` (a country id) is shared by the table, the 3D bars and the globe, and the feed grows while `live` is on.
 */
const { defineStore } = require("Store");
const { makeRows, makeCurve, labelsFor, makeEvent, money, compact } = require("./data.js");

const FEED_MAX = 40;

const useAnalytics = defineStore("meridian", {
    state: () => ({
        range: "7d",
        rows: makeRows("7d"),
        curve: makeCurve("7d"),
        labels: labelsFor("7d"),
        hover: -1,
        live: true,
        feed: [],
        liveCount: 128
    }),

    getters: {
        revenue() { return this.rows.reduce((n, r) => n + r.revenue, 0); },
        orders() { return this.rows.reduce((n, r) => n + r.orders, 0); },
        conversion() { return this.rows.reduce((n, r) => n + r.conversion * r.orders, 0) / this.orders; },
        growth() { return this.rows.reduce((n, r) => n + r.growth * r.revenue, 0) / this.revenue; },
        /* The cards: label, value, delta, a sparkline */
        cards() {
            const t = this.rows[0].trend.length;
            const sum = (i) => this.rows.reduce((n, r) => n + r.trend[i], 0);
            const line = Array.from({ length: t }, (_, i) => sum(i));
            return [
                { label: "Revenue", value: money(this.revenue), delta: this.growth.toFixed(1) + "%", line },
                { label: "Orders", value: compact(this.orders), delta: (this.growth * 0.7).toFixed(1) + "%", line: line.map((v, i) => v * (1 + (i % 3) * 0.04)) },
                { label: "Conversion", value: this.conversion.toFixed(2) + "%", delta: (this.growth * 0.2 - 1).toFixed(1) + "%", line: line.map((v, i) => v + (i % 4) * 12) },
                { label: "Avg. order", value: money(this.revenue / this.orders), delta: (this.growth * 0.3).toFixed(1) + "%", line: line.map((v, i) => v - (i % 2) * 20) }
            ];
        },
        regions() {
            const by = {};
            this.rows.forEach((r) => { by[r.region] = (by[r.region] || 0) + r.revenue; });
            return Object.keys(by).map((name) => ({ name, value: by[name] }));
        },
        hovered() { return this.hover >= 0 ? this.rows[this.hover] : null; }
    },

    actions: {
        setRange(range) {
            this.range = range;
            this.rows = makeRows(range);
            this.curve = makeCurve(range);
            this.labels = labelsFor(range);
        },
        push(e) {
            this.feed.unshift(e);
            if (this.feed.length > FEED_MAX) this.feed.pop();
            this.liveCount = Math.max(40, this.liveCount + (Math.random() < 0.5 ? -1 : 1) * (1 + Math.floor(Math.random() * 3)));
        }
    }
});

module.exports = { useAnalytics };
