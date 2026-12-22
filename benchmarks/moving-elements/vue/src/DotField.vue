<script setup lang="ts">
import type { Dot } from "../../shared/scene.js";

defineProps<{ dots: readonly Dot[] }>();
</script>

<template>
    <div class="stage">
        <div
            v-for="dot in dots"
            :key="dot.id"
            :class="`dot c${dot.color}`"
            :style="{ left: `${dot.x}px`, top: `${dot.y}px` }"></div>
    </div>
</template>
