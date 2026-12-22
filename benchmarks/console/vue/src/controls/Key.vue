<script setup lang="ts">
import { BUTTON_OFF } from "../../../shared/console.js";

defineProps<{ x: number; y: number; label: string; on: boolean; accent: string }>();
</script>

<template>
    <div class="key" :style="{ left: `${x}px`, top: `${y}px`, backgroundColor: on ? accent : BUTTON_OFF }">{{ label }}</div>
</template>
