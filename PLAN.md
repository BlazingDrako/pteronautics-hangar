# Hangar: the plan to replace Works

**Decision (4 December 2026):** Pteronautics Hangar replaces Pteronautics Works as the family's vehicle design program. Works' engine stays. Its interface does not.

## Why

Works is correct and capable, but it is a calculator with a drawing attached. You edit numbers in panels and read results in other panels. Nothing about it is fun to touch, and its visuals sit far behind Atlas's.

Hangar turns that around. The vehicle is a physical object in a lit hangar. You shape it with your hands, watch the air move over it, and then fly it. The numbers are the same validated ones Works computes, but they show up as things you can see: smoke, tufts, flex, a wing that snaps when it's overloaded.

**The test for every feature:** is it useful, is it beautiful, and is it fun to touch? If a feature only passes the first, it isn't done.

## The program in one loop

**Build → Tunnel → Fly**, on one vehicle, in one continuous 3D scene, with no page loads between them.

- **Build:** the vehicle on its stand. Drag handles on the model itself (span, chord, sweep, dihedral, wing position, tail arm, stage length). Readouts and requirements update live. Past designs stay as ghosts.
- **Tunnel:** the hangar becomes a wind tunnel. Smoke, tufts, oil flow, a laser sheet and schlieren show the analysis results. The turntable sets the angle of attack, and the balance records the polar as you sweep it.
- **Fly:** the hangar door opens and you fly what you built, with flight dynamics from its own stability derivatives. When it fails, it fails visibly and then says why.

The Works modes that aren't the loop (Mission, Explore, Requirements, Compare, Report, Libraries) become **panels that slide over the scene**, which dims behind them. They don't become separate pages. You never leave the vehicle.

## What carries over from Works

Works' 2 December redesign (REDESIGN.md) found that Works' problem was "everything a person touches", not the engine. That still holds. Everything below `src/ui` and `css` moves to Hangar unchanged, with its tests.

| Works part | Lines | What it is | In Hangar |
| --- | --- | --- | --- |
| `src/engine/graph.js` | 180 | The coupling graph: stale and current nodes, dependency order, rerun on edit | **Kept as is.** Every handle drag is a document edit, and the graph reruns what it touches |
| `src/model/` | 770 | Vehicle document schema, component types, seeds (Kestrel, Tern, Halcyon, Vireo-2), segments, libraries, snapshots, history | **Kept.** The schema name stays readable, so saved `.json` files from Works still open |
| `src/analyses/` | 1,500 | Fixed-wing, sailplane, eVTOL hover, launcher, mission, orbit, pilot, trade studies, optimiser, design drivers, structures, requirements | **Kept.** Pilot is the basis of Fly; drivers become the "fix it" levers on the model |
| `src/adapters/`, `src/workers/` | 300 | Atlas solver wrappers; mfoil in a Web Worker | **Kept** |
| `core/` | 9,500 | Snapshot of the Atlas solvers, synced by `scripts/sync-core.sh` | **Kept**, same sync rule: never edit in place |
| `tests/` | 40 files | Core solver tests and Works tests, run in `tests/index.html` | **Kept, and must stay green** through every phase |
| `src/ui/`, `css/` | 5,200 | The Works interface | **Replaced.** Logic worth keeping (chart drawing, report layout, planform math) is lifted piece by piece; the pages are not |

The prototype's own aerodynamics (`Hangar/js/aero.js`: a fixed elliptic loading and constant mass) is a stand-in. Phase 1 removes it, and every number on screen comes from the graph after that.

## Architecture

```
pteronautics-hangar/    (the renamed pteronautics-works repository)
  index.html, css/hangar.css, assets/
  lib/three/            three.js, vendored (no CDN: the family runs offline)
  src/engine/ src/model/ src/analyses/ src/adapters/ src/workers/   ← Works' engine, unchanged and in place
                        (the family Site imports these paths live, so they stay put)
  core/                 ← the Atlas solver snapshot, synced as before
  js/                   Hangar's front end, growing into:
    scene/              the 3D world: hangar, tunnel, runway, lighting, post-processing
    geometry/           vehicle document → meshes (lofted wings, lathed bodies, tails, stages)
    flow/               GPU smoke, tufts, oil flow, laser sheet, schlieren; the wake from the analysis
    interact/           handles, springs, undo, keyboard, sound
    panels/             Mission, Explore, Requirements, Compare, Report, Libraries
  works/                Works' page until cutover (its UI stays in src/ui/ and css/works.css)
  tests/
```

**Three layers, kept apart:**

