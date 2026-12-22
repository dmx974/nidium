/*
 * Copyright 2026 Nidium Inc. All rights reserved.
 * Use of this source code is governed by a MIT license
 * that can be found in the LICENSE file.
 */

/*
 * What plugin-ui.js adds to the global object. An application that calls it says so in a .d.ts of its own:
 *     /// <reference path="../../../audio/lib/plugin-ui.d.ts" />
 */
declare const PluginUI: {
    /** The theme of the controls that have none and are in no <pk-panel>. */
    theme: "cream" | "black" | "studio" | "glass" | "daw" | (string & {});
    readonly themes: Record<string, Record<string, any>>;
    /** A theme of your own, made from another one. */
    defineTheme(name: string, base: string, overrides: Record<string, any>): Record<string, any>;
    getTheme(theme: string | Record<string, any>): Record<string, any>;
    themeOf(element: NidiumElement): Record<string, any>;
    /** The drawing functions of the controls, for a canvas of your own. */
    readonly draw: Record<string, (...args: any[]) => any>;
};
