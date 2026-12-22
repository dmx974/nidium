# Meridian

The latest news and videos, one per screen, live from YouTube, Bluesky, news sites, NASA, ESA and Wikimedia Commons, and from X with a token of yours. A phone app: swipe up for the next one.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required. The app needs the network the first time; then it opens on what it kept.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

`nidium index.nml --offline` never asks the network, `--reset` forgets everything first, `--selftest` drives the app with a server of its own, prints `ok` and `FAIL` lines and quits.

## Things to try

- Swipe up and down, slowly then fast, or change your mind halfway. Swipe sideways for **Video**, **News** and **Social**.
- Tap twice for a like. Tap a video to stop it, drag its line to go elsewhere in it, and touch **Muted** for the sound (nothing is heard before).
- Tap the text to read all of it, and **Why** to see how the item got its place. **Less like this** is there too.
- Pull the first page down to ask the sources again. Tap the headline of the ticker to read it.
- **Search** the items on the device, without the network. **Sources** says how each one is, turns it off, and adds a YouTube channel (its id), a Bluesky handle or the https address of a feed.
- On a computer: the mouse drags, the wheel and the arrow keys turn the pages, the space bar stops a video.

## Where the news comes from

| Source | How | What it gives |
|---|---|---|
| YouTube | The public Atom feed of each channel | Title, picture, views. The video is watched on YouTube: a button opens its page, the streams are never touched |
| Bluesky | Its public API, without a key | Posts, pictures and videos (HLS) of news accounts |
| News sites | RSS, RDF and Atom | Title, summary, picture |
| Wikimedia Commons | Its API | Videos of NASA, with their author and license |
| ESA/Webb, ESA/Hubble | Their video feeds | Videos, CC BY 4.0 |
| X | "Search recent posts" of its API v2 | Posts, once you give a token |

X only answers applications that have a token: until you paste one in **Sources**, the source says so and shows nothing. It's kept in the private storage of the app on this device, sent in a header to `api.x.com` and nowhere else, never in an address nor a log. **This source was never run against the real service**: what it reads and how it takes a refused token (401) or too many questions (429) were tested with a server that answers as the documentation says, in `tests/`.

A source is asked every 5 minutes (Bluesky) to 6 hours (ESA) at most, with what it said last, so that "nothing new" costs a few bytes; later and later when it fails, and never before its server allows it. What the network gives is untrusted: it's read by a tokenizer with limits, shown as text only, and only http(s) addresses of public hosts are kept. A page opens in the browser after a tap, never by itself.

## How it works

`index.nml` names the components and `src/main.ts` starts the app. Each directory has one role:

- `src/store.ts`: what the interface shows (`defineStore`). The components read it, and nothing is written there at each frame.
- `src/components/`: the interface, one `.nts` file per part. The controls are the ones of the UI kit (`<ui-switch>`, `<ui-input>`, `<ui-scroll-area>`, `UI.drawer()`); only the line of the video is drawn here.
- `src/sources/`: a reader per kind of source, from text to items. Each is a generator that stops every few elements, so that an answer is read between two frames. `desk.ts` decides who is asked and when.
- `src/feed/`: `pager.ts` has three pages that take turns, whatever the number of items; `gestures.ts` makes swipes and taps of a finger; `rank.ts` makes the order of **For you**; `library.ts` is what is kept; `screen.ts` moves all of it in one loop, which stops when nothing moves.
- `src/gpu/`: one WebGL 2 canvas behind the text. A shader melts each picture in a blurred copy of itself and moves its near and far parts apart; an item without a picture gets a globe. The hearts are one instanced draw.
- `src/net/`: HTTP with limits, and `relay.ts`: the video player reads `http://` only, so a server on the loopback address of this machine, with an address nobody can guess, gives it what it gets over TLS, piece by piece.

**For you** is made on the device: an item is worth half after some hours (6 for a post, 9 for an article, 5 days for a video of Commons), more when you liked or saved its source or its topics, less once it was seen, and the same source doesn't come twice in a row if it can. Nothing of it leaves the device.

## On a phone

`<application safearea="manual">` lets the pictures go under the status bar, and the store keeps what the system covers. A phone held sideways has its bar on the left and its sheets on the right. The GPU draws smaller pictures when frames come late (**Adaptive**, in **Sources**).

A second window of the app works, but keeps nothing: the first one has the database.

## Tests

`tests/selftest.ts` is what `--selftest` runs: `readers.ts` checks the readers and the order on texts, hostile ones included, then the app is driven with fingers against `fixtures.ts`, a server on this machine. `tests/files/clip.mp4` is a generated gradient. The likes and the cache of the test are in a database of their own.