1. **Document and graph** (from Works). Pure, with no DOM and no three.js. The single source of truth.
2. **Geometry.** A pure function from the vehicle document to mesh data, rerun on every edit. Each handle is defined as "this point on the mesh moves this document path", so new handles are cheap to add.
3. **Scene and flow.** Reads the document and the graph's outputs, and draws them. The visuals never compute physics the graph doesn't have, apart from the drawing itself: the particle advection through the wake the graph describes.

**Rendering:** three.js with WebGL 2 now, which runs everywhere today. The renderer stays behind one module, so WebGPU can replace it later without touching anything else.

**Quality tiers:** high, medium and low, chosen from the frame time in the first seconds and changeable by hand. They control pixel ratio, shadow map size, MSAA, bloom and particle count.

**Budget:** 60 fps on an M1 at device pixel ratio 2 on the high tier. A five-year-old laptop on the low tier should still be pleasant.

## Phases

Each phase ends with something you can use and show, with the tests green. Fixed-wing comes first because Kestrel and Tern exercise most of the engine; the other classes follow in Phase 5.

### Phase 0 — Foundation

- ✓ Rename the repository; Hangar's prototype at the root, Works at `/works/`, the engine left in place in `src/`. The family's links updated.
- ✓ Vendor three.js into `lib/three`.
- Add the start scripts in the family pattern.
- The test page runs and passes in the renamed repository.
- Load Kestrel's document and run its graph headless, with the outputs shown in the console.

**Done when:** the Works tests pass inside Hangar, and the prototype still runs, now on the vendored three.js.

### Phase 1 — Build

