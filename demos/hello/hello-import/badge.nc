<!-- A component imported by hello-import.nml: its props come from the parent. -->
<component name="hello-badge">
    <nss>
        ":host": { width: 300, height: 30, flexDirection: "row", alignItems: "center", paddingLeft: 10, backgroundColor: "#ede9fe", radius: 8 },
        text: { width: 280, height: 20, lineHeight: 20, fontSize: 14, color: "#4c1d95" }
    </nss>
    <template>
        <section class="row"><span class="text">{{ label }} (of {{ value }})</span></section>
    </template>
    <script setup>
        defineProps({ label: String, value: { type: Number, default: 0 } });
    </script>
</component>
