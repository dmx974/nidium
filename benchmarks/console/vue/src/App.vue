<script setup lang="ts">
import { nextTick, onMounted, shallowRef } from "vue";

import { run, type Stats } from "../../../shared/meter.js";
import { STRIPS } from "../../shared/console.js";
import Console from "./Console.vue";
import StatusBar from "./StatusBar.vue";

const frame = shallowRef(0);
const stats = shallowRef<Stats>({ fps: 0, ms: "0.0" });

onMounted(() => {
    run((next) => { frame.value = next; return nextTick(); }, (next) => { stats.value = next; }, { count: STRIPS });
});
</script>

<template>
    <StatusBar :stats="stats"/>
    <Console :frame="frame"/>
</template>
