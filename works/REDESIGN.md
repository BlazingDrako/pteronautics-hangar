# Works overhaul

Works has a strong engine (the coupling graph, the analyses and their tests). The problem is everything a person touches. This plan keeps `src/model`, `src/engine`, `src/analyses`, `src/adapters`, `src/workers` and `core/` as they are, and rebuilds `src/ui` and `css/`.

## What is wrong with Works today

1. **No spine.** Atlas has one: pick a tool, and one large live visual fills the screen. Loom has one: the Systems V, and every layer drills down from it. Works grew one page per feature (workspace, mission, trade, optimise, compare, report, requirements, libraries, launcher, Orbit, Pilot). Each page has its own layout, its own header and its own idea of where controls go. You don't move through a design. You move between apps.
2. **Everything at once, all the same size.** The workspace has two toolbars with 13 buttons, three columns, four lens panels, the coupling graph, the fidelity panel, a strip of six stat cards and the requirements list. With nothing in charge, nothing draws the eye, and the text drops to 11–12 px to fit.
3. **The plumbing is on show.** The coupling graph and the fidelity selector are how Works computes, not what the engineer is designing. They hold some of the best screen space and push the airplane into a box.
4. **Indirect editing.** You change the airplane with sliders in a side panel and read the effect in small numbers somewhere else. The drawing doesn't respond to touch, and nothing shows what an edit changed.
5. **It never tells you what to do next.** R-02 (range) fails, but you learn that from a chip in the bottom corner. Which part to change, and what it would cost, takes a separate trade-study page. That question is the interesting part of aircraft design, and Works hides it.
6. **It looks unfinished.** Two of the six hangar vehicles are "concept, analyses in a later slice". Vireo-2 sits as a hard-coded tab in the workspace header. The copy is long and explains things in places that should only show them.

## The direction: one vehicle, one canvas, requirements in charge

Works becomes a design studio built around a single vehicle, using Loom's visual language: one sidebar, one top bar, one large canvas and one inspector.

- **Shell (same on every screen).** Left sidebar: vehicle switcher, the parts tree with masses, the requirements count. Top bar: breadcrumb, ⌘K command palette, undo/redo, analysis status. Mode tabs: **Design · Mission · Explore · Fly · Report**. These five tabs replace the eleven pages. Mission, Explore, Fly and Report keep the canvas and inspector slots, so you change what is shown without changing app.
- **Design mode.** The canvas is the vehicle: the top view, 3D or the section, and the Mission › Vehicle › Wing › Section › Boundary layer zoom stays. You can drag on it: wingtip handles set the span, the wing root slides along the fuselage, and the CG and neutral point show with the static margin between them. After each edit, the previous design stays as a ghost outline.
- **Inspector (right).** The selected part's properties as clean label–value rows (like Loom's). Below them, **What changed**: the deltas from the last edit on the metrics that matter.
- **Design drivers (the hook).** The headline card on the canvas names the requirement that is failing or closest to failing, by how much, and the **strongest levers** to fix it, ranked from the sensitivity code that already exists. Each lever shows its cost to other requirements. Click a lever to preview it on the canvas as a ghost, and click again to apply. This turns Works from a calculator into a sparring partner.
- **Key numbers.** One calm row under the canvas with five figures, each coloured by its requirement margin. It replaces the six stat cards and the requirements strip.
- **Explore mode.** Trade, map, sensitivity and optimise merged into one place. Its hero visual is the **constraint diagram** (W/S against P/W, one boundary per requirement, the design point draggable): the classic sizing chart every aerospace engineer knows, and Works doesn't have it yet.
- **Fly mode.** Today's Pilot tab, inside the shell.
- **Analyses drawer.** The coupling graph and fidelity move to a drawer you open from the status pill in the top bar ("Analyses current · 17 ms"). Clicking a node opens its fidelity and the run notes in the inspector.

### The look

Works shares the family's foundations (Space Grotesk, JetBrains Mono, Pteronautics blue, the dark navy) and puts its boldness in one place: the canvas.

