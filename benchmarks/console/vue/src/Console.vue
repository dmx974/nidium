<script setup lang="ts">
import { computed } from "vue";

import { LIGHT, PANELS, STRIPS, lampAt, panelAt, stripAt } from "../../shared/console.js";
import Panel from "./Panel.vue";
import Strip from "./Strip.vue";

const props = defineProps<{ frame: number }>();
const lamp = computed(() => lampAt(props.frame));
</script>

<template>
    <div class="stage">
        <Strip v-for="id in STRIPS" :key="id" :state="stripAt(id - 1, frame)" :lamp="lamp"/>
        <div class="grain"></div>
        <Panel v-for="id in PANELS" :key="id" :state="panelAt(id - 1, frame)" :lamp="lamp"/>
        <div class="light" :style="{ left: `${lamp.x - LIGHT / 2}px`, top: `${lamp.y - LIGHT / 2}px` }"></div>
    </div>
</template>
