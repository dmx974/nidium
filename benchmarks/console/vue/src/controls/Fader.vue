<script setup lang="ts">
import { computed } from "vue";

import { capTop } from "../../../shared/console.js";

const props = defineProps<{ value: number; accent: string }>();
const top = computed(() => capTop(props.value));
</script>

<template>
    <div class="slot"></div>
    <div class="fill" :style="{ top: `${293 + top}px`, height: `${182 - top}px`, backgroundColor: accent }"></div>
    <div class="cap" :style="{ top: `${281 + top}px` }"><div class="mark"></div></div>
</template>
