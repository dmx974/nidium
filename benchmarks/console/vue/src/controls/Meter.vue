<script setup lang="ts">
import { SEGMENTS, SEGMENT_OFF, segmentColor, segmentPlace } from "../../../shared/console.js";

defineProps<{ x: number; lit: number }>();
</script>

<template>
    <div
        v-for="i in SEGMENTS"
        :key="i"
        class="segment"
        :style="{ left: `${x}px`, top: `${segmentPlace(i - 1).y - 3}px`, backgroundColor: i <= lit ? segmentColor(i - 1) : SEGMENT_OFF }"></div>
</template>
