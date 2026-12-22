/**
 * Copyright 2017 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

(function() {
    const Elements = require("Elements");

    const s_NodeText = Symbol("NodeText");
    const { ElementStyle, InheritedReader } = require("ElementsStyles");

    /* What a text is drawn with */
    const LookOf = InheritedReader(["fontSize", "fontFamily", "fontWeight", "fontStyle", "lineHeight", "textAlign", "color"]);

    document.canvas.inherit._Style_fontFamily = "Roboto Regular";
    document.canvas.inherit._Style_fontSize = 15;

    /* Text nodes waiting to be measured, see computeSelfSize() */
    const s_PendingMeasure = new Set();
    let s_MeasureTimer = null;

    function MeasurePending() {
        s_MeasureTimer = null;

        let nodes = Array.from(s_PendingMeasure);
        s_PendingMeasure.clear();

        /* Use document context as the nodes don't have a context yet */
        var ctx = document.canvas.getContext("2d");

        let error = null;

        ctx.save();
        ctx.textBaseline = "middle";
        for (let node of nodes) {
            /* A node that fails doesn't prevent the others */
            try {
                node.measure(ctx);
            } catch (e) {
                error = error || e;
            }
        }
        ctx.restore();

        if (error) {
            throw error;
        }
    }

    Elements.textnode = class extends Elements.Element {
        constructor(textValue) {
            super();
            this.nodeValue = textValue;
            this._textData = null;
            /* The width the lines were broken for */
            this._measuredWidth = -1;

            /*
                As in the DOM, a text node is never the target of a mouse event: the mouse goes through it
                to the element containing it (its parent), which gets the event
            */
            this.pointerEvents = false;

            /*
                Another width (it was measured while hidden by display: none,
                at 0, or its parent was resized) : the lines are broken again
            */
            this.on("resize", () => {
                if (this.nodeValue && this.getDimensions(true).width != this._measuredWidth) {
                    this.computeSelfSize();
                }
            });
        }

        cloneNode(deep = true, shadowRoot=this[s_ShadowRoot]) {
            return Elements.Create("textnode", this.nodeValue, shadowRoot);
        }

        getNMLContent() {
            return this.nodeValue;
        }

        get nodeName() {
            return "#text";
        }

        computeSelfSize() {
            if (!this.nodeValue) return;

            /*
                Measured after the layout gives the node its width : the
                nodes changed meanwhile are measured together, by one timer
            */
            s_PendingMeasure.add(this);

            if (!s_MeasureTimer) {
                s_MeasureTimer = setTimeout(MeasurePending, 1);
            }
        }

        measure(ctx) {
            if (!this.nodeValue) return;

            const { width } = this.getDimensions(true);
            const look      = LookOf(this);
            let lineHeight  = look.lineHeight || 20;

            ctx.fontSize   = look.fontSize || 20;
            /* The font paint() uses : the context of the document may have another */
            ctx.fontFamily = look.fontFamily || "Roboto Regular";
            ctx.fontWeight = look.fontWeight || 400;
            ctx.fontStyle  = look.fontStyle || "normal";
            this._measuredWidth = width;
            this._textData = ctx.breakText(this.nodeValue, width);
            this.height    = lineHeight * this._textData.lines.length;

            /* The lines changed : the paint asked by nodeValue had the old ones */
            this.requestPaint();
        }

        set textContent(value) {
            this.nodeValue = value;
        }

        allowsChild() {
            return false;
        }

        get nodeValue() {
            return this[s_NodeText];
        }

        set nodeValue(textValue) {
            if (textValue == this.nodeValue) return this;
            this[s_NodeText] = textValue.trim();
            this.computeSelfSize();
            this.requestPaint();
            this.fireEvent("nodeValueChanged", textValue);
        }

        get nodeType() {
            return Elements.NodeType.TEXT_NODE;
        }

        paint(ctx, width, height) {
            const look = LookOf(this);

            if (this._styleDefault || this.paintBefore || this.paintAfter) {
                /* A text with a box of its own */
                super.paint(ctx, width, height);
            } else {
                if (look.fontFamily) ctx.fontFamily = look.fontFamily;
                if (look.fontWeight) ctx.fontWeight = look.fontWeight;
                if (look.fontStyle) ctx.fontStyle = look.fontStyle;
            }

            if (!this.nodeValue || !this._textData) return false;

            let lineHeight  = look.lineHeight || 20;
            let offset      = Math.ceil(lineHeight/2);

            ctx.fontSize        = look.fontSize || 20;
            ctx.fillStyle       = look.color || "#000000";
            ctx.textBaseline    = "middle";

            /* The width of a line is only needed to place it when it isn't at the left */
            const align = look.textAlign;
            const placed = align == "center" || align == "right";
            const lines = this._textData.lines;

            for (var i = 0; i < lines.length; i++) {
                let ox = 0;

                if (placed) {
                    const w = ctx.measureText(lines[i]).width;
                    ox = align == "center" ? (width - w) * 0.5 : width - w;
                }

                ctx.fillText(lines[i], ox, i*lineHeight + offset);
            }

            //if (data.lines.length==1) this.style.minWidth = w;
        }
    }

    ElementStyle.Inherit(Elements.textnode);
})();
