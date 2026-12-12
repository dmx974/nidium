# Store

A store (`defineStore()`, `src/Embed/lib/Store.js`, like Pinia) holds the cart of a small shop. The guide is `docs/en/guide/ui/nml2.md` (Stores).

## Installation

[Set up Nidium](../../../docs/en/guide/getting-started/installing.md) once. No extra dependencies are required.

## Run

Double-click `index.nml` or run this command from the same folder in Windows Command Prompt, macOS Terminal or a Linux shell.

```text
nidium index.nml
```

For live reload, use `nidium index.nml --dev`.

- `cart.js` defines the store: its state (`items`), its getters (`count`, `total`) and its actions (`add`, `clear`).
- `components/product.nc` and `components/summary.nc` both call `useCart()`: they get the same store, so adding a product updates the badge of the product and the summary at once.
- `persist: "demo-cart"` saves the state in a database (`private://stores`): close the application and start it again, the cart is still there.
- `summary.nc` subscribes to the store (`$subscribe()`): the console prints each change, as devtools would show it (`[cart] direct (add): items`).
