<!-- Change the text, the colors or the code: the card is swapped, its count stays -->
<component name="x-greeting">
    <nss>
        ":host": { flexDirection: "row", alignItems: "center", justifyContent: "space-between", width: 400, height: 64, paddingLeft: 18, paddingRight: 12, backgroundColor: "#1e293b", radius: 12 },
        text: { width: 240, height: 64, lineHeight: 64, fontSize: 17, color: "#e2e8f0" }
    </nss>

    <template>
        <span class="text">Hello {{ name }} ({{ count }})</span>
        <ui-button @press="hello()">Say hello</ui-button>
    </template>

    <script setup>
        defineProps({ name: String });
        const emit = defineEmits(["hello"]);
        const count = ref(0);

        function hello() {
            count.value++;
            emit("hello", count.value);
        }
    </script>
</component>
