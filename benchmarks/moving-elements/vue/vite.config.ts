import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import nidium from "vite-plugin-nidium";

/* index.html is kept: the same build runs in Chrome (run.js) */
export default defineConfig({
    plugins: [vue(), nidium({ width: 1280, height: 836, identifier: "com.nidium.benchmarks.moving.vue", keepHtml: true })]
});
