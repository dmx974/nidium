---
description: nidium Hello World
---

# Hello World

A nidium frontend application is a single `.nml` file combining metadata, styles, layout markup, and JavaScript. No build step or bundler is required.

## Minimal NML application

Save this as `hello.nml`:

```xml
<application>
    <meta>
        <title>Hello nidium</title>
        <viewport>640x400</viewport>
        <resizable>true</resizable>
    </meta>
    <nss>
        {
            page: {
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                backgroundColor: "#0f172a",
                color: "#f8fafc",
                fontSize: 28
            }
        }
    </nss>
    <layout>
        <section class="page">
            <span>Hello, nidium!</span>
        </section>
    </layout>
</application>
```

[Set up Nidium](installing.md) once. Double-click `hello.nml` or run this command in its folder on Windows, macOS or Linux.

```sh
nidium hello.nml
```

## Reactive counter with NML 2 and the UI kit

NML 2 adds reactive bindings (`{{ }}`, `:prop`, `@event`, `n-if`, `n-for`, `n-model`) and `<script setup>` with `ref()` and `computed()` (see [NML 2](../ui/nml2.md) and [The UI kit](../ui/ui-kit.md)):

```xml
<application>
    <meta>
        <title>Counter</title>
        <viewport>480x320</viewport>
        <titlebar>nidium</titlebar>
    </meta>
    <nss>
        {
            page: {
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                gap: 16
            }
        }
    </nss>
    <layout>
        <section class="page">
            <ui-text size="xl">Count: {{ count }}</ui-text>
            <ui-button variant="primary" @press="count++">Increment</ui-button>
        </section>
        <script setup>
            const count = ref(0);
        </script>
    </layout>
</application>
```

Pass `--dev` to edit the file while the application is running and reload changes live (see [The dev mode](../ui/dev-mode.md)):

```sh
nidium counter.nml --dev
```

## Headless server script

`nidium-server` runs plain `.js` or `.mjs` scripts without opening a window:

```javascript
const HTTPServer = require("HTTPServer");

const server = new HTTPServer(8080);
server.on("request", (req, res) => {
    res.send("Hello from nidium-server!\n");
});
console.log("Listening on http://127.0.0.1:8080");
```

Run it with `nidium-server server.js` (or start an interactive REPL with `nidium-server -i`).

## More examples

Open the [demo folder](../../../../demos/). Double-click `index.nml` or run the following command.

```sh
nidium index.nml
```
