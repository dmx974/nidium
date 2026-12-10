<component name="x-summary">
    <template>
        <section class="bar">
            <span class="text">{{ cart.count }} item(s), ${{ cart.total.toFixed(2) }}</span>
            <ui-button size="sm" variant="outline" :disabled="!cart.count" @press="cart.clear()">Clear</ui-button>
        </section>
    </template>

    <script setup>
        import { useCart } from "../cart.js";

        defineProps([]);
        const cart = useCart();

        /* What the devtools would show: each change of the store, with what changed */
        cart.$subscribe((mutation) => {
            console.log(`[cart] ${mutation.type}${mutation.action ? " (" + mutation.action + ")" : ""}: ` +
                        mutation.changes.map((c) => c.key).join(", "));
        });
    </script>

    <nss>
        bar: { flexDirection: "row", alignItems: "center", width: 440, height: 44, paddingLeft: 14, paddingRight: 8, borderRadius: 8, backgroundColor: "#334155" },
        text: { flexGrow: 1, height: 20, lineHeight: 20, fontSize: 15, color: "#f8fafc" }
    </nss>
</component>
