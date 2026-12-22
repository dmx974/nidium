import { defineConfig } from "vite";
import nidium from "vite-plugin-nidium";

/* index.html is kept: the same build runs in Chrome (run.js) */
export default defineConfig({
    plugins: [nidium({ width: 1920, height: 1080, identifier: "com.nidium.benchmarks.console.react", keepHtml: true })]
});
