/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    <ui-video-player src="movie.mp4" autoplay loop controls />

    Native hardware-accelerated video player component powered by Nidium's
    FFmpeg 9.1 + D3D11VA / VideoToolbox zero-copy Video engine, WASAPI/Audio
    DSP routing, and optional real-time WebGL 2 GPU color-grading / shader pass.

    Props:
        src        : file path or HTTP(S) URL
        autoplay   : start playing once ready (default false)
        loop       : restart automatically when reaching the end (default false)
        muted      : mute audio output (default false)
        volume     : 0..1 audio gain (default 1)
        controls   : show built-in overlay transport HUD (default true)
        shader     : "none" | "cinema" | "noir" | "vibrant" | "crt" | "edge"
        exposure   : -1..1 EV offset (default 0)
        contrast   : 0.5..2.0 (default 1)
        saturation : 0..2.0 (default 1)

    Methods:
        open(src), play(), pause(), toggle(), stop(), close(),
        seek(seconds), nextFrame(), prevFrame(), setVolume(v), setMuted(m),
        setShader(name), setGrade({ exposure, contrast, saturation }), getStats()

    Events:
        ready, play, pause, stop, end, seek, frame, timeupdate, error, stats
*/
(function() {
    const Elements = require("Elements");
    const { ElementStyle } = require("ElementsStyles");

    const SHADER_MODES = {
        none: 0,
        cinema: 1,
        noir: 2,
        vibrant: 3,
        crt: 4,
        edge: 5
    };

    const VS_SRC = `#version 300 es
    in vec2 aPos;
    out vec2 vUv;
    void main() {
        vUv = aPos * 0.5 + 0.5;
        gl_Position = vec4(aPos, 0.0, 1.0);
    }`;

    const FS_SRC = `#version 300 es
    precision highp float;
    uniform sampler2D uTex;
    uniform vec4 uRect;      // (ox, oy, sx, sy) letterbox fit in normalized UV
    uniform vec4 uGrade;     // (exposure, contrast, saturation, time)
    uniform int uMode;       // 0=none, 1=cinema, 2=noir, 3=vibrant, 4=crt, 5=edge
    uniform vec2 uRes;
    in vec2 vUv;
    out vec4 outColor;

    float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    vec3 applyGrade(vec3 c, float expv, float cont, float sat) {
        c *= pow(2.0, expv);
        c = (c - 0.5) * cont + 0.5;
        float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(luma), c, sat);
        return clamp(c, 0.0, 1.0);
    }

    void main() {
        vec2 uv = (vUv - uRect.xy) / uRect.zw;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
            outColor = vec4(0.02, 0.02, 0.03, 1.0);
            return;
        }
        // Flip Y for Skia/Video -> GL coordinates
        vec2 sampleUv = vec2(uv.x, 1.0 - uv.y);

        vec3 col = texture(uTex, sampleUv).rgb;
        col = applyGrade(col, uGrade.x, uGrade.y, uGrade.z);

        if (uMode == 1) {
            // Cinema Teal-Orange + subtle filmic S-curve + soft vignette
            vec3 shadows = vec3(0.02, 0.08, 0.12);
            vec3 highs   = vec3(1.06, 0.99, 0.90);
            float l = dot(col, vec3(0.299, 0.587, 0.114));
            col = mix(col + shadows * (1.0 - l) * 0.45, col * highs, smoothstep(0.2, 0.85, l));
            col = col * col * (3.0 - 2.0 * col) * 0.35 + col * 0.65;
            vec2 d = uv - 0.5;
            col *= 1.0 - dot(d, d) * 0.55;
        } else if (uMode == 2) {
            // Film Noir + dynamic analog grain
            float g = dot(col, vec3(0.25, 0.60, 0.15));
            g = smoothstep(0.05, 0.94, g);
            float grain = (hash(uv * uRes + fract(uGrade.w * 13.7)) - 0.5) * 0.08;
            vec2 d = uv - 0.5;
            col = vec3(clamp(g + grain, 0.0, 1.0)) * (1.0 - dot(d, d) * 0.7);
        } else if (uMode == 3) {
            // Vibrant HDR punch + micro-contrast
            vec2 px = 1.0 / max(uRes, vec2(1.0));
            vec3 blur = (
                texture(uTex, sampleUv + vec2(px.x, 0.0)).rgb +
                texture(uTex, sampleUv - vec2(px.x, 0.0)).rgb +
                texture(uTex, sampleUv + vec2(0.0, px.y)).rgb +
                texture(uTex, sampleUv - vec2(0.0, px.y)).rgb
            ) * 0.25;
            col = clamp(col + (col - applyGrade(blur, uGrade.x, uGrade.y, uGrade.z)) * 0.55, 0.0, 1.0);
            float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
            col = mix(vec3(l), col, 1.32);
        } else if (uMode == 4) {
            // Retro CRT phosphor scanlines + subtle chromatic aberration
            vec2 off = vec2(0.0018, 0.0);
            float r = texture(uTex, sampleUv + off).r;
            float g = texture(uTex, sampleUv).g;
            float b = texture(uTex, sampleUv - off).b;
            col = applyGrade(vec3(r, g, b), uGrade.x, uGrade.y, uGrade.z);
            float scan = 0.86 + 0.14 * sin(uv.y * uRes.y * 1.6);
            col *= scan;
            vec2 d = uv - 0.5;
            col *= 1.0 - dot(d, d) * 0.65;
        } else if (uMode == 5) {
            // Sobel edge neon overlay
            vec2 px = 1.5 / max(uRes, vec2(1.0));
            vec3 tl = texture(uTex, sampleUv + vec2(-px.x, -px.y)).rgb;
            vec3 tr = texture(uTex, sampleUv + vec2( px.x, -px.y)).rgb;
            vec3 bl = texture(uTex, sampleUv + vec2(-px.x,  px.y)).rgb;
            vec3 br = texture(uTex, sampleUv + vec2( px.x,  px.y)).rgb;
            vec3 gx = (tr + br) - (tl + bl);
            vec3 gy = (bl + br) - (tl + tr);
            float edge = clamp(length(gx) + length(gy), 0.0, 1.0);
            col = mix(col * 0.22, vec3(0.18, 0.88, 1.0) * edge * 1.6, smoothstep(0.12, 0.65, edge));
        }

        outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }`;

    function fmtTime(sec) {
        if (!isFinite(sec) || sec < 0) sec = 0;
        const total = Math.floor(sec);
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        const pad = (n) => (n < 10 ? "0" + n : "" + n);
        return `${pad(h)}:${pad(m)}:${pad(s)}`;
    }

    function clamp(v, lo, hi) {
        return v < lo ? lo : v > hi ? hi : v;
    }

    /* Overlay transport HUD drawn crisply over the video viewport */
    class VideoControlsOverlay extends UI.Component {
        constructor(owner) {
            super({});
            this.owner = owner;
            this.style.position = "relative";
            this.style.left = 0;
            this.style.top = 0;
            this._hoverX = -1;
            this._hoverY = -1;
            this._dragMode = null; // "seek" | "vol"
            this._rects = {};
            this._lastActivity = Date.now();
            this._lastClick = 0;

            this.on("mousemove", (e) => {
                this._hoverX = e.layerX;
                this._hoverY = e.layerY;
                this.wake();
            });
            this.on("mouseleave", () => {
                this._hoverX = -1;
                this._hoverY = -1;
                this.requestPaint();
            });
        }

        wake() {
            this._lastActivity = Date.now();
            this.requestPaint();
            clearTimeout(this._hideTimer);
            this._hideTimer = setTimeout(() => this.requestPaint(), 2500);
        }

        _hit(r, x, y) {
            return r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
        }

        _seekFromX(x) {
            const bar = this._rects.bar;
            const dur = this.owner._duration;
            if (!bar || bar.w <= 0 || dur <= 0) return;
            const frac = clamp((x - bar.x) / bar.w, 0, 1);
            this.owner.seek(frac * dur);
        }

        _volFromX(x) {
            const vb = this._rects.volBar;
            if (!vb || vb.w <= 0) return;
            const frac = clamp((x - vb.x) / vb.w, 0, 1);
            this.owner.setVolume(frac);
            if (frac > 0 && this.owner._muted) this.owner.setMuted(false);
        }

        onPointerDown(e) {
            this.wake();
            const x = e.layerX, y = e.layerY;
            this._dragMode = null;
            this._downWinX = e.x;
            this._downLayerX = x;

            if (!this.owner.controls) {
                this.owner.toggle();
                return;
            }

            if (this._hit(this._rects.barHit, x, y)) {
                this._dragMode = "seek";
                this._seekFromX(x);
                return;
            }
            if (this._hit(this._rects.volHit, x, y)) {
                this._dragMode = "vol";
                this._volFromX(x);
                return;
            }
            if (this._hit(this._rects.playBtn, x, y)) {
                this.owner.toggle();
                return;
            }
            if (this._hit(this._rects.prevBtn, x, y)) {
                this.owner.prevFrame();
                return;
            }
            if (this._hit(this._rects.nextBtn, x, y)) {
                this.owner.nextFrame();
                return;
            }
            if (this._hit(this._rects.muteBtn, x, y)) {
                this.owner.setMuted(!this.owner._muted);
                return;
            }
            if (this._hit(this._rects.loopBtn, x, y)) {
                this.owner.loop = !this.owner.loop;
                this.requestPaint();
                return;
            }

            // Clicking anywhere on the video stage toggles play/pause (double-click emits "dblclick")
            const now = Date.now();
            if (now - this._lastClick < 300) {
                this._lastClick = 0;
                this.owner.emit("dblclick", {});
            } else {
                this._lastClick = now;
                this.owner.toggle();
            }
        }

        onPointerMove(dx) {
            if (!this._dragMode) return;
            this.wake();
            const lx = this._downLayerX + dx;
            if (this._dragMode === "seek") {
                this._seekFromX(lx);
            } else if (this._dragMode === "vol") {
                this._volFromX(lx);
            }
        }

        onPointerUp() {
            this._dragMode = null;
            this.requestPaint();
        }

        paint(ctx, w, h) {
            const o = this.owner;
            if (w < 120 || h < 80) return;

            const accent = o.accent || "#c8f53b";

            // Optional floating Hardware Telemetry HUD (always visible when hud=true)
            if (o.hud) {
                const hw = 232, hh = 64, hx = 14, hy = 14;
                ctx.fillStyle = "rgba(9, 10, 14, 0.80)";
                ctx.fillRect(hx, hy, hw, hh, 8);
                ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
                ctx.lineWidth = 1;
                ctx.strokeRect(hx, hy, hw, hh, 8);

                const dec = o._decoder === "gpu" ? "GPU ZERO-COPY"
                          : o._decoder === "gpu-copy" ? "GPU DECODE"
                          : (o._decoder || "INIT").toUpperCase();
                const decCol = o._decoder === "gpu" ? accent : "#d4d4d8";
                ctx.font = "600 10px Consolas";
                ctx.textBaseline = "middle";
                ctx.fillStyle = decCol;
                ctx.fillText(o._shaderActive() ? `${dec} · GL2` : dec, hx + 10, hy + 15);
                ctx.fillStyle = "#f4f4f5";
                ctx.textAlign = "right";
                ctx.fillText(`${o._fps.toFixed(1)} FPS`, hx + hw - 10, hy + 15);
                ctx.textAlign = "left";

                ctx.font = "500 11px Consolas";
                ctx.fillStyle = "#a1a1aa";
                const res = o._width > 0 ? `${o._width}×${o._height}` : "—";
                const br  = o._bitrate > 0 ? `${(o._bitrate / 1000000).toFixed(1)} Mbps` : "—";
                ctx.fillText(res, hx + 10, hy + 34);
                ctx.textAlign = "right";
                ctx.fillText(br, hx + hw - 10, hy + 34);
                ctx.textAlign = "left";

                const v = o._video;
                const sh = v ? (v.shownFrames || 0) : 0;
                const dr = v ? (v.droppedFrames || 0) : 0;
                const fs = document.getFrameStats ? document.getFrameStats() : null;
                const rms = fs && typeof fs.renderMs === "number" ? `${fs.renderMs.toFixed(2)} ms` : "—";
                ctx.font = "500 10px Consolas";
                ctx.fillStyle = "#71717a";
                ctx.fillText(`${sh} frames · ${dr} drop`, hx + 10, hy + 51);
                ctx.fillStyle = "#34d399";
                ctx.textAlign = "right";
                ctx.fillText(rms, hx + hw - 10, hy + 51);
                ctx.textAlign = "left";
            }

            if (!o.controls) return;

            const idleMs = Date.now() - this._lastActivity;
            const inBar = this._hoverY >= h - 76 && this._hoverY <= h;
            const show = !o._playing || o._error || o._loading || this._dragMode !== null || inBar || idleMs < 4000;

            // Error / Loading / Paused center emblem
            if (o._error) {
                ctx.fillStyle = "rgba(10, 10, 14, 0.78)";
                ctx.fillRect(0, 0, w, h);
                ctx.fillStyle = "#f87171";
                ctx.font = "600 14px Segoe UI";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText("Playback Error: " + o._error, w / 2, h / 2);
                ctx.textAlign = "left";
            } else if (o._loading) {
                ctx.fillStyle = "rgba(9, 9, 13, 0.55)";
                ctx.fillRect(w / 2 - 74, h / 2 - 20, 148, 40, 20);
                ctx.fillStyle = "#e4e4e7";
                ctx.font = "500 13px Segoe UI";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText("Opening stream...", w / 2, h / 2);
                ctx.textAlign = "left";
            } else if (!o._playing && o._ready) {
                const r = 28;
                const cx = w / 2, cy = h / 2 - 10;
                ctx.fillStyle = "rgba(12, 13, 18, 0.68)";
                ctx.beginPath();
                ctx.arc(cx, cy, r, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
                ctx.lineWidth = 1.5;
                ctx.stroke();
                ctx.fillStyle = "#ffffff";
                ctx.beginPath();
                ctx.moveTo(cx - 7, cy - 11);
                ctx.lineTo(cx + 13, cy);
                ctx.lineTo(cx - 7, cy + 11);
                ctx.closePath();
                ctx.fill();
            }

            if (!show) return;

            // Bottom translucent cinema bar (tribute to the original Nidium player: Play | Volume | Full-width glowing scrubber | HH:MM:SS)
            const hudH = 44;
            const y0 = h - hudH;
            const cy = y0 + hudH / 2;

            // Frosted translucent bar with subtle top hair-line
            const grad = ctx.createLinearGradient(0, y0, 0, h);
            grad.addColorStop(0, "rgba(22, 24, 30, 0.76)");
            grad.addColorStop(1, "rgba(10, 11, 15, 0.90)");
            ctx.fillStyle = grad;
            ctx.fillRect(0, y0, w, hudH);
            ctx.fillStyle = "rgba(255, 255, 255, 0.10)";
            ctx.fillRect(0, y0, w, 1);

            let lx = 10;

            const drawLeftBtn = (key, bw, drawFn, active) => {
                const r = { x: lx, y: cy - 14, w: bw, h: 28 };
                this._rects[key] = r;
                const hov = this._hit(r, this._hoverX, this._hoverY);
                if (hov || active) {
                    ctx.fillStyle = active ? "rgba(200, 245, 59, 0.18)" : "rgba(255, 255, 255, 0.10)";
                    ctx.fillRect(r.x, r.y, r.w, r.h, 5);
                }
                drawFn(r.x + r.w / 2, r.y + r.h / 2, active ? accent : "#f4f4f5");
                lx += bw + 4;
            };

            // Play / Pause
            drawLeftBtn("playBtn", 30, (mx, my, col) => {
                ctx.fillStyle = col;
                if (o._playing) {
                    ctx.fillRect(mx - 5, my - 6, 3.5, 12, 1);
                    ctx.fillRect(mx + 1.5, my - 6, 3.5, 12, 1);
                } else {
                    ctx.beginPath();
                    ctx.moveTo(mx - 4, my - 6.5);
                    ctx.lineTo(mx + 7, my);
                    ctx.lineTo(mx - 4, my + 6.5);
                    ctx.closePath();
                    ctx.fill();
                }
            }, false);

            // Speaker / Mute icon + Volume bar on the left (just like the classic Nidium player)
            if (w >= 460) {
                drawLeftBtn("muteBtn", 26, (mx, my, col) => {
                    const muted = o._muted || !o._hasAudio || o._volume <= 0.001;
                    ctx.fillStyle = muted ? "#71717a" : col;
                    ctx.beginPath();
                    ctx.moveTo(mx - 6, my - 3);
                    ctx.lineTo(mx - 2.5, my - 3);
                    ctx.lineTo(mx + 1.5, my - 6.5);
                    ctx.lineTo(mx + 1.5, my + 6.5);
                    ctx.lineTo(mx - 2.5, my + 3);
                    ctx.lineTo(mx - 6, my + 3);
                    ctx.closePath();
                    ctx.fill();
                    if (!muted) {
                        ctx.strokeStyle = col;
                        ctx.lineWidth = 1.4;
                        ctx.beginPath();
                        ctx.arc(mx + 2, my, 4.2, -0.75, 0.75);
                        ctx.stroke();
                    } else {
                        ctx.strokeStyle = "#f87171";
                        ctx.lineWidth = 1.5;
                        ctx.beginPath();
                        ctx.moveTo(mx + 3.5, my - 3.5);
                        ctx.lineTo(mx + 8.5, my + 3.5);
                        ctx.moveTo(mx + 8.5, my - 3.5);
                        ctx.lineTo(mx + 3.5, my + 3.5);
                        ctx.stroke();
                    }
                }, false);

                const vw = 68;
                const vy = cy - 2;
                this._rects.volBar = { x: lx, y: vy, w: vw, h: 4 };
                this._rects.volHit = { x: lx - 4, y: cy - 12, w: vw + 8, h: 24 };
                const effVol = o._muted ? 0 : o._volume;
                ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
                ctx.fillRect(lx, vy, vw, 4, 2);
                ctx.fillStyle = o._hasAudio ? "rgba(255, 255, 255, 0.72)" : "#52525b";
                ctx.fillRect(lx, vy, vw * effVol, 4, 2);
                ctx.fillStyle = "#e4e4e7";
                ctx.beginPath();
                ctx.arc(lx + vw * effVol, cy, 4.5, 0, Math.PI * 2);
                ctx.fill();
                lx += vw + 12;
            }

            // Right cluster (laid out right-to-left so the glowing timeline stretches seamlessly in between)
            let rx = w - 12;

            // Timecode HH:MM:SS (rightmost, matching classic player)
            const tc = fmtTime(o._position);
            ctx.font = "500 12px Consolas";
            const tcW = 62;
            rx -= tcW;
            ctx.fillStyle = "#d4d4d8";
            ctx.textAlign = "right";
            ctx.textBaseline = "middle";
            ctx.fillText(tc, rx + tcW, cy);
            ctx.textAlign = "left";
            rx -= 8;

            // Loop button
            const loopW = 36;
            rx -= loopW;
            this._rects.loopBtn = { x: rx, y: cy - 12, w: loopW, h: 24 };
            if (this._hit(this._rects.loopBtn, this._hoverX, this._hoverY) || o.loop) {
                ctx.fillStyle = o.loop ? "rgba(200, 245, 59, 0.18)" : "rgba(255, 255, 255, 0.10)";
                ctx.fillRect(rx, cy - 12, loopW, 24, 5);
            }
            ctx.fillStyle = o.loop ? accent : "#a1a1aa";
            ctx.font = "600 10px Consolas";
            ctx.textAlign = "center";
            ctx.fillText("LOOP", rx + loopW / 2, cy);
            ctx.textAlign = "left";
            rx -= 6;

            // Frame-step prev/next buttons (when width allows)
            if (w >= 540) {
                const drawRightBtn = (key, bw, drawFn) => {
                    rx -= bw;
                    const r = { x: rx, y: cy - 12, w: bw, h: 24 };
                    this._rects[key] = r;
                    if (this._hit(r, this._hoverX, this._hoverY)) {
                        ctx.fillStyle = "rgba(255, 255, 255, 0.10)";
                        ctx.fillRect(r.x, r.y, r.w, r.h, 5);
                    }
                    drawFn(r.x + r.w / 2, r.y + r.h / 2, "#d4d4d8");
                    rx -= 4;
                };
                drawRightBtn("nextBtn", 22, (mx, my, col) => {
                    ctx.fillStyle = col;
                    ctx.fillRect(mx + 2.5, my - 4.5, 1.8, 9);
                    ctx.beginPath();
                    ctx.moveTo(mx - 4.5, my - 4.5);
                    ctx.lineTo(mx + 1.5, my);
                    ctx.lineTo(mx - 4.5, my + 4.5);
                    ctx.closePath();
                    ctx.fill();
                });
                drawRightBtn("prevBtn", 22, (mx, my, col) => {
                    ctx.fillStyle = col;
                    ctx.fillRect(mx - 4.3, my - 4.5, 1.8, 9);
                    ctx.beginPath();
                    ctx.moveTo(mx + 4.5, my - 4.5);
                    ctx.lineTo(mx - 1.5, my);
                    ctx.lineTo(mx + 4.5, my + 4.5);
                    ctx.closePath();
                    ctx.fill();
                });
                rx -= 6;
            }

            // Full-width glowing neon-lime timeline scrubber between lx and rx
            const barX = lx;
            const barW = Math.max(40, rx - barX);
            const barH = (this._dragMode === "seek" || this._hit(this._rects.barHit, this._hoverX, this._hoverY)) ? 7 : 5;
            const barY = cy - barH / 2;
            this._rects.bar = { x: barX, y: barY, w: barW, h: barH };
            this._rects.barHit = { x: barX - 4, y: cy - 14, w: barW + 8, h: 28 };

            const frac = o._duration > 0 ? clamp(o._position / o._duration, 0, 1) : 0;
            // Track trough
            ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
            ctx.fillRect(barX, barY, barW, barH, barH / 2);
            ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
            ctx.lineWidth = 1;
            ctx.strokeRect(barX, barY, barW, barH, barH / 2);

            // Glowing progress fill
            if (frac > 0) {
                const fw = Math.max(barH, barW * frac);
                ctx.fillStyle = "rgba(200, 245, 59, 0.24)";
                ctx.fillRect(barX - 1, barY - 2, fw + 2, barH + 4, (barH + 4) / 2);
                ctx.fillStyle = accent;
                ctx.fillRect(barX, barY, fw, barH, barH / 2);
            }

            // Hover ghost + floating timecode pill
            if (this._hit(this._rects.barHit, this._hoverX, this._hoverY) && o._duration > 0) {
                const hf = clamp((this._hoverX - barX) / barW, 0, 1);
                const hx = barX + hf * barW;
                ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
                ctx.fillRect(hx - 1, barY - 2, 2, barH + 4);
                const tip = fmtTime(hf * o._duration);
                const tw = 66;
                const tx = clamp(hx - tw / 2, barX, barX + barW - tw);
                ctx.fillStyle = "rgba(12, 13, 18, 0.94)";
                ctx.fillRect(tx, y0 - 26, tw, 20, 4);
                ctx.strokeStyle = "rgba(200, 245, 59, 0.45)";
                ctx.lineWidth = 1;
                ctx.strokeRect(tx, y0 - 26, tw, 20, 4);
                ctx.fillStyle = "#f4f4f5";
                ctx.font = "500 11px Consolas";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(tip, tx + tw / 2, y0 - 16);
                ctx.textAlign = "left";
            }

            // Scrubber thumb when hovered or dragging
            if (this._dragMode === "seek" || this._hit(this._rects.barHit, this._hoverX, this._hoverY)) {
                const thumbX = barX + barW * frac;
                ctx.fillStyle = "#ffffff";
                ctx.beginPath();
                ctx.arc(thumbX, cy, this._dragMode === "seek" ? 6.5 : 5, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }
    ElementStyle.Inherit(VideoControlsOverlay);

    class VideoPlayer extends UI.Component {
        static get props() {
            return {
                src:        { type: String,  default: "" },
                autoplay:   { type: Boolean, default: false },
                loop:       { type: Boolean, default: false },
                muted:      { type: Boolean, default: false },
                volume:     { type: Number,  default: 1 },
                controls:   { type: Boolean, default: true },
                hud:        { type: Boolean, default: false },
                filter:     { type: String,  default: "none" },
                exposure:   { type: Number,  default: 0 },
                contrast:   { type: Number,  default: 1 },
                saturation: { type: Number,  default: 1 },
                accent:     { type: String,  default: "#c8f53b" }
            };
        }

        get interactive() { return false; }

        constructor(attributes) {
            super(attributes);
            this.overflow = false;
            this.style.backgroundColor = "#06070a";

            this._playing = false;
            this._ready = false;
            this._loading = false;
            this._error = "";
            this._duration = 0;
            this._position = 0;
            this._width = 0;
            this._height = 0;
            this._bitrate = 0;
            this._decoder = "";
            this._hasAudio = false;
            this._volume = clamp(Number(this.volume ?? 1), 0, 1);
            this._muted = Boolean(this.muted);
            this._shader = String(this.filter || "none");
            this._exposure = Number(this.exposure || 0);
            this._contrast = Number(this.contrast || 1);
            this._saturation = Number(this.saturation || 1);

            this._fpsFrames = 0;
            this._fpsTime = Date.now();
            this._fps = 0;
            this._lastUIUpdate = 0;

            // 1. Native 2D decode canvas owned by C++ Video
            this.stageCanvas = new Canvas();
            this.stageCanvas.ownSurface = true;
            this.stageCanvas.flexGrow = 1;
            this.stageCanvas.width = "100%";
            this.stageCanvas.height = "100%";
            this.stageCanvas.getContext("2d");
            this.add(this.stageCanvas);

            // 2. Optional WebGL 2 post-processing shader canvas (hidden when filter == "none" & neutral grade)
            this.glCanvas = null;
            this._gl = null;
            this._glProg = null;
            this._glTex = null;
            this._glVao = null;
            this._glLoc = null;
            this._hasFrame = false;

            // 3. Overlay transport HUD
            this.overlay = new VideoControlsOverlay(this);
            this.add(this.overlay);

            // 4. Audio DSP gain + target chain (shared per player)
            this._audioCtx = null;
            this._gainNode = null;
            this._targetNode = null;
            this._sourceNode = null;
            this._video = null;
            this._initialized = true;

            this._syncChildSizes = () => {
                const d = this.getDimensions();
                const w = Math.max(0, Math.round(d.width || 0));
                const h = Math.max(0, Math.round(d.height || 0));
                if (w > 0 && h > 0) {
                    this.stageCanvas.width = w;
                    this.stageCanvas.height = h;
                    this.overlay.style.width = w;
                    this.overlay.style.height = h;
                    if (this.glCanvas) {
                        this.glCanvas.width = w;
                        this.glCanvas.height = h;
                    }
                    if (this._video && this._ready) {
                        this._video.setSize(-1, -1);
                    }
                    if (this._shaderActive() && this._hasFrame) {
                        this._renderGL();
                    }
                    this.overlay.requestPaint();
                }
            };

            this.on("resize", () => this._syncChildSizes());
            window.on("resize", () => setTimeout(() => this._syncChildSizes(), 0));
            setTimeout(() => this._syncChildSizes(), 0);

            if (this.src) {
                setTimeout(() => this.open(this.src), 0);
            }
        }

        _shaderActive() {
            return (SHADER_MODES[this._shader] || 0) !== 0
                || Math.abs(this._exposure) > 0.005
                || Math.abs(this._contrast - 1.0) > 0.005
                || Math.abs(this._saturation - 1.0) > 0.005;
        }

        _ensureAudioChain() {
            if (this._audioCtx || typeof Audio === "undefined") return;
            try {
                this._audioCtx = Audio.getContext();
                this._gainNode = this._audioCtx.createNode("gain", 2, 2);
                this._targetNode = this._audioCtx.createNode("target", 2, 0);
                this._gainNode.set("gain", this._muted ? 0 : this._volume);
                for (let i = 0; i < 2; i++) {
                    this._audioCtx.connect(this._gainNode.output[i], this._targetNode.input[i]);
                }
            } catch (e) {
                this._audioCtx = null;
            }
        }

        _disconnectSource() {
            if (this._audioCtx && this._sourceNode && this._gainNode) {
                try {
                    const ch = Math.min(2, this._sourceNode.output ? this._sourceNode.output.length : 0);
                    for (let i = 0; i < ch; i++) {
                        this._audioCtx.disconnect(this._sourceNode.output[i], this._gainNode.input[i]);
                    }
                    if (ch === 1) {
                        this._audioCtx.disconnect(this._sourceNode.output[0], this._gainNode.input[1]);
                    }
                } catch (e) { /* already released */ }
            }
            this._sourceNode = null;
            this._hasAudio = false;
        }

        _ensureGL() {
            if (this._gl) return true;
            try {
                this.glCanvas = new Canvas();
                this.glCanvas.position = "relative";
                this.glCanvas.left = 0;
                this.glCanvas.top = 0;
                const d = this.getDimensions();
                this.glCanvas.width = Math.max(1, Math.round(d.width || 640));
                this.glCanvas.height = Math.max(1, Math.round(d.height || 360));
                this.glCanvas.pointerEvents = false;
                // Insert right before overlay so controls remain above WebGL
                this.add(this.glCanvas);
                // Re-append overlay on top
                this.overlay.removeFromParent();
                this.add(this.overlay);

                const gl = this.glCanvas.getContext("webgl2", { pixelRatio: window.devicePixelRatio || 1 });
                if (!gl) return false;
                this._gl = gl;

                const compile = (type, src) => {
                    const sh = gl.createShader(type);
                    gl.shaderSource(sh, src);
                    gl.compileShader(sh);
                    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
                        throw new Error(gl.getShaderInfoLog(sh) || "shader compile failed");
                    }
                    return sh;
                };

                const vs = compile(gl.VERTEX_SHADER, VS_SRC);
                const fs = compile(gl.FRAGMENT_SHADER, FS_SRC);
                const prog = gl.createProgram();
                gl.attachShader(prog, vs);
                gl.attachShader(prog, fs);
                gl.linkProgram(prog);
                if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
                    throw new Error(gl.getProgramInfoLog(prog) || "program link failed");
                }
                this._glProg = prog;

                const vao = gl.createVertexArray();
                gl.bindVertexArray(vao);
                const buf = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, buf);
                gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
                    -1, -1,  1, -1, -1,  1,
                    -1,  1,  1, -1,  1,  1
                ]), gl.STATIC_DRAW);
                const locPos = gl.getAttribLocation(prog, "aPos");
                gl.enableVertexAttribArray(locPos);
                gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 0, 0);
                gl.bindVertexArray(null);
                this._glVao = vao;

                const tex = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                this._glTex = tex;

                this._glLoc = {
                    uTex:   gl.getUniformLocation(prog, "uTex"),
                    uRect:  gl.getUniformLocation(prog, "uRect"),
                    uGrade: gl.getUniformLocation(prog, "uGrade"),
                    uMode:  gl.getUniformLocation(prog, "uMode"),
                    uRes:   gl.getUniformLocation(prog, "uRes")
                };
                return true;
            } catch (e) {
                console.error("[ui-video-player] WebGL 2 shader init failed:", e.message || e);
                this._gl = null;
                return false;
            }
        }

        _syncGLVisibility() {
            const active = this._shaderActive();
            if (active) {
                if (this._ensureGL() && this.glCanvas) {
                    this.glCanvas.display = true;
                    if (this._hasFrame) this._renderGL();
                }
            } else if (this.glCanvas) {
                this.glCanvas.display = false;
            }
            this.overlay.requestPaint();
        }

        _renderGL() {
            if (!this._gl || !this._video || !this._hasFrame || !this.glCanvas) return;
            const gl = this._gl;
            const dim = this.glCanvas.getDimensions();
            const cw = Math.max(1, Math.round(dim.width || 640));
            const ch = Math.max(1, Math.round(dim.height || 360));
            const vw = Math.max(1, this._width || cw);
            const vh = Math.max(1, this._height || ch);

            // Aspect-ratio preserving fit rect in normalized [0..1] UV
            const cAspect = cw / ch;
            const vAspect = vw / vh;
            let sx = 1, sy = 1, ox = 0, oy = 0;
            if (vAspect > cAspect) {
                sy = cAspect / vAspect;
                oy = (1 - sy) * 0.5;
            } else {
                sx = vAspect / cAspect;
                ox = (1 - sx) * 0.5;
            }

            try {
                gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, this._glTex);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this._video);

                gl.useProgram(this._glProg);
                gl.uniform1i(this._glLoc.uTex, 0);
                gl.uniform4f(this._glLoc.uRect, ox, oy, sx, sy);
                gl.uniform4f(this._glLoc.uGrade, this._exposure, this._contrast, this._saturation, performance.now() * 0.001);
                gl.uniform1i(this._glLoc.uMode, SHADER_MODES[this._shader] || 0);
                gl.uniform2f(this._glLoc.uRes, cw, ch);

                gl.bindVertexArray(this._glVao);
                gl.drawArrays(gl.TRIANGLES, 0, 6);
                gl.bindVertexArray(null);
            } catch (e) {
                // Frame not ready yet
            }
        }

        propChanged(name, value) {
            if (!this._initialized) return;
            if (name === "src" && value) {
                this.open(value);
            } else if (name === "volume") {
                this.setVolume(value);
            } else if (name === "muted") {
                this.setMuted(value);
            } else if (name === "filter") {
                this.setShader(value);
            } else if (name === "exposure" || name === "contrast" || name === "saturation") {
                this["_" + name] = Number(value);
                this._syncGLVisibility();
            } else if (name === "controls" || name === "loop" || name === "hud") {
                this.overlay && this.overlay.requestPaint();
            }
        }

        open(src) {
            if (!src) return;
            this.close();
            this._src = String(src);
            this._loading = true;
            this._ready = false;
            this._error = "";
            this._playing = false;
            this._hasFrame = false;
            this._position = 0;
            this._duration = 0;
            this._fps = 0;
            this._fpsFrames = 0;
            this._fpsTime = Date.now();
            this.overlay.requestPaint();

            if (typeof Video === "undefined") {
                this._loading = false;
                this._error = "Native Video engine unavailable";
                this.overlay.requestPaint();
                this.emit("error", { error: this._error });
                return;
            }

            const v = new Video(this.stageCanvas);
            this._video = v;

            v.addEventListener("ready", () => {
                if (this._video !== v) return;
                this._loading = false;
                this._ready = true;
                this._width = v.width;
                this._height = v.height;
                this._duration = v.duration || 0;
                this._bitrate = v.bitrate || 0;
                this._decoder = v.decoder || "";

                // Connect native audio node if present
                const anode = v.getAudioNode ? v.getAudioNode() : null;
                if (anode) {
                    this._ensureAudioChain();
                    if (this._audioCtx && this._gainNode) {
                        try {
                            const ch = anode.output ? anode.output.length : 0;
                            if (ch >= 2) {
                                this._audioCtx.connect(anode.output[0], this._gainNode.input[0]);
                                this._audioCtx.connect(anode.output[1], this._gainNode.input[1]);
                            } else if (ch === 1) {
                                this._audioCtx.connect(anode.output[0], this._gainNode.input[0]);
                                this._audioCtx.connect(anode.output[0], this._gainNode.input[1]);
                            }
                            this._sourceNode = anode;
                            this._hasAudio = ch > 0;
                        } catch (e) {
                            this._hasAudio = false;
                        }
                    }
                } else {
                    this._hasAudio = false;
                }

                this.emit("ready", this.getStats());
                this.overlay.requestPaint();

                if (this.autoplay) {
                    this.play();
                } else {
                    // Decode and show the first frame immediately even when paused
                    try { v.frameAt(0, true); } catch (e) {}
                }
            });

            v.addEventListener("play", () => {
                if (this._video !== v) return;
                this._playing = true;
                this.overlay.wake();
                this.emit("play", this.getStats());
            });

            v.addEventListener("pause", () => {
                if (this._video !== v) return;
                this._playing = false;
                this.overlay.wake();
                this.emit("pause", this.getStats());
            });

            v.addEventListener("stop", () => {
                if (this._video !== v) return;
                this._playing = false;
                this.overlay.wake();
                this.emit("stop", this.getStats());
            });

            v.addEventListener("seek", () => {
                if (this._video !== v) return;
                this._position = v.position || 0;
                this.overlay.requestPaint();
                this.emit("seek", { position: this._position });
            });

            v.addEventListener("frame", () => {
                if (this._video !== v) return;
                this._hasFrame = true;
                this._position = v.position || 0;
                if (v.decoder) this._decoder = v.decoder;

                this._fpsFrames++;
                const now = Date.now();
                const dt = now - this._fpsTime;
                if (dt >= 500) {
                    this._fps = +(this._fpsFrames * 1000 / dt).toFixed(1);
                    this._fpsFrames = 0;
                    this._fpsTime = now;
                    this.emit("stats", this.getStats());
                }

                if (this._shaderActive()) {
                    if (this._ensureGL()) {
                        this.glCanvas.display = true;
                        this._renderGL();
                    }
                }

                if (now - this._lastUIUpdate >= 80) {
                    this._lastUIUpdate = now;
                    this.overlay.requestPaint();
                    this.emit("timeupdate", { position: this._position, duration: this._duration });
                }
                this.emit("frame", { position: this._position });
            });

            v.addEventListener("end", () => {
                if (this._video !== v) return;
                this._playing = false;
                this._position = this._duration;
                this.overlay.wake();
                this.emit("end", this.getStats());
                if (this.loop) {
                    v.position = 0;
                    v.play();
                }
            });

            v.addEventListener("error", (ev) => {
                if (this._video !== v) return;
                this._loading = false;
                this._playing = false;
                this._error = (ev && (ev.error || ev.message)) || "Unable to open media";
                this.overlay.requestPaint();
                this.emit("error", { error: this._error, code: ev && ev.errorCode });
            });

            try {
                v.open(this._src);
            } catch (e) {
                this._loading = false;
                this._error = e && e.message ? e.message : String(e);
                this.overlay.requestPaint();
                this.emit("error", { error: this._error });
            }
        }

        play() {
            if (!this._video || !this._ready) return;
            if (this._duration > 0 && this._position >= this._duration - 0.08) {
                this._video.position = 0;
            }
            this._video.play();
        }

        pause() {
            if (!this._video) return;
            this._video.pause();
        }

        toggle() {
            if (this._playing) this.pause();
            else this.play();
        }

        stop() {
            if (!this._video) return;
            this._video.stop();
            this._playing = false;
            this._position = 0;
            this.overlay.requestPaint();
        }

        seek(seconds) {
            if (!this._video || !this._ready) return;
            const t = clamp(Number(seconds) || 0, 0, Math.max(0, this._duration));
            this._position = t;
            this._video.position = t;
            this.overlay.requestPaint();
        }

        nextFrame() {
            if (!this._video || !this._ready) return;
            if (this._playing) this._video.pause();
            this._video.nextFrame();
        }

        prevFrame() {
            if (!this._video || !this._ready) return;
            if (this._playing) this._video.pause();
            this._video.prevFrame();
        }

        setVolume(v) {
            this._volume = clamp(Number(v), 0, 1);
            if (this._gainNode && !this._muted) {
                this._gainNode.set("gain", this._volume);
            }
            this.overlay.requestPaint();
        }

        setMuted(m) {
            this._muted = Boolean(m);
            if (this._gainNode) {
                this._gainNode.set("gain", this._muted ? 0 : this._volume);
            }
            this.overlay.requestPaint();
        }

        setShader(name) {
            this._shader = (name && name in SHADER_MODES) ? name : "none";
            this._syncGLVisibility();
        }

        setGrade(g) {
            if (!g) return;
            if (g.exposure !== undefined)   this._exposure   = clamp(Number(g.exposure), -1.5, 1.5);
            if (g.contrast !== undefined)   this._contrast   = clamp(Number(g.contrast), 0.4, 2.2);
            if (g.saturation !== undefined) this._saturation = clamp(Number(g.saturation), 0, 2.2);
            this._syncGLVisibility();
        }

        getStats() {
            const v = this._video;
            return {
                src: this._src || "",
                width: this._width,
                height: this._height,
                duration: this._duration,
                position: this._position,
                bitrate: this._bitrate,
                decoder: (v && v.decoder) || this._decoder,
                shownFrames: v ? (v.shownFrames || 0) : 0,
                droppedFrames: v ? (v.droppedFrames || 0) : 0,
                fps: this._fps,
                playing: this._playing,
                ready: this._ready,
                hasAudio: this._hasAudio,
                shader: this._shader,
                shaderActive: this._shaderActive(),
                metadata: v ? v.metadata : null
            };
        }

        close() {
            this._disconnectSource();
            if (this._video) {
                try { this._video.close(); } catch (e) {}
                this._video = null;
            }
            this._playing = false;
            this._ready = false;
            this._hasFrame = false;
        }

        removeFromParent() {
            this.close();
            return super.removeFromParent();
        }
    }

    UI.VideoPlayer = VideoPlayer;
    UI.define("video-player", VideoPlayer);
})();
