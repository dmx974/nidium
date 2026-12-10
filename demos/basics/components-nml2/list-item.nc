<!-- A row of a list: everything comes from props (label, qty, done), what the user does goes
     back to the parent as events (toggle with the new state, remove). -->
<component name="x-list-item">
    <nss>
        ":host": { flexDirection: "row", alignItems: "center", height: 38, gap: 8, paddingLeft: 10, paddingRight: 6, backgroundColor: "#0f172a", radius: 8 },
        check: { flexGrow: 1 },
        qty: { width: 50, height: 38, lineHeight: 38, fontSize: 13, color: "#94a3b8", textAlign: "right" }
    </nss>

    <template>
        <ui-checkbox class="check" :label="label" :checked="done" @input="emit('toggle', $event.checked)"></ui-checkbox>
        <span class="qty">x{{ qty }}</span>
        <ui-button size="sm" variant="ghost" @press="emit('remove')">Remove</ui-button>
    </template>

    <script setup>
        defineProps({ label: String, qty: { type: Number, default: 1 }, done: Boolean });
        defineEmits(["toggle", "remove"]);
    </script>
</component>
