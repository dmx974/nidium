<!-- hello-card.nc: a single-file component with one prop (title) and a default slot (the body). -->
<component name="hello-card">
    <nss>
        ":host": { flexDirection: "column", width: 260, height: 90, paddingLeft: 12, paddingTop: 10, gap: 8, radius: 10, backgroundColor: "#1e293b" },
        title: { width: 236, height: 20, lineHeight: 20, fontSize: 15, color: "#f8fafc" }
    </nss>

    <template>
        <span class="title">{{ title }}</span>
        <!-- The default slot: whatever the parent puts between the tags -->
        <slot></slot>
    </template>

    <script setup>
        // One prop, a string. It is set by the attribute title="..." of the parent
        defineProps({ title: { type: String, default: "Untitled" } });
    </script>
</component>
