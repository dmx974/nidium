<script setup lang="ts">
import { computed } from "vue";

import { sliderLeft } from "../../../shared/console.js";

const props = defineProps<{ x: number; y: number; value: number; accent: string }>();
const left = computed(() => sliderLeft(props.value));
</script>

<template>
    <div class="groove" :style="{ left: `${x}px`, top: `${y}px` }">
        <div class="level" :style="{ width: `${left + 8}px`, backgroundColor: accent }"></div>
        <div class="puck" :style="{ left: `${left}px` }"></div>
    </div>
</template>
