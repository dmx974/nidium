<!-- A component in its own file, for tests/jsunittest/Template.js -->
<component name="x-t-item">
    <template>
        <span>{{ done ? "[x]" : "[ ]" }} {{ label }}</span>
    </template>
    <script setup>
        const props = defineProps({ label: String, done: Boolean });
    </script>
</component>
