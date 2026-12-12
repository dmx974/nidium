<component name="icon">
    <nss>
        icon: {
            width: 24,
            height: 24,
            fontFamily: "ionicons"
        }
    </nss>
    <layout class="icon">
    </layout>
    <script>
        module.exports = class extends Component {
            constructor(attr) {
                super(attr);

                this.shape = attr.shape || "";
                if (!this.shape) {
                    this.name = attr.name || "";
                    if (!this.style.width) this.style.width = Number(attr.size) || 24;
                    if (!this.style.height) this.style.height = Number(attr.size) || 24;
                    if (attr.color) this.style.color = attr.color;
                    return;
                }
                this.style.coating = 4;

                if (!this.style.lineHeight) {
                    this.style.lineHeight = this.style.height-1;
                }
            }

            // Element has already merged NSS, Tailwind and inline styles.
            // Only legacy shape icons use the fixed .icon font layout.
            updateNSS() {
                if (this.shape) super.updateNSS();
            }

            get name() { return this._name; }
            set name(value) {
                this._name = value;
                this.requestPaint();
            }

            paint(ctx, width, height) {
                super.paint(ctx, width, height);

                if (!this.shape) {
                    UI.drawIcon(ctx, this.name, width / 2, height / 2,
                        Math.min(width, height), this.style.color || UI.theme.foreground);
                    return;
                }

                let ox = 0;
                let icon = window.fontShapes[this.shape];
                let w = ctx.measureText(icon).width;

                let lineHeight  = this.style.lineHeight;
                let oy = Math.ceil(lineHeight*0.5);

                if (this.style.textAlign == "center") {
                    ox = (width-w)*0.5-1;
                }

                if (this.style.textAlign == "right") {
                    ox = (width-w);
                }

                ctx.fontFamily    = this.style.fontFamily;
                ctx.fontSize      = this.style.fontSize;
                ctx.fillStyle     = this.style.color;
                ctx.textBaseline  = "middle";
                
                ctx.fillText(icon, ox, oy-2);
            }
        }
    </script>
</component>
