<script setup lang="ts">
import type { Stats } from "../../../shared/meter.js";
import { COUNT } from "../../shared/scene.js";

defineProps<{ stats: Stats }>();
</script>

<template>
    <div class="header">
        <div class="title">{{ COUNT }} moving elements</div>
        <div class="version">Vue, DOM + CSS</div>
        <div class="stats">{{ stats.fps }} fps, {{ stats.ms }} ms</div>
    </div>
</template>
