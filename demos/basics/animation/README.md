# animation

Two elements animated with `requestAnimationFrame()`: a box moves along a track (`position: "relative"`,
then `left`), and a bar fades in and out (`opacity`). The loop requests the next frame only while the
animation runs; after 4 seconds it stops and the status line says so.

Run it from the root of the sources:

    bin\nidium.exe demos\basics\animation\index.nml

or double click `index.nml`.
