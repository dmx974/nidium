# Beam, a live-streaming starter

A Twitch-like app with no real video: the "live video" is a canvas that draws an animated procedural scene, and the chat is generated at 20 messages a second.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

## What it shows

- The stream (`ui-beam-video`): a game-like runner scene drawn each frame by one function, `scene(ctx, w, h, t, theme)`: sky gradient, stars at night, a glowing sun or moon, clouds, three layers of mountains scrolling at different speeds (parallax), a ground with moving tiles, a runner that jumps over crates and spikes (a jump is a function of the distance to the next obstacle) and collects coins. Each channel has its own palette. The scene is a pure function of time, which the clips use.
- Channels (`ui-beam-channels`): 8 channels with a LIVE dot and a viewer count that moves every second; a click switches the scene, title and chat.
- Chat (`ui-beam-chat`): ONE canvas that paints the last messages of a ring of 260 (words wrapped when the message is added or the width changes). Badges (mod, sub, vip) and emotes (smile, kek, pog, heart, fire) are drawn with paths, inline with the text. Messages slide up as they arrive. It auto-scrolls; scroll the wheel up and it pauses (new messages keep the view still) and a pill shows "N new messages", a click on it jumps back to the bottom. A text field sends your own messages (`:heart:` and the other emote names work).
- Theater mode: the Theater button animates native transforms only (no layout): the sidebar slides out with `translateX` and fades, the video grows with `scale` and `translateX/translateY` to cover its place, and the info and clips fade away.
- Clips: the Clip button flashes the stream and keeps the last 6 seconds as six frames in a filmstrip. The frames are not copies of pixels: the strip calls the scene function again at the six times, scaled down. The strip keeps the last 2 clips, and, being static, the window caches it.
- Raid: the Raid button plays an animation over the stream (70 raiders flying across on arcs with trails, shock rings, a title that pops), then adds the raiders to the viewer count and floods the chat.

## Notes

- Frame time with the chat at 20 messages a second (`NIDIUM_FRAME_TIMING=1`): about 1.1 ms in all (layerize 0.2, draw 0.35, flush 0.3 to 0.5), about 1.9 ms during the raid, a budget of 16.7 ms at 60 Hz. `window.chatRate` changes the rate.
- The video asks for the next frame in `paint()`, so the app animates all the time, as a stream should.
