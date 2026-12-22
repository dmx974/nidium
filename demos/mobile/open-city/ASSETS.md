# Assets

What the demo has that it didn't make itself. Every file here was converted by the scripts of `tools/people`; none of them is the original one.

| Files | Made from | Author | License |
|---|---|---|---|
| `assets/people.bin`, `assets/people/*.jpg` | [Rocketbox avatar library](https://github.com/microsoft/Microsoft-Rocketbox), 18 of its adults | Microsoft | MIT, Copyright (c) 2020 Microsoft: the notice is in `assets/people/LICENSE.txt` |
| `assets/motion.bin` | [100STYLE](https://www.ianxmason.com/100style/), the styles Neutral, Crouched, Drunk, Proud and OnPhoneLeft | Ian Mason, Sebastian Starke, Taku Komura | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `assets/motion.bin` | [CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu), subjects 02, 13, 16, 125, 127, 140 and 144, in the BVH conversion of Bruce Hahne | Carnegie Mellon University | Free for any use |

Their sizes: `people.bin` 3.9 MB (18 heads and bodies, worn in 97 ways), 100 pictures 13.7 MB, `motion.bin` 5.1 MB (872 seconds of motion).

`cars.bin` (3.2 MB) has no author but this demo: the lighter levels of its own vehicles, which `tools/cars` folds from the meshes the game makes.

The data of the CMU database was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

## What was changed

- **Bodies.** The heads and the bodies of the library are worn in other combinations, and each person of the crowd has its own height, build and face: smooth changes made while it's drawn. Three simpler levels were made of each part; the finer ones are made when the game starts. The necks go on further under the collars. The bones are named and gathered another way (89 of them), and the glasses and the weapons are left out: the sunglasses are made by `tools/people/glasses.ts`.
- **Pictures.** They are smaller. The normals and how much a surface shines are in one picture, with which part of it is skin, hair or cloth. The flag, the badges, the logos and the words that were on the clothes are painted over. The skin, the clothes and some of the hair get other colors when they are drawn.
- **Motion.** The captures are retargeted to a skeleton of 22 joints at 30 frames a second, the head of 100STYLE is raised, single strides are looped, and only what the game uses is kept.

## What wasn't captured

Told by hand (`tools/people/repertory.ts`), because the captures above don't have it or not as the game needs it: climbing a wall, talking, folding the arms, leaning, dancing, waving, pointing, using a phone, typing, smoking, picking something up, sitting down on a bench, aiming, firing and reloading, guarding, flinching, cowering, raising the hands, taking cover, riding a motorbike and getting on and off it, pulling somebody out of a car, sitting in a car and what the hands do on a wheel. Two are half captured: who gets in or out of a car has the back, the head and the weight of somebody who sits down or gets up from a stool, with hands and feet told by hand; who falls is somebody who gets up from the ground, played backwards. The punches come from the lunge of a martial art.

## Making them again

Get the three libraries in one folder (`rocketbox/`, `100style/`, `cmu/`), then from the directory of the demo:

```sh
python3 -I tools/people/bake-textures.py <folder>/rocketbox assets/people
node --experimental-transform-types tools/people/bake-bodies.ts <folder>/rocketbox assets/people.bin
node --experimental-transform-types tools/people/bake-motion.ts <folder> assets/motion.bin
```

The first one needs Python with NumPy and Pillow.
