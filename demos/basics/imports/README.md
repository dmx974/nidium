# Imports (files as values)

A `<script setup>` imports the files of the application as values, as Vite does on the web: a component, styles, JSON and CommonJS files. The code is `src/Embed/lib/Imports.js`, the guide is `docs/en/guide/ui/nml2.md` (Importing files).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

- `index.nml` imports `components/product.nc` (the `<x-product>` component, registered by the import), `theme.nss` (the styles of the page), `catalog.json` (the products, listed with `n-for`) and `format.js` (a CommonJS file).
- `components/product.nc` imports `./product.nss` (relative to the `.nc`: these styles only apply to the template of the component) and `../format.js` (the same module as the one of `index.nml`: a file is loaded once).

The dev mode is on (`<dev>true</dev>`): the imported files are watched. While it runs, edit `components/product.nss` or `theme.nss` (the styles are applied again, nothing is reloaded), `components/product.nc` (the products are swapped), or `catalog.json` (the application is loaded again).

The same imports work in ES modules (`<script type="module">`, `import()`), with the same values.
