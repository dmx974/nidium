import { defineConfig } from "vite";
import nidium from "vite-plugin-nidium";

/* index.html is kept: the same build runs in Chrome (run.js) */
export default defineConfig({
    plugins: [nidium({ width: 1280, height: 836, identifier: "com.nidium.benchmarks.moving.react", keepHtml: true })]
});
