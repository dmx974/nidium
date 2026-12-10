/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The UI kit (<ui-*> components), see base.js. Each file defines its
    components with UI.define(). A file listed here that doesn't exist yet is
    skipped : the kit is written by several people at once.
*/
load("embed://framework/ui/base.js");

for (const file of [
    /* Actions */
    "button", "toggle", "toggle-group",
    /* Forms */
    "input", "textarea", "checkbox", "radio-group", "switch", "slider", "select", "combobox",
    "number-input", "color-picker", "date-picker", "form",
    "input-otp", "rating",
    /* Display */
    "text", "badge", "avatar", "card", "separator", "skeleton", "progress", "spinner", "kbd", "alert",
    "table", "stat", "empty", "icon",
    "data-table",
    "timeline",
    /* Navigation */
    "tabs", "breadcrumb", "pagination", "menubar", "sidebar", "navigation",
    "stepper",
    /* Overlays */
    "tooltip", "popover", "dialog", "sheet", "dropdown-menu", "context-menu", "toast", "command",
    "hover-card",
    "drawer",
    /* Containers */
    "accordion", "collapsible", "scroll-area", "carousel", "resizable", "aspect-ratio", "stack",
    "grid", "list", "virtual-list", "sortable", "kanban",
    "tree",
    /* Rich */
    "gl3d", "chart3d", "globe", "chart", "calendar", "chat", "video-player", "code-block", "code-editor", "markdown", "node-editor",
    "rich-text"
]) {
    try {
        load(`embed://framework/ui/${file}.js`);
    } catch (e) {
        /* One component that fails doesn't take the others with it */
        console.error(`framework/ui/${file}.js : ${e}`);
    }
}
