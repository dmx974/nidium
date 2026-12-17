<component name="x-hot-a">
    <nss>tag: { height: 40 }</nss>
    <template><span class="tag">v4 {{ count }}</span><slot></slot></template>
    <script setup>
        defineProps({ label: String });
        const count = ref(0);
        const store = reactive({ n: 1 });
        const broken = (1 + ;
        defineExpose({ bump() { count.value++; store.n++; } });
    </script>
</component>