- **The canvas is a lit drafting table.** The vehicle is drawn with care: shaded body, lift colour on the wing, a soft shadow on the grid beneath it. Air streams past it, the tip vortices trail from the wingtips, and the span load stands over the wing. This is the only motion on the screen, and it stops under reduced motion.
- **Instruments, not cards.** Each key number sits on a tape gauge: the requirement is a tick, the failing side is hatched, and the value is a dot.
- **The driver speaks in sentences.** "Range is 8 km short", followed by the ways to close the gap, each drawn as a bar against it.
- **Quiet chrome.** Sentence-case labels, no glyph icons. Values are plain text until you edit one. Hairlines, not boxes. Text truncates inside its box at every width.

### Cuts and moves

- The hangar shows only the live vehicles (Kestrel, Tern, Halcyon, Vireo-2). Arrow-X and Petrel stay out until they have analyses.
- Orbit becomes Vireo-2's Mission mode rather than a top-level tab.
- Compare becomes a toggle in Design mode ("compare with snapshot…"), drawn as a ghost on the same canvas, not a separate page.
- Libraries open as a picker from the inspector field that uses them (airfoil, cells, motor), not as pages.
- Copy rule: one short line where there is a paragraph today; explanations go into tooltips and the report.

## Phases

1. **Shell and tokens.** The new sidebar, top bar, mode tabs and inspector, with Loom's spacing and type scale. Every existing page renders inside it, unchanged, so nothing breaks while the rest moves.
2. **Design mode.** Canvas-first workspace, inspector, key numbers, ghost of the previous design, the analyses drawer. Retire the lens panels and the stat strip.
3. **Design drivers.** Ranked levers for the limiting requirement, from `trade.js` sensitivities run in the background, with preview and apply.
4. **Direct manipulation.** Drag handles on the top view (span, wing position, tail arm) as ordinary edits through `applyEdit`, so undo and the requirement history keep working.
5. **Explore mode.** Merge trade, map, sensitivity and optimise, and add the constraint diagram.
6. **Mission, Fly and Report into the shell.** Compare as a ghost, libraries as pickers, the hangar trimmed to the live vehicles.
7. **Polish pass.** Narrow widths (text stays inside its boxes), the light theme, empty and failure states, keyboard.

Each phase ships on its own and keeps the test page green. The engine tests don't change, and UI tests are added for the shell routing and edits from the canvas.

The mockup of Design mode is `mockups/workspace.html` (open `/mockups/workspace.html` with the server running).

## Status (2 December 2026)

Built in the first pass:

- **Shell** (`src/ui/shell.js`): the sidebar, the modes, the ⌘K palette and the File menu, around every page. Older pages draw inside it through `shellPage` (`src/ui/pages.js`), which removes their headers and moves their controls to the top bar.
- **Design mode** (`src/ui/workspace.js`): the canvas with air flow and tip vortices, wingtip and wing-position handles, the dashed outline of the previous design, the design driver card with ranked fixes (`src/analyses/drivers.js`), tape gauges, the inspector with scrubbing and "Your last edit", undo/redo, and the analyses drawer. The lens panels, stat strip and requirements table are gone.
- **Explore**: the new sizing chart (wing loading against power loading, a draggable design point), with Trade study and Optimise as tabs.
- **Mission, Fly, Report** in the shell; Orbit is Vireo-2's Mission mode; a sailplane's Mission mode is a cross-country page (polar, speed to fly, MacCready table).
- **Hangar**: only the live vehicles, each with its figures and its limiting requirement.
- Tests: `tests/works/drivers.tests.js` covers the driver, the sizing chart and each class's modes.

Built after the first pass (2 December 2026):

- **Compare** is a toggle in Design mode: the seed or a snapshot drawn dashed under the design, with an "Against" section in the inspector. The full comparison page stays, one click away in the same menu.
- **Libraries** are pickers in the inspector (section, construction, cells, motor class); the library pages remain for browsing.
- **Explore** has Sizing chart · Sweep · Map · Sensitivity · Optimise as tabs, each trade study its own route.
- A **tail-arm handle** drags the tailplane and fin together.
- The **launcher's Design mode** is canvas first: the stack to scale with selectable parts, Ascent and Δv budget as levels, the inspector, gauges, undo.
- The **3D view** keeps its controls under the view switch (it no longer moves it), and draws horseshoe vortices, the rolled-up tip vortices, the downwash and the slipstream.

Left: the launcher has no design-driver levers (its card names the limiting requirement only), and Compare draws only from above (choosing it switches 3D back to Above).
