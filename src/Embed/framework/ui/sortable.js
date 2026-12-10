/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    Drag to reorder.

    UI.sortable(container, { axis, group, handle, onReorder, canDrag(item) })
        The children of |container| can be dragged to another place (along
        |axis| : "y" or "x", default from its flexDirection), or to another
        container of the same |group| (kanban). Returns { destroy() }.
        onReorder({ item, from, to, fromContainer, toContainer })

    <ui-sortable axis="y" gap="8"> ... the items ... </ui-sortable>
    Event : reorder { item, from, to, fromContainer, toContainer }

    The dragged item lifts (a shadow, it follows the pointer above everything,
    it tilts with its speed : item._sortTilt and item._sortLift, from 0 to 1,
    for the items that paint themselves), a placeholder keeps its room, and
    the others slide out of the way with springs. On release, it flies to its
    place with a spring. A press on an interactive component of the item (a
    button) doesn't drag it, and the drag starts after 4 pixels (a click
    stays a click).
*/
{
    const Elements = require("Elements");
    const native = Canvas.prototype;
    const groups = new Map();

    /* {{{ Springs : one loop for all of them, stops at rest */

    const s_Springs = new Map();       /* key -> spring */
    let s_Running = false;

    function spring(key, el, prop, from, to, v = 0, k = 380, c = 32, done) {
        s_Springs.set(key, { el, prop, x: from, v, to, k, c, done });
        el.style[prop] = from;
        run();
    }

    function run() {
        if (s_Running) {
            return;
        }
        s_Running = true;
        let last = Date.now();
        const step = () => {
            const now = Date.now();
            const dt = Math.min(0.032, (now - last) / 1000);
            last = now;
            for (const [key, s] of s_Springs) {
                s.v += (-s.k * (s.x - s.to) - s.c * s.v) * dt;
                s.x += s.v * dt;
                if (Math.abs(s.x - s.to) < 0.5 && Math.abs(s.v) < 10) {
                    s.x = s.to;
                    s_Springs.delete(key);
                    s.el.style[s.prop] = s.to;
                    s.done && s.done();
                    continue;
                }
                s.el.style[s.prop] = Math.round(s.x * 10) / 10;
            }
            if (s_Springs.size) {
                requestAnimationFrame(step);
            } else {
                s_Running = false;
            }
        };
        requestAnimationFrame(step);
    }

    function stopSpring(key) {
        s_Springs.delete(key);
    }

    /* }}} */

    function axisOf(container, options) {
        if (options.axis) {
            return options.axis;
        }
        const d = container.style.flexDirection;
        return d == "row" || d == "row-reverse" ? "x" : "y";
    }

    function childOf(container, target) {
        for (let node = target; node && node.getParent; node = node.getParent()) {
            if (node.getParent() === container) {
                return node;
            }
        }
        return null;
    }

    /* An interactive component between the target and the item takes the press */
    function pressTakenBy(item, target) {
        for (let node = target; node && node !== item; node = node.getParent()) {
            if (node instanceof UI.Component && node.interactive && !node.disabled) {
                return true;
            }
        }
        return false;
    }

    UI.sortable = function(container, options = {}) {
        const state = { container, options };
        const list = options.group ? (groups.get(options.group) || groups.set(options.group, []).get(options.group)) : [state];
        options.group && list.push(state);
        const others = () => list.filter(s => s.container.getParent && s.container.getParent());

        container.on("mousedown", (e) => {
            if (e.which == 3 || state.drag) {
                return;
            }
            const item = childOf(state.itemsParent ? state.itemsParent() : container, e.target);
            if (!item || item._sortPlaceholder || pressTakenBy(item, e.target)
                || (options.handle && !options.handle(item, e.target))
                || (options.canDrag && !options.canDrag(item))) {
                return;
            }
            start(item, e);
        });

        const parentOf = (s) => s.options.itemsParent ? s.options.itemsParent(s.container) : s.container;

        function start(item, e) {
            const b = UI.bounds(item);
            const drag = {
                item, startX: e.x, startY: e.y, started: false,
                dx: e.x - b.left, dy: e.y - b.top, w: b.width, h: b.height,
                samples: [], from: null, fromParent: parentOf(state), home: state
            };
            state.drag = drag;

            UI.drag(e, (mx, my, ev) => {
                if (!drag.started) {
                    if (Math.abs(mx) + Math.abs(my) < 4) {
                        return;
                    }
                    lift(drag);
                }
                move(drag, ev);
            }, (mx, my, ev) => {
                state.drag = null;
                drag.started && drop(drag);
            });
        }

        function lift(drag) {
            const item = drag.item;
            const parent = drag.fromParent;
            drag.started = true;
            drag.from = parent.getChildren().indexOf(item);

            /* Its room is kept by a placeholder */
            const ph = new Elements.element({});
            ph._sortPlaceholder = true;
            ph.style.width = drag.w;
            ph.style.height = drag.h;
            ph.style.flexShrink = 0;
            ph.style.radius = 8;
            ph.style.backgroundColor = UI.alpha(UI.theme.foreground, 0.04);
            ph.style.borderColor = UI.alpha(UI.theme.foreground, 0.14);
            ph.style.borderWidth = 1;
            native.insertBefore.call(parent, ph, item);
            drag.ph = ph;
            drag.phParent = parent;

            /* The item floats above everything (its JS bookkeeping stays : native moves) */
            const s = item.style;
            drag.saved = {
                position: s.position, left: s.left, top: s.top, width: s.width, height: s.height,
                shadowBlur: s.shadowBlur, shadowColor: s.shadowColor, shadowOffsetY: s.shadowOffsetY
            };
            native.removeFromParent.call(item);
            native.add.call(UI.layer(), item);
            s.position = "absolute";
            s.width = drag.w;
            s.height = drag.h;
            s.left = drag.startX - drag.dx;
            s.top = drag.startY - drag.dy;
            if (s.backgroundColor) {
                s.shadowColor = "rgba(0, 0, 0, 0.45)";
                s.shadowBlur = 24;
                s.shadowOffsetY = 10;
            }
            item._sortLift = 1;
            item._sortTilt = 0;
            item._sortDragging = true;
            item.requestPaint && item.requestPaint();
            options.onLift && options.onLift(item);
        }

        function move(drag, ev) {
            const item = drag.item;
            const x = ev.x - drag.dx, y = ev.y - drag.dy;
            stopSpring(item);
            item.style.left = x;
            item.style.top = y;

            /* The tilt follows the horizontal speed */
            const now = Date.now();
            drag.samples.push({ t: now, x: ev.x });
            while (drag.samples.length > 2 && now - drag.samples[0].t > 80) {
                drag.samples.shift();
            }
            const a = drag.samples[0], b = drag.samples[drag.samples.length - 1];
            const vx = (b.x - a.x) / Math.max(16, b.t - a.t) * 1000;
            item._sortTilt = Math.max(-1, Math.min(1, vx / 1500));
            item.requestPaint && item.requestPaint();

            /* The container under the pointer (of the group) */
            let target = null;
            for (const s of others()) {
                const r = UI.bounds(s.container);
                if (ev.x >= r.left && ev.x < r.left + r.width && ev.y >= r.top && ev.y < r.top + r.height) {
                    target = s;
                }
            }
            if (!target) {
                return;
            }
            placeIn(drag, target, ev);
        }

        /* Moves the placeholder where the pointer is, the others slide (FLIP) */
        function placeIn(drag, target, ev) {
            const parent = parentOf(target);
            const axis = axisOf(parent, target.options);
            const pos = axis == "y" ? ev.y : ev.x;
            const items = parent.getChildren().filter(c => c !== drag.ph);
            let index = items.length;
            for (let i = 0; i < items.length; i++) {
                const r = UI.bounds(items[i]);
                const offset = +(axis == "y" ? items[i].style.top : items[i].style.left) || 0;
                const mid = axis == "y" ? r.top - offset + r.height / 2 : r.left - offset + r.width / 2;
                if (pos < mid) {
                    index = i;
                    break;
                }
            }
            const current = parent === drag.phParent ? parent.getChildren().filter(c => c !== drag.ph).indexOf(nextOf(drag.ph)) : -2;
            const currentIndex = parent === drag.phParent ? (current < 0 ? items.length : current) : -2;
            if (currentIndex == index) {
                return;
            }

            /* Where everything is before the move */
            const before = new Map();
            const affected = new Set([...items, ...drag.phParent.getChildren().filter(c => c !== drag.ph)]);
            for (const el of affected) {
                before.set(el, UI.bounds(el));
            }
            const gap = +parent.style.gap || 0;
            const size = (axis == "y" ? drag.h : drag.w) + gap;
            const oldParent = drag.phParent;

            native.removeFromParent.call(drag.ph);
            if (index < items.length) {
                native.insertBefore.call(parent, drag.ph, items[index]);
            } else {
                native.add.call(parent, drag.ph);
            }
            drag.phParent = parent;

            /* The new places : computed (the layout comes at the next frame) */
            const shift = (list, from, sign, ax) => {
                for (let i = from; i < list.length; i++) {
                    const el = list[i];
                    const prop = ax == "y" ? "top" : "left";
                    const cur = +el.style[prop] || 0;
                    /* It was drawn at (layout + cur) : the layout moves by sign * size,
                       the offset makes up for it, then springs to 0 */
                    const s = s_Springs.get(el);
                    spring(el, el, prop, cur - sign * size, 0, s ? s.v : 0);
                }
            };
            if (oldParent === parent) {
                const oldIdx = currentIndex;
                const ax = axis;
                if (index < oldIdx) {
                    /* Items [index, oldIdx) move by +size */
                    for (let i = index; i < oldIdx; i++) {
                        shift([items[i]], 0, +1, ax);
                    }
                } else {
                    for (let i = oldIdx; i < index; i++) {
                        shift([items[i]], 0, -1, ax);
                    }
                }
            } else {
                const oldItems = oldParent.getChildren();
                const oldAxis = axisOf(oldParent, {});
                const oldSize = (oldAxis == "y" ? drag.h : drag.w) + (+oldParent.style.gap || 0);
                /* The ones after the placeholder in the old list close the gap */
                const k = before.has(drag.ph) ? -1 : 0;
                for (const el of oldItems) {
                    const b = before.get(el), prop = oldAxis == "y" ? "top" : "left";
                    if (b && el !== drag.ph && (oldAxis == "y" ? b.top : b.left) > (oldAxis == "y" ? drag.lastPh || 0 : drag.lastPh || 0)) {
                        const cur = +el.style[prop] || 0;
                        spring(el, el, prop, cur + oldSize, 0);
                    }
                }
                void k;
                for (let i = index; i < items.length; i++) {
                    shift([items[i]], 0, +1, axis);
                }
            }
            requestAnimationFrame(() => {
                const r = UI.bounds(drag.ph);
                drag.lastPh = axisOf(drag.phParent, {}) == "y" ? r.top : r.left;
            });
        }

        function nextOf(el) {
            const siblings = el.getParent().getChildren();
            return siblings[siblings.indexOf(el) + 1] || null;
        }

        function drop(drag) {
            const item = drag.item;
            item._sortDragging = false;
            const r = UI.bounds(drag.ph);
            const fromX = +item.style.left, fromY = +item.style.top;
            let pending = 2;
            const land = () => {
                if (--pending) {
                    return;
                }
                /* Back in the flow, where the placeholder is */
                const parent = drag.phParent;
                native.removeFromParent.call(item);
                native.insertBefore.call(parent, item, drag.ph);
                native.removeFromParent.call(drag.ph);
                Object.assign(item.style, drag.saved);
                for (const k in drag.saved) {
                    if (drag.saved[k] === undefined) {
                        item.style[k] = k == "position" ? "" : (k.startsWith("shadow") ? 0 : item.style[k]);
                    }
                }
                if (drag.saved.position === undefined) {
                    item.style.position = "relative";
                    item.style.position = undefined;
                }
                item.style.left = drag.saved.left || 0;
                item.style.top = drag.saved.top || 0;
                item._sortLift = 0;
                item._sortTilt = 0;
                item.requestPaint && item.requestPaint();

                const to = parent.getChildren().indexOf(item);
                const toState = others().find(s => parentOf(s) === parent) || state;
                if (to != drag.from || parent !== drag.fromParent) {
                    const detail = { item, from: drag.from, to, fromContainer: drag.home.container, toContainer: toState.container };
                    drag.home.options.onReorder && drag.home.options.onReorder(detail);
                    if (toState !== drag.home && toState.options.onReorder) {
                        toState.options.onReorder(detail);
                    }
                }
            };
            /* Flies to its place, the tilt goes back with it */
            spring(item.__sortKeyX || (item.__sortKeyX = {}), item, "left", fromX, r.left, 0, 300, 30, land);
            spring(item.__sortKeyY || (item.__sortKeyY = {}), item, "top", fromY, r.top, 0, 300, 30, land);
            const t0 = item._sortTilt || 0;
            O_animate(220, (p) => {
                item._sortTilt = t0 * (1 - p);
                item._sortLift = 1 - p;
                item.requestPaint && item.requestPaint();
            });
        }

        return {
            destroy() {
                const i = list.indexOf(state);
                i >= 0 && list.splice(i, 1);
            }
        };
    };

    function O_animate(ms, step) {
        const start = Date.now();
        const tick = () => {
            const p = Math.min(1, (Date.now() - start) / ms);
            step(UI.ease.out(p));
            p < 1 && requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    UI._sortSpring = spring;

    class Sortable extends UI.Component {
        static get props() {
            return {
                axis:  { type: String, default: "y" },
                group: { type: String },
                gap:   { type: Number, default: 8 }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = (attributes && attributes.axis) == "x" ? "row" : "column";
            this.style.gap = attributes && attributes.gap !== undefined ? +attributes.gap : 8;
            this._sortable = UI.sortable(this, {
                axis: (attributes && attributes.axis) || "y",
                group: attributes && attributes.group,
                onReorder: (d) => this.emit("reorder", d)
            });
        }

        propChanged(name, value) {
            if (name == "axis") {
                this.style.flexDirection = value == "x" ? "row" : "column";
            } else if (name == "gap") {
                this.style.gap = value;
            }
        }
    }

    UI.define("sortable", Sortable);
}
