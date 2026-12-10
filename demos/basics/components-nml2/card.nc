<!-- A card with three slots: "header" (its fallback is the title prop), the default one (the
     body) and "footer" (shown only when the parent gives one: $slots.footer). -->
<component name="x-card">
    <nss>
        ":host": { flexDirection: "column", width: 460, padding: 14, gap: 10, backgroundColor: "#1e293b", radius: 12, borderColor: "#334155", borderWidth: 1 },
        head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 28 },
        title: { width: 300, height: 28, lineHeight: 28, fontSize: 16, color: "#f8fafc" },
        body: { flexDirection: "column", gap: 8 },
        foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 32 }
    </nss>

    <template>
        <section class="head">
            <slot name="header"><span class="title">{{ title }}</span></slot>
        </section>
        <section class="body">
            <slot></slot>
        </section>
        <section class="foot" n-if="$slots.footer">
            <slot name="footer"></slot>
        </section>
    </template>

    <script setup>
        defineProps({ title: { type: String, default: "Untitled" } });
    </script>
</component>
