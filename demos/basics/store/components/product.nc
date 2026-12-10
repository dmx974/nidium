<component name="x-product">
    <template>
        <section class="row">
            <span class="name">{{ name }}</span>
            <span class="price">${{ price.toFixed(2) }}</span>
            <ui-badge n-if="inCart" variant="secondary">{{ inCart }} in cart</ui-badge>
            <ui-button size="sm" @press="cart.add({ name, price })">Add</ui-button>
        </section>
    </template>

    <script setup>
        import { useCart } from "../cart.js";

        const props = defineProps({ name: String, price: { type: Number, default: 0 } });
        const cart = useCart();
        const inCart = computed(() => {
            const item = cart.items.find((i) => i.name == props.name);
            return item ? item.qty : 0;
        });
    </script>

    <nss>
        row: { flexDirection: "row", alignItems: "center", gap: 10, width: 440, height: 44, paddingLeft: 14, paddingRight: 8, backgroundColor: "#1e293b", borderRadius: 8 },
        name: { flexGrow: 1, height: 20, lineHeight: 20, fontSize: 15, color: "#f8fafc" },
        price: { width: 60, height: 20, lineHeight: 20, fontSize: 15, color: "#38bdf8" }
    </nss>
</component>
