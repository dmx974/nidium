<!-- A counter: its own state (value), props (label, step, start) and an "update" event with the
     step as payload (@update="total += $event" in the parent). reset() is exposed on the element. -->
<component name="x-counter">
    <nss>
        ":host": { flexDirection: "row", alignItems: "center", height: 40, gap: 8, paddingLeft: 12, paddingRight: 8, backgroundColor: "#0f172a", radius: 8 },
        label: { flexGrow: 1, height: 40, lineHeight: 40, fontSize: 14, color: "#cbd5e1" },
        value: { width: 70, height: 40, lineHeight: 40, fontSize: 18, color: "#f8fafc", textAlign: "center" }
    </nss>

    <template>
        <span class="label">{{ label }}</span>
        <ui-button size="sm" variant="outline" @press="add(-step)">-{{ step }}</ui-button>
        <span class="value">{{ value }}</span>
        <ui-button size="sm" @press="add(step)">+{{ step }}</ui-button>
    </template>

    <script setup>
        const props = defineProps({
            label: { type: String, required: true },
            step: { type: Number, default: 1 },
            start: { type: Number, default: 0 }
        });
        const emit = defineEmits(["update"]);

        /* The bound props are known when the setup runs */
        const value = ref(props.start);

        function add(delta) {
            value.value += delta;
            emit("update", delta);
        }

        function reset() {
            value.value = props.start;
        }

        defineExpose({ reset });
    </script>
</component>
