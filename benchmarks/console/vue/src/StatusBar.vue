<script setup lang="ts">
import type { Stats } from "../../../shared/meter.js";
import { PANELS, STRIPS } from "../../shared/console.js";

defineProps<{ stats: Stats }>();

const title = PANELS ? `${PANELS} panels sliding over ${STRIPS} strips` : `${STRIPS} channel strips`;
</script>

<template>
    <div class="header">
        <div class="title">{{ title }}</div>
        <div class="version">Vue, DOM + CSS</div>
        <div class="stats">{{ stats.fps }} fps, {{ stats.ms }} ms</div>
    </div>
</template>
