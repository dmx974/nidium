/*
    The transport bar. Three canvases, by how often they change:

      bar       the panel, the buttons, tempo and signature        when one of them changes
      position  bars and time at the playhead                      at each frame while the song plays
      stats     frames per second, time of a frame, loads          four times per second

    so a frame of playback repaints a few digits, not the bar.
*/
(function() {

const DAW = window.DAW = window.DAW || {};
const T = DAW.theme;

function layer(parent) {
    const canvas = new Canvas(1, 1);
    canvas.position = "relative";
    canvas.ownSurface = false;
    parent.add(canvas);
    return canvas;
}

const POS_W = 300, STATS_W = 330;

class Transport {
    constructor(app, parent) {
        this.app = app;
        this.bar = layer(parent);
        this.barCtx = this.bar.getContext("2d");
        this.position = layer(parent);
        this.positionCtx = this.position.getContext("2d");
        this.stats = layer(parent);
        this.statsCtx = this.stats.getContext("2d");
        this.w = 1;
        this.dirty = true;
        this.shownPos = -1;
        this.statsText = ["", ""];
        this.buttons = [];
    }

    layout(x, y, w) {
        const h = T.transportH;
        this.x = x; this.y = y; this.w = w;
        this.bar.left = x; this.bar.top = y; this.bar.width = w; this.bar.height = h;
        this.posX = Math.max(250, Math.round(w / 2 - POS_W / 2));
        this.position.left = x + this.posX; this.position.top = y + 6; this.position.width = POS_W; this.position.height = h - 12;
        this.stats.left = x + w - STATS_W - 8; this.stats.top = y + 6; this.stats.width = STATS_W; this.stats.height = h - 12;
        this.dirty = true;
        this.shownPos = -1;
        this.drawStats();
    }

    invalidate() {
        this.dirty = true;
        this.app.requestFrame();
    }

    update(pos) {
        if (this.dirty) {
            this.dirty = false;
            this.drawBar();
        }
        if (pos != this.shownPos) {
            this.shownPos = pos;
            this.drawPosition(pos);
        }
    }

    drawBar() {
        const ctx = this.barCtx, w = this.w, h = T.transportH, app = this.app, project = app.project;

        this.bar.clear();
        ctx.fillStyle = T.css(T.panelHi);
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = T.css(T.edge);
        ctx.fillRect(0, h - 1, w, 1);

        ctx.fontFamily = T.font;
        ctx.fontSize = 13;
        ctx.fontWeight = 700;
        ctx.fillStyle = T.css(T.text);
        ctx.fillText("NIDIUM", 14, 28);
        ctx.fontWeight = 400;
        ctx.fillStyle = T.css(T.accent);
        ctx.fillText("DAW", 70, 28);

        // Stop, play, loop
        this.buttons = [];
        const bx = this.posX - 118, by = 10, bs = 26;
        const button = (i, name, on, color, draw) => {
            const x = bx + i * (bs + 6);
            ctx.fillStyle = T.css(on ? color : T.bg);
            ctx.beginPath();
            ctx.arc(x + bs / 2, by + bs / 2, bs / 2, 0, Math.PI * 2, false);
            ctx.fill();
            ctx.fillStyle = on ? "#111" : T.css(T.textDim);
            draw(x + bs / 2, by + bs / 2);
            this.buttons.push({ name, x, y: by, w: bs, h: bs });
        };
        button(0, "stop", false, T.text, (cx, cy) => ctx.fillRect(cx - 4.5, cy - 4.5, 9, 9));
        button(1, "play", app.playing, T.ok, (cx, cy) => {
            ctx.beginPath();
            ctx.moveTo(cx - 3.5, cy - 5.5); ctx.lineTo(cx + 6, cy); ctx.lineTo(cx - 3.5, cy + 5.5);
            ctx.closePath();
            ctx.fill();
        });
        button(2, "loop", project.loop.on, T.loop, (cx, cy) => {
            ctx.strokeStyle = ctx.fillStyle;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(cx, cy, 5, Math.PI * 0.2, Math.PI * 1.75, false);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx + 2, cy - 7.5); ctx.lineTo(cx + 7, cy - 4); ctx.lineTo(cx + 1.5, cy - 1.5);
            ctx.closePath();
            ctx.fill();
        });

        // Tempo and signature
        const tx = this.posX + POS_W + 18;
        ctx.fontSize = 9;
        ctx.fillStyle = T.css(T.textFaint);
        ctx.fillText("TEMPO", tx, 17);
        ctx.fillText("SIGNATURE", tx + 76, 17);
        ctx.fontSize = 15;
        ctx.fontFeatureSettings = "tnum";
        ctx.fillStyle = T.css(T.text);
        ctx.fillText(project.tempo.toFixed(2), tx, 35);
        ctx.fillText(project.beatsPerBar + " / " + project.beatUnit, tx + 76, 35);
        ctx.fontFeatureSettings = "normal";
    }

    drawPosition(pos) {
        const ctx = this.positionCtx, project = this.app.project, w = POS_W, h = T.transportH - 12;

        this.position.clear();
        ctx.fillStyle = T.css(T.edge);
        ctx.fillRect(0, 0, w, h);
        ctx.fontFamily = T.font;
        ctx.fontFeatureSettings = "tnum";
        ctx.fontSize = 22;
        ctx.fontWeight = 300;
        ctx.fillStyle = T.css(T.accent);
        ctx.fillText(project.bbt(pos), 12, 25);
        ctx.fillStyle = T.css(T.text);
        ctx.textAlign = "right";
        ctx.fillText(project.timecode(pos), w - 12, 25);
        ctx.textAlign = "left";
        ctx.fontWeight = 400;
    }

    setStats(line1, line2) {
        if (line1 == this.statsText[0] && line2 == this.statsText[1]) return;
        this.statsText = [line1, line2];
        this.drawStats();
    }

    drawStats() {
        const ctx = this.statsCtx;
        this.stats.clear();
        ctx.fontFamily = T.font;
        ctx.fontFeatureSettings = "tnum";
        ctx.fontSize = 10;
        ctx.textAlign = "right";
        ctx.fillStyle = T.css(T.textDim);
        ctx.fillText(this.statsText[0], STATS_W, 12);
        ctx.fillStyle = T.css(T.textFaint);
        ctx.fillText(this.statsText[1], STATS_W, 28);
        ctx.textAlign = "left";
    }

    mouseDown(e) {
        const x = e.x - this.x, y = e.y - this.y;
        if (y < 0 || y >= T.transportH) return false;
        for (const b of this.buttons) {
            if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) {
                this.app.command(b.name);
            }
        }
        return true;
    }
}

DAW.Transport = Transport;

})();
