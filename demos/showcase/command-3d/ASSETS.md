# Helios Command: assets

The assets aren't in the repository. `node tools/fetch-assets.js helios` downloads them into
`~/nidium-assets/naturalearth/` and links `demos/showcase/photoreal/assets` to `~/nidium-assets` (ignored by git);
the Earth station reads them there (`<access>../photoreal/assets</access>` in `index.nml`).

Without them the room starts all the same, with outlines of the continents drawn by hand (`geo.js`);
`--procedural` forces that version.

| Asset | Used for | Source | License |
|---|---|---|---|
| `ne_50m_land.geojson` (1.6 MB) | the land of the Earth: rasterized at startup in a 2048x1024 texture | [Natural Earth](https://www.naturalearthdata.com/) 1:50m physical vectors, from [nvkelso/natural-earth-vector](https://github.com/nvkelso/natural-earth-vector) v5.1.2 | public domain |
| `ne_50m_lakes.geojson` (0.9 MB) | the lakes, removed from the land | same | public domain |

Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com.
