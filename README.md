# Dancing lights

Day 24 of [Advent of AI Slop](https://advent-of-slop.quesma.com/day/24/), December 2026.

**[Open it](https://stared.github.io/advent-of-slop-24-dancing-lights/)**, with sound.

A sandbox in the snow, and fourteen miniature sandworms wearing Christmas lights. They sleep until they hear something.
Sing to them, paste a YouTube link, play the built-in carol or open a file. Sound is measured in the browser, not
recorded or sent anywhere.

Sound does not place them, **it pushes them**. Each worm gathers momentum from its own notes and keeps it for a while when
they are gone, the heavier the slower. One note is a nudge, a song is a current. The faster a worm swims, the higher it
rides: a glow deep down, a wake, a back, then arches over the dunes. It comes up head first and goes down tail last. Low
notes belong to the big worms on the left, high ones to the small on the right. Lights weigh nothing, so theirs answer at
once, and the sound runs down each body from head to tail.

And **they learn what repeats**. Once a rhythm has come round a few times, they stop following it and start expecting it:
every beat is a flash in the next colour, odd bulbs then even ones, a swelling that runs down the body, and one stroke of
swimming. Each worm also lights up for the notes it expects, just in time instead of just after. When the music stops,
they keep the beat for a moment longer. Music without a firm beat gets softer flashes, straight from its attacks.

Also: a held note slowly arranges the sand into its Chladni figure, "shhh" sends everyone under, spice comes up where a
worm has been, and in silence one turns over in its sleep now and then. Click the sand to plant a thumper. Drag to look
around.

A page may not look into a YouTube player, so it asks to share its own tab, with audio. That works in Chrome and Edge on
a computer. Elsewhere the worms listen to the loudspeakers through the microphone.

## How it works

Two windowed Fourier transforms (Hann) run side by side: 85 ms to tell notes apart, 21 ms, a hundred times a second, to
tell when they begin. Pitch comes from autocorrelation. Loudness is measured against the loudest of the last while, each
worm's against its own.

The beat is a second layer, over the last eight seconds of beginnings. Autocorrelation gives the tempo and the cycle after
which the pattern repeats (1 to 8 beats), a comb gives the phase, and a clock is steered towards it without ever jumping.
What a worm expects is what it heard one and two cycles ago. How well it all repeats decides how much of this one sees. On
synthetic rhythms from 96 to 150 beats a minute it locks in about three seconds, typically to within 10 ms; a changing tempo
costs it about 40 ms. A steady hum has no beat, and gets none.

The sand is a 768 by 512 height field simulated on the graphics card. It is pushed, slides at its angle of repose, and
keeps the tracks. The strings of lights light the scene through 48 moving lamps, each with its own
shadows on the dunes, or a glow through the sand when buried. Three.js and WebGL2.

## Sources

- Photographs from [Poly Haven](https://polyhaven.com) (CC0): [Snowy Forest Path 01](https://polyhaven.com/a/snowy_forest_path_01),
  [Rough Wood](https://polyhaven.com/a/rough_wood), [Snow 02](https://polyhaven.com/a/snow_02),
  [Aerial Beach 01](https://polyhaven.com/a/aerial_beach_01).
- Music: [Shchedryk](https://en.wikipedia.org/wiki/Shchedryk_(song)) by Mykola Leontovych (1916), arranged and
  synthesised in the page.
- Inspired by Denis Villeneuve's Dune films. Nothing from them is used.

## How it was made

Claude Opus 5.6 in Claude Code, from a short prompt and three rounds of criticism, which moved the lights
from poles onto the worms, got the worms to swim instead of stand, turned sound from a position into a force, and made them feel the beat. About 210 thousand tokens written, 440 thousand
read, and 11 million read again from cache. Checked in Chromium on a Mac with a synthetic voice, not yet with a real one, nor on a
real phone.

```sh
pnpm install
pnpm dev
pnpm build
```
