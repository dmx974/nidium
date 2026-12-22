<script setup lang="ts">
/* The lights around a knob: only drawn again when their number changes */
import { LED_OFF, LED_PLACES } from "../../../shared/console.js";

defineProps<{ lit: number; accent: string }>();
</script>

<template>
    <div
        v-for="(led, i) in LED_PLACES"
        :key="i"
        class="led"
        :style="{ left: `${led.x}px`, top: `${led.y}px`, backgroundColor: i < lit ? accent : LED_OFF }"></div>
</template>
