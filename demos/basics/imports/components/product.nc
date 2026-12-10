<component name="x-product">
    <template>
        <section class="row">
            <span class="name">{{ name }}</span>
            <span class="price">{{ formatPrice(price) }}</span>
            <ui-button size="sm" @press="emit('add', price)">Add</ui-button>
        </section>
    </template>

    <script setup>
        /* Relative to this file: the styles apply to the template of this component */
        import "./product.nss";
        import { formatPrice } from "../format.js";

        defineProps({ name: String, price: { type: Number, default: 0 } });
        defineEmits(["add"]);
    </script>
</component>
