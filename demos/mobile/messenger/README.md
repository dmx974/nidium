# Tern

A messenger for a phone that works: its application, and the small server it speaks to over WebSocket. Direct chats, groups and channels, pictures and voices, answers, reactions, edits, pins, search, and an outbox for what is written while the server is away. The name, the logo, the wallpapers and the sounds are its own.

The people you find in it are bots, and say so: they answer from a list of lines, paint postcards or hum. The history of 100 000 messages is generated.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

**Try it without a server** opens the demo mode: the server and its bots run inside the application, and nothing is kept.

To write to somebody, start the server in another terminal, from the same folder, and leave its address (`127.0.0.1:9311`) as it is on the first screen:

```text
nidium-server server.ts
```

Two windows on one machine are two persons when each has its profile:

```text
nidium index.nml --profile=ada --nick=Ada --server=127.0.0.1:9311
nidium index.nml --profile=ben --nick=Ben --server=127.0.0.1:9311
```

### Several devices: a phone, a Mac, a PC

One computer runs the server and keeps the chats. On the same network, start it with `--lan`:

```text
nidium-server server.ts --lan
```

1. On that computer, open `index.nml`, give a nickname and connect to `127.0.0.1:9311`.
2. In **Settings**, **Devices**, choose **Link a device**: a QR code, an address and a code appear. They are good once, for two minutes.
3. On an iPhone that has the application, point the camera at the QR code and follow the link. It opens Tern, which asks before it links.
4. On another computer, Windows, macOS or Linux, open `index.nml`, choose **Link to a device I already use**, and type the address and the code.

Every device then has the same chats, what is read on one is read on the others, and **Devices** lists them: **Remove** closes one at once, and its secret isn't good anymore. An account has 8 devices at most.

Windows and macOS may ask whether `nidium-server` can receive connections the first time: it has to, on a private network. An iPhone asks once whether the application can reach the devices of the local network.

### Options of the server

| Option | |
|---|---|
| `--port=9311` | The port it listens on |
| `--lan` | Listens on every network of this machine, for the other devices |
| `--host=127.0.0.1` | The interface. It's this machine only unless you say otherwise |
| `--data=<directory>` | Where the history and the files are (`data/`, ignored by git) |
| `--no-bots` | Nobody but the people who connect |
| `--quiet` | Says nothing |

Know what `--lan` opens: there is **no TLS**, so whoever is on that network can read what goes by, and **no real authentication**: a nickname belongs to the first client that took it, which keeps a secret for it, and anybody can take a free one. It's a demo for a network you trust, not a server for the Internet.

## Things to try

- Send something and look at the wallpaper: its four colors move on by a step.
- Draw a chat of the list to the left: pin, mute, archive. Draw a message to the left to answer it, a chat from the left edge to go back.
- Hold a message: reactions, answer, copy, edit, forward, pin, delete. Tap it twice for a heart.
- Hold the microphone to record. Slide up to let it go on alone, to the left to throw it away.
- Write to Iris for a postcard, then pinch it, move it, throw it down. Write to Pico for a tune.
- Throw **The long haul**, a hundred thousand messages, again and again, or drag the handle on its right side.
- Stop the server, go on writing, start it again.
- Make the window large, or turn the phone: the list and the chat are side by side.

## How it works

- `index.nml` lists the components, `src/main.ts` starts the application, `src/store.ts` is what the interface shows, `src/router.ts` its screens.
- `src/pages` and `src/components` are the interface, reactive. The buttons, the fields, the switches, the tabs and the drawer are the ones of the UI kit.
- `src/chat` is the list of messages. It never knows how long the whole is: it holds the thirty rows around what is seen, each with its place, and measures nothing else, so a jump to the middle costs what a step does. The rows are elements that are used again, each painted once and moved by one transformation.
- `src/net` is the client, which knows nothing of the interface. A message leaves with an id of its author, stays in the outbox until the server gave it a number, and is sent again after a reconnection: the id is how the server knows it already has it. What was missed is asked for by number, so there is no hole and nothing twice.
- `src/hub` is the server without its sockets: it checks everything it's told, limits the sizes and the pace, and writes each change on a line of a log before it answers. `server.ts` gives it the sockets and the disk; `src/net/local.ts` runs the same one inside the application for the demo mode.
- `src/net/linking.ts` is the link of the QR code (`nidium://tern/link?s=<addresses>&c=<code>`) and what a device does with it: it gives the code, and gets a secret of its own. The code is in `src/hub/links.ts`: eight letters, one use, two minutes, and a pace no one can guess at.
- `src/protocol` is what both speak: JSON for the messages, binary frames of 64 kB or less for the files.
- `src/audio` records and plays. The microphone is opened by the press of its button and closed when it ends, never otherwise. A voice is a WAV file at 16 kHz in 4 bits per sample, 8 kB a second.
- `src/design/wallpaper-gl.ts` is the wallpaper, a small WebGL canvas that is only drawn while its colors move.

## Tests

```text
sh tests/run.sh
nidium index.nml --selftest
```

The first starts a server of its own on port 9411, connects three clients, kills the server with `SIGKILL` in the middle and starts it again, and checks that every client has every message once, in the same order. One of them links a second device, and loses it. Then it sends it what a hostile client would. It needs a POSIX shell. The second drives the application with fingers and keys, with a virtual microphone, and ends by `SELFTEST PASS`.

## On a phone

The bars follow the safe area, the composer stays over the keyboard, and the theme is the one of the system unless the settings say otherwise. An application on a phone can't reach a server on `127.0.0.1` of your computer: use the demo mode, or `--lan` above. At rest nothing is drawn.

Not there: notifications when the application is closed, calls, end-to-end encryption, a server for the Internet.
