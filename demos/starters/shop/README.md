# Shopfront: an e-commerce starter

A storefront built with the nidium UI kit: a filterable product grid with generative product pictures, a detail page with a gallery, option pickers and quantity, a cart in a sliding sheet and a checkout dialog. Generic names, no trademarks. No payment is made.

## Run

```
cd bin
.\nidium.exe ..\demos\starters\shop\index.nml
```

1280x820, resizable. Filter by price (range slider), category and rating, search by name, sort, open a product, pick color, size and quantity, add to cart, change quantities in the cart, check out.

## Structure

- `index.nml`: the layout (top bar, filters column, grid / detail area) and the glue script: filters write into the store, the grid and the cart are rebuilt from it, `openProduct()`, `openCart()` (`UI.sheet`) and `openCheckout()` (`UI.dialog`).
- `data.js`: 30 generated products, `const store = reactive({ products, query, filters, sort, selected, cart })`, `shopFiltered` (filter + sort) and the cart computeds `cartCount`, `cartSubtotal`, `cartShipping` (free from $150), `cartTax`, `cartTotal`, with `cartAdd()` / `cartRemove()`.
- `components.js`: painted by hand: `UI.shopArt()` (the generative picture: gradient, shape and blobs from the hue and shape of the product, with a variant for the gallery), `<ui-shop-card>` (hover lift), `<ui-shop-art>`, `<ui-shop-line>` (cart line with stepper and remove) and `<ui-shop-totals>`.

## Data flow

Everything reads the store. The grid is a `watchEffect` over `shopFiltered.value`; the cart button label, the totals and the cart lines are bound to the computeds, so a quantity change in the cart repaints its line, the totals and the "Cart (n)" button.

## Notes

- A hidden view uses `style.display = "none"` (`hide()` keeps its place in the layout).
- A wrapping `<ui-stack>` has no height of its own in a scroll area: `fitGrid()` computes it from the number of columns.
- `<ui-carousel>` takes its slides in `onload()`: add them before adding the carousel to the tree.
- Mouse tests: `window.simulateMouse("move"|"click", x, y)` with `UI.bounds(el)`; hold the move for the real cursor not to interfere.
