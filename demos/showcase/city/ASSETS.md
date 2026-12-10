# Neon Bay: assets

The assets aren't in the repository. `node tools/fetch-assets.js city` downloads them into
`~/nidium-assets/<source>/<asset>/` and links `demos/showcase/photoreal/assets` to that directory (ignored by git);
the city reads them there (`<access>../photoreal/assets</access>` in `index.nml`). Everything else (the city, the
palms, the street lamps, the sea, the rain) is generated, and the city starts without the assets, plainer.

| Asset | Used for | Source | License |
|---|---|---|---|
| CarConcept (glTF-JPG) | the player's car | [Khronos glTF-Sample-Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept), by Eric Chadwick (Darmstadt Graphics Group), from a CC0 model by Unity Fan | CC BY 4.0 (its logos and trademarks excluded, see its `LICENSE.md`) |
| kloofendal_48d_partly_cloudy_puresky (4k HDR) | day sky and light | [Poly Haven](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | CC0 |
| belfast_sunset_puresky (4k HDR) | sunset sky and light | [Poly Haven](https://polyhaven.com/a/belfast_sunset_puresky) | CC0 |
| kloppenheim_02_puresky (4k HDR) | night sky | [Poly Haven](https://polyhaven.com/a/kloppenheim_02_puresky) | CC0 |
| asphalt_02 (2k: diffuse, normal, AO/rough/metal) | roads | [Poly Haven](https://polyhaven.com/a/asphalt_02) | CC0 |
| brushed_concrete (2k) | sidewalks, plazas | [Poly Haven](https://polyhaven.com/a/brushed_concrete) | CC0 |
| coast_sand_01 (2k) | beach | [Poly Haven](https://polyhaven.com/a/coast_sand_01) | CC0 |
| concrete_wall_008 (2k) | facades | [Poly Haven](https://polyhaven.com/a/concrete_wall_008) | CC0 |

Attribution for the car, as CC BY 4.0 asks: "Car Concept" by Eric Chadwick, Darmstadt Graphics Group GmbH,
2024, from the Khronos glTF Sample Assets, licensed under CC BY 4.0.
