/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-list selected="b">
        <ui-list-item value="a" title="Inbox" subtitle="12 unread" icon="ion-email"></ui-list-item>
        <ui-list-item value="b" title="Sent" trailing="3"></ui-list-item>
    </ui-list>

    selected : the value of the selected item ("" for none)
    Events   : select { value, item }
    Keyboard : up / down when focused
    For thousands of rows see <ui-virtual-list>.
*/
(function() {
    class ListItem extends UI.Component {
        static get props() {
            return {
                value:    { type: String },
                title:    { type: String },
                subtitle: { type: String },
                icon:     { type: String },
                trailing: { type: String }
            };
        }

        constructor(attributes) {
            super(attributes);
            this.style.flexShrink = 0;
            this.style.height = 48;
        }

        measure() {
            this.style.height = this.subtitle ? 56 : 44;
        }

        owner() {
            for (let n = this.getParent(); n; n = n.getParent()) {
                if (n instanceof List) {
                    return n;
                }
            }
            return null;
        }

        get selected() {
            const o = this.owner();
            return !!o && o.selected !== "" && o.selected === this.value;
        }

        onPress() {
            const o = this.owner();
            o && o.choose(this);
        }

        paint(ctx, w, h) {
            const t = UI.theme;
            const hover = this.tween("hover", this.hovered && !this.disabled ? 1 : 0, 100);
            const sel = this.tween("sel", this.selected ? 1 : 0, 160);
            ctx.globalAlpha = this.disabled ? 0.5 : 1;
            if (hover > 0 || sel > 0) {
                ctx.globalAlpha = Math.max(hover * 0.7, sel);
                ctx.fillStyle = t.accent;
                ctx.fillRect(4, 2, w - 8, h - 4, t.radius);
                ctx.globalAlpha = 1;
            }
            if (sel > 0) {
                ctx.globalAlpha = sel;
                ctx.fillStyle = t.primary;
                ctx.fillRect(4, h / 2 - 9 * sel, 3, 18 * sel, 1.5);
                ctx.globalAlpha = 1;
            }
            ctx.textBaseline = "middle";
            let x = 18;
            if (this.icon) {
                ctx.fillStyle = t.muted;
                ctx.fillRect(x, h / 2 - 16, 32, 32, 16);
                UI.drawIcon(ctx, this.icon, x + 16, h / 2, 17, t.foreground);
                x += 44;
            }
            const two = !!this.subtitle;
            UI.setFont(ctx, { fontSize: 14, fontFamily: t.fontFamilyStrong });
            ctx.fillStyle = t.foreground;
            ctx.fillText(this.title, x, two ? h / 2 - 9 : h / 2 + 0.5);
            if (two) {
                UI.setFont(ctx, { fontSize: 12 });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.subtitle, x, h / 2 + 10);
            }
            if (this.trailing) {
                UI.setFont(ctx, { fontSize: 12 });
                ctx.fillStyle = t.mutedForeground;
                ctx.fillText(this.trailing, w - 18 - ctx.measureText(this.trailing).width, h / 2 + 0.5);
            }
            ctx.globalAlpha = 1;
        }
    }

    class List extends UI.Component {
        static get props() {
            return { selected: { type: String, default: "" } };
        }

        get interactive() { return false; }
        get focusable() { return true; }

        constructor(attributes) {
            super(attributes);
            this.style.flexDirection = "column";
            this.style.paddingTop = 2;
            this.style.paddingBottom = 2;
        }

        items() {
            return this.getChildren().filter((c) => c instanceof ListItem);
        }

        propChanged(name) {
            if (name == "selected") {
                this.items().forEach((i) => i.requestPaint());
            }
        }

        choose(item) {
            if (item.disabled || item.value === this.selected) {
                return;
            }
            this.selected = item.value;
            this.emit("select", { value: item.value, item });
        }

        onKeyDown(e) {
            const items = this.items().filter((i) => !i.disabled);
            const i = items.findIndex((it) => it.value === this.selected);
            if (e.keyCode == 40) {
                this.choose(items[Math.min(items.length - 1, i + 1)]);
            } else if (e.keyCode == 38) {
                this.choose(items[Math.max(0, i - 1)]);
            } else {
                super.onKeyDown(e);
            }
        }
    }

    UI.define("list-item", ListItem);
    UI.define("list", List);
})();
