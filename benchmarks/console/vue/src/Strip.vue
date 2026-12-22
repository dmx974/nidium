<script setup lang="ts">
import {
    PITCH, ROW, accentOf, buttonPlace, decibels, knobPlace, stripPlace, type Lamp, type StripState
} from "../../shared/console.js";
import Fader from "./controls/Fader.vue";
import Key from "./controls/Key.vue";
import Knob from "./controls/Knob.vue";
import Meter from "./controls/Meter.vue";
import { lightVariables } from "./light.ts";

const props = defineProps<{ state: StripState; lamp: Lamp }>();
const { x, y } = stripPlace(props.state.id), accent = accentOf(props.state.id);
</script>

<template>
    <div class="strip" :style="{ left: `${x}px`, top: `${y}px`, ...lightVariables(x + PITCH / 2, y + ROW / 2, lamp) }">
        <div class="name">CH {{ state.id + 1 }}</div>
        <Knob v-for="(value, i) in state.knobs" :key="i" v-bind="knobPlace(i)" :value="value" :accent="accent"/>
        <Key v-for="(on, i) in state.buttons" :key="i" v-bind="buttonPlace(i)" :on="on" :accent="accent"/>
        <Fader :value="state.fader" :accent="accent"/>
        <div class="glass">
            <Meter :x="1.5" :lit="state.left"/>
            <Meter :x="6.5" :lit="state.right"/>
        </div>
        <div class="readout">{{ decibels(state.fader) }}</div>
    </div>
</template>
