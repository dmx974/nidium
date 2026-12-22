/*
    For the type checkers that don't read .vue files (the pre-commit hook
    runs tsgo): vue-tsc reads the components themselves.
*/
declare module "*.vue" {
    import type { DefineComponent } from "vue";

    const component: DefineComponent<object, object, unknown>;
    export default component;
}
