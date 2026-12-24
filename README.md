# Dancing lights

Day 24 of [Advent of AI Slop](https://advent-of-slop.quesma.com/day/24/), December 2026.

**[Open it](https://stared.github.io/advent-of-slop-24-dancing-lights/)**, with sound.

A sandbox in the snow, Christmas lights, and fifteen miniature sandworms. They sleep until they hear something: your
voice, the built-in carol, a file of yours, or another tab. Sound is measured in the browser and goes nowhere else.

| What it hears | What happens |
| --- | --- |
| A note | Worms tuned near it come up; the longer the worm, the lower its notes. A higher note makes them stand taller |
| A held note | The dunes slowly arrange into its Chladni figure |
| "Aaa" or "ooo" | Mouths open or close |
| Drums and claps | Leaps, jumping sand |
| A steady beat | They sway together; without one, each to itself |
| "Shhh" | Everyone goes under, and dust blows off the crests |
| Silence | Now and then one turns over in its sleep, and snow settles on the sand |

The string in the air is frequency, low on the left. The string in the sand is time: loudness runs along it. Spice comes
up where a worm has been, and glows amber, white gold, or blue for a whistle. Click the sand to plant a thumper. Drag to
look around.

## How it works

Two windowed Fourier transforms (Hann) run side by side: 85 ms to tell notes apart, 21 ms to tell when they begin. Pitch
comes from autocorrelation, vowels from the balance around the first formant, tempo from the rhythm of onsets.

The sand is a 768 by 512 height field simulated on the graphics card. It is pushed, slides at its angle of repose, and
keeps the tracks. All 48 bulbs light the scene, each with its own shadows on the dunes. Three.js and WebGL2.

## Sources

- Photographs from [Poly Haven](https://polyhaven.com) (CC0): [Snowy Forest Path 01](https://polyhaven.com/a/snowy_forest_path_01),
  [Rough Wood](https://polyhaven.com/a/rough_wood), [Snow 02](https://polyhaven.com/a/snow_02),
  [Aerial Beach 01](https://polyhaven.com/a/aerial_beach_01).
- Music: [Shchedryk](https://en.wikipedia.org/wiki/Shchedryk_(song)) by Mykola Leontovych (1916), arranged and
  synthesised in the page.
- Inspired by Denis Villeneuve's Dune films. Nothing from them is used.

## How it was made

Claude Opus 5.6 in Claude Code, from one short prompt. About 120 thousand tokens written, 180 thousand read, and
3 million read again from cache. Checked in Chromium on a Mac with a synthetic voice, not yet with a real one, nor on a
real phone.

```sh
pnpm install
pnpm dev
pnpm build
```
