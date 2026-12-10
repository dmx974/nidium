# Store

A store (`defineStore()`, `src/Embed/lib/Store.js`, like Pinia) holds the cart of a small shop. The guide is `docs/en/guide/ui/nml2.md` (Stores).

```
cd bin
.\nidium.exe ..\demos\basics\store\index.nml
```

- `cart.js` defines the store: its state (`items`), its getters (`count`, `total`) and its actions (`add`, `clear`).
- `components/product.nc` and `components/summary.nc` both call `useCart()`: they get the same store, so adding a product updates the badge of the product and the summary at once.
- `persist: "demo-cart"` saves the state in a database (`private://stores`): close the application and start it again, the cart is still there.
- `summary.nc` subscribes to the store (`$subscribe()`): the console prints each change, as devtools would show it (`[cart] direct (add): items`).
