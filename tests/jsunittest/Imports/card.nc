<component name="x-imp-card">
    <template>
        <section class="frame"><span>{{ title }}</span></section>
    </template>
    <script setup>
        /* Relative to this file; the styles apply to the template of the component */
        import local from "./card.nss";
        const props = defineProps({ title: { type: String, default: "untitled" } });
        const frameHeight = local.frame.height;
    </script>
</component>
