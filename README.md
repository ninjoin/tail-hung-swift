# Tail-Hung Swift

*The mirror image of the beak-balancing eagle.*

**[▶ Try the simulator in your browser](https://ninjoin.github.io/tail-hung-swift/)**

The eagle toy **rests on the tip of its beak** and refuses to fall off. This swift **hangs from the very
tip of its tail** on a single thread, and still flies level with its nose slightly up.

Anything hung by its tail ought to dangle nose-down like a fish on a hook. Take the two hidden steel
balls out and that is exactly what this one does: it hangs at −62°.

![The Tail-Hung Swift hanging from its stand](out/hero.png)

## The idea

![Rough concept sketch](out/concept-sketch.png)

A hanging object always comes to rest with its centre of mass (CoM) straight below the point it hangs
from. It is stable when the CoM is *below* that point, because it then behaves like a pendulum.

The eagle uses the same rule the other way up. Its wings sweep forward and down, and the weights in the
tips put the CoM under the beak. The swift turns this around:

- **Swept-back wings.** The sickle wings sweep back past the tail and droop. Their tips sit 34 mm behind
  and 30 mm below the thread hole, and 89 mm out to each side.
- **Hidden weights.** A Ø12 mm steel ball is sealed inside each wingtip "pearl" during printing. The two
  balls are about 40 % of the toy's mass, but you can't see them.
- **The balance.** Measured about the hole, the body (20.7 g, 21.5 mm ahead of it) gives about 444 g·mm
  nose-down. The balls (14.2 g, 34.4 mm behind it) give about 488 g·mm nose-up. That small surplus tips
  the nose up 3.8° and brings the CoM 18.9 mm straight below the hole.

![Side views with and without the balls](out/how-it-works.png)

![Simulation of the real geometry](out/hanging-demo.gif)

*The GIF is a rigid-body simulation of the printed geometry. Both birds are released level. The left one
has its balls and gets a tap on the beak; the right one has empty pearls and nose-dives.*

## Key numbers

| | |
|---|---|
| Size as printed | 127 mm long × 195 mm wingspan × 38 mm tall |
| Printed part | 20.7 g PLA (16.7 cm³), with a sealed lightening cavity in the body |
| Steel balls | 2 × Ø12 mm, 7.1 g each |
| Total | 34.9 g |
| Rest pose | pitch +3.8° (nose up), roll 0° |
| CoM below the hole | 18.9 mm |
| Rocking periods | pitch 0.65 s, roll 1.07 s |
| Without the balls | pitch −62° (nose down) |
| Trim sensitivity | 1 mm of fore/aft CoM shift ≈ 3° of pitch |

Every number is computed from the exported mesh. All of them are in [`out/analysis.json`](out/analysis.json).

## What you need

- About 21 g of PLA, and an FDM printer that can pause mid-print.
- **2 × Ø12 mm steel balls**: plain bearing balls, 7.1 g each. The size matters:
  - 11 mm balls make it hang nose-down (−6.9°).
  - ½" (12.7 mm) balls don't fit. Regenerate the model for them (see [Changing the design](#changing-the-design)).
- About 20 cm of thin thread, for example polyester sewing thread or 0.2–0.3 mm fishing line. The hole is
  Ø1.5 mm.
- Something to hang it from. Keep everything at least 115 mm away from the thread: the wingtips sweep a
  circle about 103 mm in radius when the bird turns.
- Optional: a little Blu-Tack for fine trim.

## Printing

![The pause: drop a ball into each pocket](out/pause-step.png)

1. **Orientation.** Load [`out/swift.stl`](out/swift.stl) exactly as it is: belly down, units mm.
   - The 127 × 195 mm footprint fits any bed of 200 mm or more.
   - On a 180 × 180 mm bed (e.g. Prusa MINI, Bambu A1 mini), rotate it 45° about Z. It then needs
     164 × 164 mm.
2. **Supports.** Use tree/organic supports, **from the build plate only**.
   - Only the bottoms of the two pearls touch the bed. The belly rides about 24 mm up on the drooping
     wings.
   - Add a brim of about 5 mm around the pearls.
   - "Build plate only" also keeps supports out of the ball pockets.
3. **Infill 100 %.** The balance assumes solid plastic. The body's cavity is part of the model, and its
   52° peaked roof needs no support.
4. **Pause at Z = 13.95 mm.** Add a pause before the first layer at or above 13.95 mm (for example 14.0 mm
   with 0.2 mm layers).
   - PrusaSlicer / OrcaSlicer / Bambu Studio: move the preview's layer slider to that layer and
     right-click it (in PrusaSlicer, right-click its **+** icon) → *Add pause*.
   - Cura: *Extensions → Post Processing → Pause at height*.
   - Check the preview: on the layer just below the pause, both pockets must still be open. The top of a
     seated ball is at 13.2 mm.
5. **At the pause,** drop one ball into each pocket and resume. The next layers bridge a 12.5 mm roof over
   each ball and seal it in. Both balls must be in: with only one, the bird rolls 52°.
6. Remove the supports. If the thread hole has closed up, clear it with a needle or a 1.5 mm drill.

| Top view (= print orientation) |
|---|
| ![Top view with dimensions](out/top-view.png) |

## Hanging it up

1. Pass the thread **down through the tail hole** and tie a knot underneath that can't pull through.
2. Put a drop of CA glue in the hole. The bird then pivots where the thread leaves the top of the tail,
   which is what the model assumes.
   - If the knot is left loose, the bird hangs about 2.4 mm lower (from the underside of the tail). It
     then sits at +4.4° instead of +3.8°, which still reads as level flight.
3. Hang it at eye level, so people can see that the thread is attached to the very tip of the tail.

**Trim.** Fine-tune with tiny pieces of Blu-Tack:

| To fix | Add Blu-Tack | Effect |
|---|---|---|
| Nose too high | under the beak | 0.5 g takes it from +3.8° to +0.2°, so start with a crumb |
| Nose too low | under each pearl | 0.25 g on each lifts it to +5.1° |
| One wing low | under the higher pearl | evens out the roll |

## How sensitive is it?

Rest pose computed for each change:

| Change | Pitch | Roll | CoM below hole |
|---|---|---|---|
| As designed (2 × 12 mm steel, PLA 1.24 g/cm³) | +3.8° | 0° | 18.9 mm |
| No balls (empty pearls) | −62° | 0° | 24.3 mm |
| Only one ball | −14.5° | 52° | 28.7 mm |
| Printed part 5 % heavier (over-extrusion) | +1.9° | 0° | 18.7 mm |
| Printed part 5 % lighter (under-extrusion) | +5.8° | 0° | 19.2 mm |
| PETG instead of PLA (1.27 g/cm³) | +2.9° | 0° | 18.8 mm |
| Stainless balls (7.70 g/cm³) | +3.0° | 0° | 18.8 mm |
| 11 mm balls instead of 12 mm | −6.9° | 0° | 18.1 mm |
| 0.5 g Blu-Tack under the beak | +0.2° | 0° | 18.8 mm |
| 0.25 g Blu-Tack under each pearl | +5.1° | 0° | 19.3 mm |

The balls self-centre at the bottom of their spherical pockets. Their 0.25 mm of play is worth less than
0.3° of pitch.

## Interactive viewer

Try it online at **https://ninjoin.github.io/tail-hung-swift/**, in any browser with WebGL2.

It also runs offline: open [`viewer/index.html`](viewer/index.html) from a local copy of this repository.
No server is needed.

It loads the same `src/` modules as the build, so keep the folder layout. It meshes the model in the
browser (about 2 s), computes the mass properties and simulates the bird hanging on its thread in real
time.

**Things to try:**

- Push it around:
  - *Tap the beak* (T)
  - *Spin it* (S)
  - *Hold it level, then let go* (L)
  - Click or tap anywhere on the bird to flick it there.
- Remove the balls (B) and watch it nose-dive.
- Try other ball masses, or a pinch of Blu-Tack under the beak.
- *X-ray* (X) shows the balls, and the CoM on a plumb line under the hole.
- *Slow motion* (M), *Reset* (R).

**Camera:** drag to orbit; scroll or pinch to zoom.

**Mesh resolution:** the default is 0.7 mm cells, which matches the build's rest pose to within about 0.1°.
`index.html?h=0.5` meshes finer but more slowly (range 0.35–2).

## Changing the design

Everything is generated by plain Node.js (version 18 or later) with no dependencies:

```sh
node build.js                          # everything into out/ (~80 s)
node build.js --fast                   # coarse preview (~20 s)
node build.js --only stl               # stl,hero,diagrams,pause,gif (analysis.json is always written)
node build.js --set ballDiameter=12.7  # ½" balls: pockets resized, wings re-trimmed automatically
node build.js --pla-density 1.27       # another filament density (g/cm³), re-trimmed for it
node build.js --pitch 0                # trim to dead level instead of +4°
node build.js --set droop=25           # any parameter in src/geometry.js DEFAULT_PARAMS (value as JSON)
node build.js --no-trim                # keep wingShiftX as given instead of re-trimming
node build.js --out other-dir
```

**Auto-trim.** The build meshes the model at 0.32 mm and computes the exact mass properties of that mesh
plus the balls. It then slides the wing planform fore and aft (`wingShiftX`) until the bird hangs at the
target pitch (default +4°, within ±0.25°). The pause height and all the drawings follow automatically.

**Drawings.** SVG drawings are converted to PNG with headless Chrome or Chromium if one is installed.
Otherwise only the SVGs are written.

**Concept sketch.** It is drawn by `node src/sketch.js` (deterministic). Convert it with:

```sh
google-chrome --headless=new --hide-scrollbars --window-size=1600,1000 \
  --screenshot=out/concept-sketch.png "file://$PWD/out/concept-sketch.svg"
```

### How the numbers are computed

| File | What it does |
|---|---|
| `src/geometry.js` | The parametric model as a signed distance field. It covers the blended body, head and beak; the sealed body cavity; the tail with its thread hole; the sickle wings, built from leading- and trailing-edge splines with droop; and the pearls with their ball pockets. |
| `src/mesher.js` | Surface nets turn the model into a closed 2-manifold mesh. The build checks it: no open or non-manifold edges, and Euler characteristic 6 (an outer skin with one hole, plus three sealed voids). |
| `src/massprops.js` | Exact volume, CoM and inertia tensor of the triangle mesh (divergence theorem), plus solid steel spheres resting in the pockets. It also gives the rest pose (CoM straight below the hang point) and the small-oscillation rocking modes about the hang point. |
| `src/physics.js` | A rigid body on an elastic thread, used by the GIF and the viewer. Air damping is an estimate, so how fast it settles is illustrative only. The rest pose and periods don't depend on it. |
| `src/raster.js`, `png.js`, `gif.js`, `stl.js`, `font5x7.js` | The software renderer and file writers behind the images, GIF and STL. |
