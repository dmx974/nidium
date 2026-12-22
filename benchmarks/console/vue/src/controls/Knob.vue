<script setup lang="ts">
import { computed } from "vue";

import { dimplePlace, litLeds } from "../../../shared/console.js";
import Leds from "./Leds.vue";

const props = defineProps<{ x: number; y: number; value: number; accent: string }>();
const dimple = computed(() => dimplePlace(props.value));
</script>

<template>
    <div class="knob" :style="{ left: `${x}px`, top: `${y}px` }">
        <Leds :lit="litLeds(value)" :accent="accent"/>
        <div class="skirt"></div>
        <div class="body"><div class="dimple" :style="{ left: `${dimple.x}px`, top: `${dimple.y}px` }"></div></div>
    </div>
</template>
