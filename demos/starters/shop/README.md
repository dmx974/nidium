# Shopfront: an e-commerce starter

A storefront built with the nidium UI kit: a filterable product grid with generative product pictures, a detail page with a gallery, option pickers and quantity, a cart in a sliding sheet and a checkout dialog. Generic names, no trademarks. No payment is made.

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

1280x820, resizable. Filter by price (range slider), category and rating, search by name, sort, open a product, pick color, size and quantity, add to cart, change quantities in the cart, check out.

## Structure

- `index.nml`: NML 2: a `<script setup>` (grid height, the detail page state, checkout) and a template: `n-model` on the search, sort and category checkboxes, `n-for` for the cards and cart lines, `n-if`/`n-show` for the detail page, and the cart as a `<ui-sheet>` with its footer `actions`.
- `store.js`: `defineStore("shopfront")`: products, filters, cart; getters `filtered`, `count`, `subtotal`, `shipping` (free from $150), `tax`, `total`; actions `addToCart()`, `removeLine()`, `checkout()`.
- `data.js`: a module: the 30 generated products (`shopMakeProducts()`), the categories, colors and `shopMoney()`.
- `components.js`: painted by hand, reading the store

## Data flow

Everything reads the store. The grid is a `watchEffect` over `shopFiltered.value`; the cart button label, the totals and the cart lines are bound to the computeds, so a quantity change in the cart repaints its line, the totals and the "Cart (n)" button.

## Notes

- A hidden view uses `style.display = "none"` (`hide()` keeps its place in the layout).
- A wrapping `<ui-stack>` has no height of its own in a scroll area: `fitGrid()` computes it from the number of columns.
- `<ui-carousel>` takes its slides in `onload()`: add them before adding the carousel to the tree.
- Mouse tests: `window.simulateMouse("move"|"click", x, y)` with `UI.bounds(el)`; hold the move for the real cursor not to interfere.
