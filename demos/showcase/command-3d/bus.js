/*
 * Helios Command: the event hook. Everything that happens in the room goes through Helios.emit(), so a sound
 * designer (or anything else) only has to listen:
 *
 *     Helios.on("station:depart", (e) => whoosh(e.from, e.to, e.duration));
 *     Helios.on("*", (e) => console.log(e.type, e));
 *
 * Events (each one has `type` and `time`, seconds since the start):
 *     boot                                   the room is ready
 *     station:depart  { from, to, duration } the camera leaves a station (ids: "earth", "terrain", "graph", "bridge")
 *     station:arrive  { id }                 the camera settled on a station
 *     click           { x, y, target }       any click; target: "station", "panel", "object", "void"
 *     select          { station, kind, name }  an object of the scene got the focus (a satellite, a unit, a cluster...)
 *     hover           { station, kind, name }  the pointer entered an object (fired once per object)
 *     alert           { level, text, station }  level: "info", "warn", "critical"
 *     link:open       { from, to }           a data flow arc starts between two cities
 *     contact         { name, hostile }      a unit of the terrain table saw a contact
 *     cascade         { cluster, size }      a cluster of the network lights up
 *     panel:open / panel:close { id }
 *     zoom            { station, distance }  the wheel moved the camera (throttled)
 */
"use strict";

const Helios = {
    _l: {},
    t0: Date.now(),
    on(type, fn) { (this._l[type] || (this._l[type] = [])).push(fn); return fn; },
    off(type, fn) { const l = this._l[type]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } },
    emit(type, detail) {
        const e = detail || {};
        e.type = type;
        e.time = (Date.now() - this.t0) / 1000;
        for (const key of [type, "*"]) {
            const l = this._l[key];
            if (!l) continue;
            for (const fn of l.slice()) {
                try { fn(e); } catch (err) { console.log("[helios] listener of " + type + " failed: " + err); }
            }
        }
        return e;
    }
};
window.Helios = Helios;
