<script setup lang="ts">
import { nextTick, onMounted, shallowRef } from "vue";

import { run, type Stats } from "../../../shared/meter.js";
import { COUNT, createDots, moveDots, type Dot } from "../../shared/scene.js";
import DotField from "./DotField.vue";
import StatusBar from "./StatusBar.vue";

const dots = shallowRef<Dot[]>(createDots());
const stats = shallowRef<Stats>({ fps: 0, ms: "0.0" });

onMounted(() => {
    run(
        (frame) => { dots.value = moveDots(dots.value, frame); return nextTick(); },
        (next) => { stats.value = next; },
        { count: COUNT }
    );
});
</script>

<template>
    <StatusBar :stats="stats"/>
    <DotField :dots="dots"/>
</template>
