/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-sidebar collapsed="false">
        <ui-sidebar-group label="General"></ui-sidebar-group>
        <ui-sidebar-item icon="ion-home" label="Home" active="true"></ui-sidebar-item>
        <ui-sidebar-item icon="ion-gear-a" label="Settings" badge="3"></ui-sidebar-item>
    </ui-sidebar>

    collapsed : only the icons show, the width is animated (sidebar.toggle())
    width / collapsedWidth : 240 / 56
    Events    : select { item, label } when an item is pressed (it becomes the active one)
*/
(function() {
    const find = (el) => {
        for (let n = el.getParent(); n; n = n.getParent()) {
            if (n instanceof Sidebar) {
                return n;
            }
        }
        return null;
    };

    class SidebarItem extends UI.Component {
        static get props() {
            return {
                label:  { type: String },
                icon:   { type: String },
                badge:  { type: String },
                active: { type: Boolean }
            };
        }
        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.coating = 3;
            this.style.height = 36;
            this.style.flexShrink = 0;
        }

        onPress() {
            const s = find(this);
            s && s.choose(this);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const s = find(this);
            const p = s ? s.progress : 0;
            const hover = this.tween("hover", this.hovered ? 1 : 0, 100);
            const act = this.tween("active", this.active ? 1 : 0, 180);

            if (hover > 0 || act > 0) {
                ctx.globalAlpha = Math.max(hover * 0.6, act);
                ctx.fillStyle = t.accent;
                ctx.fillRect(0, 0, w, h, t.radius - 1);
                ctx.globalAlpha = 1;
            }
            if (act > 0) {
                ctx.globalAlpha = act;
                ctx.fillStyle = t.primary;
                ctx.fillRect(0, h / 2 - 9 * act, 3, 18 * act, 1.5);
                ctx.globalAlpha = 1;
            }
            const color = this.active ? t.foreground : UI.mix(t.mutedForeground, t.foreground, hover);
            ctx.textBaseline = "middle";
            if (this.icon) {
                UI.drawIcon(ctx, this.icon, 20, h / 2, 18, this.active ? t.primary : color);
            }
            const labelAlpha = Math.max(0, 1 - p * 1.6);
            if (labelAlpha > 0) {
                ctx.globalAlpha = labelAlpha;
                UI.setFont(ctx, { fontSize: 14, fontFamily: this.active ? t.fontFamilyStrong : t.fontFamily });
                ctx.fillStyle = color;
                ctx.fillText(this.label, this.icon ? 42 : 12, h / 2 + 0.5);
                if (this.badge) {
                    UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamilyStrong });
                    const bw = Math.ceil(ctx.measureText(this.badge).width) + 12;
                    ctx.fillStyle = t.primary;
                    ctx.fillRect(w - bw - 10, h / 2 - 9, bw, 18, 9);
                    ctx.fillStyle = t.primaryForeground;
                    ctx.fillText(this.badge, w - bw - 4, h / 2 + 0.5);
                }
                ctx.globalAlpha = 1;
            } else if (this.badge) {
                ctx.fillStyle = t.primary;
                ctx.beginPath();
                ctx.arc(w - 8, 9, 3.5, 0, Math.PI * 2);
                ctx.fill();
            }
            this.paintFocusRing(ctx, w, h, t.radius - 1);
        }
    }

    class SidebarGroup extends UI.Component {
        static get props() {
            return { label: { type: String } };
        }
        static get textProp() { return "label"; }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.style.height = 32;
            this.style.flexShrink = 0;
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const s = find(this);
            const p = s ? s.progress : 0;
            ctx.textBaseline = "middle";
            if (p < 0.6) {
                ctx.globalAlpha = 1 - p / 0.6;
                UI.setFont(ctx, { fontSize: 11, fontFamily: t.fontFamilyStrong });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.label.toUpperCase(), 12, h / 2 + 6);
            }
            ctx.globalAlpha = p;
            ctx.fillStyle = t.border;
            ctx.fillRect(10, h / 2 + 6, w - 20, 1);
            ctx.globalAlpha = 1;
        }
    }

    class Sidebar extends UI.Component {
        static get props() {
            return {
                collapsed:      { type: Boolean },
                expandedWidth:  { type: Number, default: 240 },
                collapsedWidth: { type: Number, default: 56 }
            };
        }
        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.overflow = false;
            this.style.flexDirection = "column";
            this.style.flexShrink = 0;
            this.style.paddingLeft = this.style.paddingRight = this.style.paddingTop = this.style.paddingBottom = 8;
            this.style.gap = 2;
            this.progress = this.collapsed ? 1 : 0;
            this._from = this.progress;
            this._start = 0;
        }

        onload() {
            super.onload();
            this.progress = this.collapsed ? 1 : 0;
            this.applyWidth();
        }

        applyWidth() {
            const w = this.expandedWidth + (this.collapsedWidth - this.expandedWidth) * (this.progress || 0);
            this.style.width = Math.round(w);
        }

        propChanged(name, value, old, initial) {
            if (name == "collapsed" && !initial) {
                this._from = this.progress;
                this._start = Date.now();
                this.animate();
            } else if (name != "collapsed") {
                this.applyWidth();
            }
        }

        /* A finite animation : it stops when the width is reached */
        animate() {
            if (this._raf) {
                return;
            }
            this._raf = true;
            requestAnimationFrame(() => {
                this._raf = false;
                const target = this.collapsed ? 1 : 0;
                const p = Math.min(1, (Date.now() - this._start) / 240);
                this.progress = this._from + (target - this._from) * UI.ease.inOut(p);
                this.applyWidth();
                for (const child of this.getChildren()) {
                    child.requestPaint();
                }
                this.requestPaint();
                p < 1 && this.animate();
            });
        }

        toggle() {
            this.collapsed = !this.collapsed;
        }

        choose(item) {
            for (const child of this.getChildren()) {
                if (child instanceof SidebarItem) {
                    child.active = child === item;
                }
            }
            this.emit("select", { item, label: item.label });
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            ctx.fillStyle = t.card;
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = t.border;
            ctx.fillRect(w - 1, 0, 1, h);
        }
    }

    UI.define("sidebar-item", SidebarItem);
    UI.define("sidebar-group", SidebarGroup);
    UI.define("sidebar", Sidebar);
})();
