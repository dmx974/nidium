/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
    The UI kit (<ui-*> components), see base.js. Each file defines its
    components with UI.define().

    A file is loaded the first time something it adds is read: a tag
    (Elements["ui-button"], what <ui-button> and UI.create() ask for) or a name
    of UI (UI.Button, UI.dialog()). Loading the 77 files at startup cost 40 ms.
    FILES is what each one adds, [names added to UI, names added to Elements,
    names added to UI.Overlays], and the "UI kit" test checks that the table is
    complete.
*/
load("embed://framework/ui/base.js");

(function() {
    const Elements = require("Elements");

    /*
        load() as nidium made it. The files are read long after the scripts of the
        application ran, and the global of that name can be theirs by then: in a
        classic script, a function declared in a block replaces it.
    */
    const loadScript = load;

    const FILES = {
    "button": [ "Button", "ui-button" ],
    "toggle": [ "Toggle", "ui-toggle" ],
    "toggle-group": [ "ToggleGroup", "ui-toggle-group" ],
    "input": [ "inputSizes prefixWidths nearestIndex TextField Input", "ui-input" ],
    "textarea": [ "Textarea", "ui-textarea" ],
    "checkbox": [ "Checkbox", "ui-checkbox" ],
    "radio-group": [ "Radio RadioGroup", "ui-radio ui-radio-group" ],
    "switch": [ "Switch", "ui-switch" ],
    "slider": [ "Slider", "ui-slider" ],
    "select": [ "normalizeOptions ListPopup Select", "ui-select" ],
    "combobox": [ "Combobox", "ui-combobox" ],
    "number-input": [ "NumberInput", "ui-number-input" ],
    "color-picker": [ "ColorPicker", "ui-color-picker" ],
    "date-picker": [ "DatePicker", "ui-date-picker" ],
    "form": [ "Field", "ui-field" ],
    "input-otp": [ "InputOtp", "ui-input-otp" ],
    "rating": [ "Rating", "ui-rating" ],
    "text": [ "Text", "ui-text" ],
    "badge": [ "Badge", "ui-badge" ],
    "avatar": [ "Avatar", "ui-avatar" ],
    "card": [ "Card CardHeader CardContent CardFooter", "ui-card ui-card-header ui-card-content ui-card-footer" ],
    "separator": [ "Separator", "ui-separator" ],
    "skeleton": [ "Skeleton", "ui-skeleton" ],
    "progress": [ "Progress", "ui-progress" ],
    "spinner": [ "Spinner", "ui-spinner" ],
    "kbd": [ "Kbd", "ui-kbd" ],
    "qrcode": [ "qrMatrix Qrcode", "ui-qrcode" ],
    "alert": [ "Alert", "ui-alert" ],
    "table": [ "Table", "ui-table" ],
    "stat": [ "Stat", "ui-stat" ],
    "empty": [ "Empty", "ui-empty" ],
    "icon": [ "Icon", "ui-icon" ],
    "data-table": [ "DataTable", "ui-data-table" ],
    "timeline": [ "TimelineItem Timeline", "ui-timeline-item ui-timeline" ],
    "tabs": [ "Tab TabPanel Tabs", "ui-tab ui-tab-panel ui-tabs" ],
    "breadcrumb": [ "Breadcrumb", "ui-breadcrumb" ],
    "pagination": [ "Pagination", "ui-pagination" ],
    "menubar": [ "MenubarPanel Menubar", "ui-menubar-panel ui-menubar" ],
    "sidebar": [ "SidebarItem SidebarGroup Sidebar", "ui-sidebar-item ui-sidebar-group ui-sidebar" ],
    "navigation": [ "Navbar", "ui-navbar" ],
    "stepper": [ "Stepper", "ui-stepper" ],
    "tooltip": [ "TooltipBubble tooltip Tooltip", "ui-tooltip-bubble ui-tooltip" ],
    "popover": [ "Overlays PopoverPanel popover Popover", "ui-popover-panel ui-popover" ],
    "dialog": [ "DialogSurface dialog Dialog", "ui-dialog-surface ui-dialog", "Surface actionsRow textBody backdrop" ],
    "sheet": [ "sheet Sheet", "ui-sheet" ],
    "dropdown-menu": [ "MenuPanel menu DropdownMenu", "ui-menu-panel ui-dropdown-menu" ],
    "context-menu": [ "contextMenu ContextMenu", "ui-context-menu" ],
    "toast": [ "ToastItem toast", "ui-toast-item" ],
    "command": [ "fuzzy CommandPanel command", "ui-command-panel" ],
    "hover-card": [ "hoverCard HoverCard", "ui-hover-card" ],
    "drawer": [ "DrawerPanel drawer Drawer", "ui-drawer-panel ui-drawer" ],
    "accordion": [ "Accordion AccordionItem", "ui-accordion ui-accordion-item" ],
    "collapsible": [ "Collapsible", "ui-collapsible" ],
    "scroll-area": [ "Scroller ScrollBar ScrollArea", "ui-scroll-bar ui-scroll-area" ],
    "carousel": [ "CarouselDots Carousel", "ui-carousel-dots ui-carousel" ],
    "resizable": [ "ResizableHandle Resizable", "ui-resizable-handle ui-resizable" ],
    "aspect-ratio": [ "AspectRatio", "ui-aspect-ratio" ],
    "stack": [ "Stack", "ui-stack" ],
    "grid": [ "Grid", "ui-grid" ],
    "list": [ "ListItem List", "ui-list-item ui-list" ],
    "virtual-list": [ "VirtualRow VirtualList", "ui-virtual-row ui-virtual-list" ],
    "sortable": [ "sortable _sortSpring Sortable", "ui-sortable" ],
    "kanban": [ "KanbanCard KanbanColumn Kanban", "ui-kanban-card ui-kanban-column ui-kanban" ],
    "tree": [ "Tree", "ui-tree" ],
    "gl3d": [ "GL3D GlOverlay Surface3D", "ui-gl-overlay" ],
    "chart3d": [ "Chart3d", "ui-chart3d" ],
    "globe": [ "Globe", "ui-globe" ],
    "chart": [ "Chart", "ui-chart" ],
    "calendar": [ "formatDate parseDate Calendar", "ui-calendar" ],
    "chat": [ "ChatDay ChatMessage Chat", "ui-chat-day ui-chat-message ui-chat" ],
    "video-player": [ "VideoPlayer", "ui-video-player" ],
    "code-block": [ "highlight CodeBlock", "ui-code-block" ],
    "code-editor": [ "CodeEditor", "ui-code-editor" ],
    "markdown": [ "MdBlock Markdown markdown", "ui-md-block ui-markdown" ],
    "node-editor": [ "NodeEditor", "ui-node-editor" ],
    "rich-text": [ "RichText", "ui-rich-text" ],
    };

    const loaded = new Set();

    function loadFile(file) {
        if (loaded.has(file)) return;
        loaded.add(file);

        try {
            loadScript(`embed://framework/ui/${file}.js`);
        } catch (e) {
            /* One component that fails does not take the others with it */
            console.error(`framework/ui/${file}.js : ${e}`);
        }

        /* What the other files add to UI.Overlays, which this one makes: a sheet uses the backdrop of the dialogs */
        if (file == "popover") {
            for (const other in FILES) {
                for (const name of (FILES[other][2] || "").split(" ")) if (name) lazy(UI.Overlays, name, other);
            }
        }
    }

    function lazy(target, name, file) {
        Object.defineProperty(target, name, {
            configurable: true,
            enumerable: true,
            get() {
                /* The file replaces this accessor by what it defines */
                loadFile(file);
                const d = Object.getOwnPropertyDescriptor(target, name);
                return d && "value" in d ? d.value : undefined;
            },
            set(value) {
                Object.defineProperty(target, name, {
                    configurable: true, enumerable: true, writable: true, value
                });
            }
        });
    }

    for (const file in FILES) {
        const [ui, el] = FILES[file];
        for (const name of ui.split(" ")) if (name) lazy(UI, name, file);
        for (const name of el.split(" ")) if (name) lazy(Elements, name, file);
    }

    /* Loads every file now (the tests, a tool that lists the kit) */
    UI.loadAll = function() {
        for (const file in FILES) loadFile(file);
    };
    UI.files = () => FILES;
})();
