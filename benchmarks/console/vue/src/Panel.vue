<script setup lang="ts">
import {
    PANEL_HEIGHT, PANEL_WIDTH, panelAccentOf, panelKnobPlace, panelSliderPlace, type Lamp, type PanelState
} from "../../shared/console.js";
import Knob from "./controls/Knob.vue";
import Slider from "./controls/Slider.vue";
import { lightVariables } from "./light.ts";

const props = defineProps<{ state: PanelState; lamp: Lamp }>();
const accent = panelAccentOf(props.state.id);
</script>

<template>
    <div
        class="panel"
        :style="{
            left: `${state.x}px`, top: `${state.y}px`,
            ...lightVariables(state.x + PANEL_WIDTH / 2, state.y + PANEL_HEIGHT / 2, lamp)
        }">
        <div class="panel-title">Channel processor {{ state.id + 1 }}</div>
        <Knob v-for="(value, i) in state.knobs" :key="i" v-bind="panelKnobPlace(i)" :value="value" :accent="accent"/>
        <Slider v-for="(value, i) in state.sliders" :key="i" v-bind="panelSliderPlace(i)" :value="value" :accent="accent"/>
    </div>
</template>