- **Geometry generator** for fixed-wing documents: the wing from span, root chord, taper, sweep, twist, dihedral and the NACA root and tip sections; the fuselage from length and width; tails from area, aspect ratio and position; propellers and rotors. Kestrel, Tern and Halcyon's wing-borne configuration drawn from their seeds.
- **Handles on the model:** span (both tips), root chord, sweep, dihedral, wing position along the body, tail arm. Each one has the prototype's spring and rubber band, writes its document path, and counts as one undo step.
- **Live analysis:** every drag runs the graph (fast fidelity while dragging, full fidelity on release), and the readouts become the vehicle's own key figures.
- **Requirements on the model:** the limiting requirement as a sentence ("Range is 7.7 km short") and the levers from `drivers.js` as glowing arrows on the parts that would fix it. Hovering previews the fix as a ghost; clicking applies it.
- **Ghosts:** the previous design and any snapshot drawn as a translucent outline (from Works' Compare).
- **Inspector**, light: click a part to see its values as rows you can scrub or type into, with library pickers. A slide-out panel, not a column.
- **The hangar as home:** the parked vehicles, as Works' vehicle list was. Walk up to one to open it. Open and save `.json`, reset to seed.

**Done when:** you can take Kestrel from failing its range requirement to passing it using only handles and lever arrows, and every number matches what Works showed for the same document.

### Phase 2 — Tunnel

- **Wake from the analysis:** the spanwise circulation from the vortex lattice or lifting line replaces the elliptic stand-in. The smoke then shows what this wing actually does: tip-loaded, washed out, flapped, swept.
- **A free wake** that rolls itself up on the GPU (a short relaxation of vortex filaments each frame), so the tip vortex forms a real corkscrew instead of following a prescribed path.
- **Instruments, each one a real tunnel technique:**
  - smoke rake and wands you can place and drag;
  - tufts on the surface that flick where the section analysis says the flow separates, so the stall creeps across the wing as you raise α;
  - oil flow that builds up the transition and separation lines from mfoil's boundary layer;
  - a laser sheet you can drag through the wake to see a velocity slice;
  - schlieren for compressible cases, from Atlas's supersonic solvers.
- **The turntable** sets α and β, and the airspeed control sets the speed. The balance draws CL–α, the drag polar and Cm as you sweep, recorded from the graph.
- **Lift colour** from the analysis's local cl, with the stall margin by station.

**Done when:** sweeping Tern's α on the turntable shows the stall starting where the analysis predicts, with tufts and the polar agreeing.

### Phase 3 — Fly

- **A runway outside the hangar door**, with a ground, sky and atmosphere at the quality of the hangar.
- **Flight dynamics** from `pilot.js`: the linear derivatives at the trim point, extended to large motions with stall from the section data. Keyboard, mouse and gamepad.
- **Failure that teaches:** if the CG is behind the neutral point it diverges, an overload breaks the spar (from the beam analysis), and it stalls where Tunnel said it would. Each failure ends with an explanation and a "fix it" that returns you to Build with the right lever lit.
- **Replays:** a director camera, slow motion, and ghosts of earlier flights.
- **Tern:** thermals and the MacCready speed to fly, so cross-country soaring is a game.

**Done when:** a Kestrel with a forward CG flies well, one with an aft CG visibly diverges, and the explanation names the static margin.

### Phase 4 — Everything Works did

The panels over the scene. Phase 6 can't happen until each Works feature has a home here.

| Works feature | Hangar home |
| --- | --- |
| Mission planner (segments, battery model, hover) | Mission panel; the flight path drawn over a map, replayable in Fly |
| Sizing chart, Sweep, Map, Sensitivity, Optimiser | Explore panel; picking a point previews it as a ghost on the model |
| Requirements table and history | Requirements panel; each one also lives on the part it constrains |
| Compare and snapshots | Ghosts in the scene, plus a side-by-side panel |
| Analyses drawer (coupling graph, fidelity) | A "how this was computed" panel, opened from the status pill |
| Design report (PDF) | Report panel; the pictures are renders from the scene |
| Libraries | Pickers in the inspector, and a browse panel |
| ⌘K palette, undo and redo, File menu | Kept |

**Done when:** every row works, checked against Works side by side on all four seed vehicles.

### Phase 5 — The other vehicles

- **Halcyon (eVTOL):** lift rotors spinning with their wash in the smoke, the transition from hover to wing-borne flight in Fly, and the hover segments in the mission.
- **Vireo-2 (launcher):** its own scene, an integration hall and a pad. Stages you stretch with handles, a plume that grows as the air thins, and an ascent cinematic over an Earth with real atmospheric scattering. The orbit result is shown in space.
- **Sailplane extras:** water ballast and camber flaps as things on the model.

### Phase 6 — Cutover

- Every row of the Phase 4 table done, the tests green, and the four seeds giving the same numbers as Works.
- Works' repository archived, with a banner pointing to Hangar. Works documents open in Hangar unchanged.
- The family updated: the Site's programs section and hero (it shows Kestrel "from Works" today), the Atlas and Loom READMEs' family tables, and Loom's optional link, which points to Works.

## Running all through

- **Honest visuals.** Any exaggeration is labelled where it's drawn, as the prototype's "induced flow drawn ×3" note is. A visual never shows physics the analysis doesn't have.
- **Fun.** No Run button. Everything responds within a frame, or sharpens progressively while you watch. Handles have weight. Sound is optional. Failures are worth watching.
- **Family language.** Space Grotesk, JetBrains Mono, Pteronautics blue, the dark navy. Text fits its box at every width.
- **Desktop first,** like Loom. Layouts must still work in a narrow desktop window, about 900 px.
- **Accessibility.** Under reduced motion the intro is skipped, but the air still flows, because the flow is the content. Every handle also works from the keyboard, and the readouts are announced.

## Risks

| Risk | What keeps it small |
| --- | --- |
| Frame rate on integrated GPUs | Quality tiers from day one; smoke and wake on the GPU; measure every phase on the M1 and on a weaker machine |
| Live analysis too slow during a drag | Fast fidelity while dragging and full on release (the graph already has fidelity levels); mfoil stays in its worker |
| Scope: Phase 4 is large and dull next to Tunnel and Fly | It is the condition for retiring Works, so cutover waits on it; the table above is the checklist |
| The numbers drift from Works during the move | The engine code moves unchanged, and a parity test compares each seed's outputs with Works' |
| Beautiful but not useful | Each phase's "done when" is an engineering task, not a visual |

## Open decisions

1. ~~**Repository**~~ — decided 4 December 2026: `pteronautics-works` is renamed `pteronautics-hangar` and Hangar is built inside it. Works stays at `/works/` until cutover.
2. **Name:** is "Hangar" final? It is also the name of Works' vehicle list today, which this plan absorbs.
3. **Works during the move:** frozen, with bug fixes only (recommended)? Or still getting features?
4. **Challenges and a sandbox mode** (design puzzles, leaderboards with ghost replays): after Phase 6, or pulled in earlier for the fun?

## Where things stand

- **4 December 2026:** the first-ten-seconds prototype runs. It has the intro, the lofted sailplane, the wingtip handles, GPU smoke through a horseshoe-vortex wake, and the readouts. It uses stand-in aerodynamics.
- **4 December 2026:** the repository renamed to `pteronautics-hangar`, with Hangar at the root and Works at `/works/`.
- **4 December 2026:** three.js r170 vendored in `lib/three/`; no CDN.
- **Next:** the rest of Phase 0 (start scripts, Kestrel's graph headless), then Phase 1.
