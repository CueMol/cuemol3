# Audit A: features/inspector, coloring, density, animation

Scope: `renderer/features/{inspector,coloring,density,animation}/**/*.test.ts(x)`.
All 50 files were read in full. Counts are `it(` / `test(`; an `it.each` or a
`for`-generated `it` counts as 1 (row count noted).

Key fact that shapes the whole inspector area: `inspector/rendererSectionParity.test.tsx`
is one generated test with 39 fixtures (3,059-line snapshot) that freezes, for every
renderer page, the row labels, control kind, disabled/modified/resettable flags, select
options, and the `onSet`/`onSetMany` write each row emits. The per-type
`schema/*RendererSection.test.tsx` files were already cut down once to "what the parity
snapshot does not cover" and mostly honour that. The remaining redundancy is smaller
than the suspicion suggested; it is concentrated in the pane wire tests, the animation
hooks, `sceneRenderingSection`, `renderSettingsEditor`, `propModel` and `animElementInspector`.

## 1. Per-file table

### inspector/ (34 files, 182 tests)

| file | now | after | action | reason |
|---|---|---|---|---|
| renderer/features/inspector/genericTab.test.tsx | 6 | 4 | TRIM | 2 tests assert form-kit class names only (visual) |
| renderer/features/inspector/cameraInspector.test.tsx | 1 | 1 | KEEP | capture uses currentVisible + disabled-until-refetch (loop/stale-write guard) |
| renderer/features/inspector/inspectorResetAllButton.test.tsx | 4 | 2 | FOLD+TRIM | open/confirm are one path; `disabled` prop is forwarding |
| renderer/features/inspector/rendererSectionParity.test.tsx | 1 (39 rows) | 1 (42 rows) | KEEP (+3 fixture variants) | owner of row/label/gate/write parity; absorbs the drawmode gate tests |
| renderer/features/inspector/inspectorPanelMode.test.tsx | 2 | 2 | KEEP | regression (rename reset the tab) + its counterpart |
| renderer/features/inspector/genericObjectEditors.test.tsx | 13 | 7 (+2 moved) | TRIM + MOVE | 3 "which control renders" tests are visual; vector parse/format belongs to h3-kit/form |
| renderer/features/inspector/propModel.test.ts | 14 | 4 | FOLD | truth tables split one row per test; isResettable is covered through modifiedKeys |
| renderer/features/inspector/SchemaSection.test.tsx | 8 | 6 | TRIM | row order is in the parity snapshot; makePropCtx is a getter |
| renderer/features/inspector/rendGroupInspector.test.tsx | 1 | 1 | MERGE -> propertiesTabDispatch.test.tsx | dead-knob rule for `*group`; not in parity fixtures |
| renderer/features/inspector/propertiesTabSceneFlat.test.tsx | 2 | 0 | DELETE | layout look (all expanded, no chevron) = visual; exclusive accordion is exercised by the parity test's `openSection` |
| renderer/features/inspector/renderSettingsEditor.test.tsx | 14 | 8 | FOLD+TRIM | label-absence checks and the same axis rule repeated per lighting mode |
| renderer/features/inspector/propertiesTabSceneName.test.tsx | 2 | 2 | MERGE -> propertiesTabDispatch.test.tsx | scene-only readonly override + its negative |
| renderer/features/inspector/animElementInspector.test.tsx | 18 | 12 | TRIM | forwarding, visual, and cases owned by useAnimTimingDrag / animElementForm |
| renderer/features/inspector/anim/useAnimTimingDrag.test.ts | 6 | 6 | KEEP | preview/commit/abort protocol, snapshot vs drifted detail, resync |
| renderer/features/inspector/anim/animElementForm.test.ts | 8 | 6 | FOLD | axisPreset 2->1, legacyStartNote 2->1 |
| renderer/features/inspector/rows/textRow.test.tsx | 2 | 1 | FOLD | same rerender path asserted twice |
| renderer/features/inspector/rows/inspectorRowHelpers.test.tsx | 6 | 2 | TRIM | 3 MultiNumRow tests repeat cartoon section tests with the same numbers; `disabled` is forwarding |
| renderer/features/inspector/rows/NuclBaseTypeRow.test.ts | 1 | 1 | KEEP | None/leave-None write batches (undo granularity) |
| renderer/features/inspector/schema/objectCommonSection.test.tsx | 3 | 1 | FOLD+TRIM | dispatch test duplicates densityMapObjectSection |
| renderer/features/inspector/schema/nuclRendererSection.test.tsx | 3 | 2 | FOLD | display-% test is the precondition of the commit test |
| renderer/features/inspector/schema/isosurfRendererSection.test.tsx | 5 | 3 | TRIM | drawmode gate -> parity variant; static-text row repeats densityMap's |
| renderer/features/inspector/schema/dsurfaceRendererSection.test.tsx | 1 | 0 | DELETE (after variant) | single `eq('drawmode','fill')` gate; becomes a `dsurface / drawmode-line` fixture |
| renderer/features/inspector/schema/disoRendererSection.test.tsx | 2 | 2 | KEEP | sentinel -1 / restore-last-size; Target keeps current value |
| renderer/features/inspector/schema/molsurfRendererSection.test.tsx | 4 | 2 | TRIM | colormode-no-row is in the snapshot; drawmode gate -> variant |
| renderer/features/inspector/schema/contourRendererSection.test.tsx | 7 | 6 | FOLD | Center-update read direction folds into the write test |
| renderer/features/inspector/schema/anisouRendererSection.test.tsx | 2 | 2 | KEEP | clip-cap type gate and drawdisc gate are not reached by fixtures |
| renderer/features/inspector/schema/cartoonRendererSection.test.tsx | 6 | 6 | KEEP | gates the fixtures do not reach + basw inversion to 1 / 2 targets |
| renderer/features/inspector/schema/cpkRendererSection.test.tsx | 1 | 1 | KEEP | originalValue/originalWasDefault on realtime commit (undo) |
| renderer/features/inspector/schema/rendererCommonSection.test.tsx | 6 | 3 | TRIM | 3 cases covered by propModel / parity snapshot |
| renderer/features/inspector/schema/sceneRenderingSection.test.tsx | 19 | 12 | FOLD+TRIM | AA axis repeats the AO path; row-presence and constant checks |
| renderer/features/inspector/schema/simpleRendererSection.test.tsx | 1 | 1 | MERGE -> propertiesTabDispatch.test.tsx | unknown type shows common page only |
| renderer/features/inspector/schema/densityMapObjectSection.test.tsx | 6 | 5 | TRIM | registry lookup is passed through by the next test |
| renderer/features/inspector/schema/atomIntrRendererSection.test.tsx | 5 | 4 | FOLD | blank-cell display folds into the cell-commit test |
| renderer/features/inspector/schema/ribbonRendererSection.test.tsx | 2 | 1 | TRIM | arrow-height inversion is the shared `schema/shared/junction.ts` row, pinned in cartoon |

inspector subtotal: 34 files / 182 tests -> 30 files / 117 tests (+2 moved to h3-kit/form).

### coloring/ (8 files, 52 tests)

| file | now | after | action | reason |
|---|---|---|---|---|
| renderer/features/coloring/PaintSelCell.test.tsx | 7 (1 each x2) | 6 | FOLD | "no commit on keystroke" is the first half of the blur-commit test |
| renderer/features/coloring/useRendererColoringState.test.tsx | 4 | 4 | MERGE target (receives burst) + TRIM | mount fetch = forwarding; unmount cleanup owned by useCueMolEventListener |
| renderer/features/coloring/useRendererColoringState.burst.test.tsx | 2 | 0 (moved) | MERGE -> useRendererColoringState.test.tsx | same hook, duplicated 60-line harness |
| renderer/features/coloring/useRendererColoringState.race.test.tsx | 1 | 0 | DELETE (UNSURE, see end) | token guard now lives in useLiveFetch and is pinned there |
| renderer/features/coloring/colorPaneMolFancWire.test.tsx | 4 | 4 | KEEP | TS-built menu (gating, submenu order, coloringId encoding) |
| renderer/features/coloring/colorPaneMultiGradWire.test.tsx | 9 | 6 | TRIM | deck routing passed through; forwarding; floor math owned by gradientGeometry |
| renderer/features/coloring/colorPaneWire.test.tsx | 21 (1 each x2) | 18 | FOLD+TRIM | Copy/Cut same path; plain forwarding; scope paste repeated |
| renderer/features/coloring/colorPane/useColumnResize.test.ts | 4 | 4 | KEEP | persistence round trip, corrupt-storage fallback, clamp |

coloring subtotal: 8 files / 52 tests -> 6 files / 42 tests.

### density/ (3 files, 14 tests)

| file | now | after | action | reason |
|---|---|---|---|---|
| renderer/features/density/levelControl.test.ts | 2 | 2 | KEEP | prop/unit/range selection per map kind, NaN range fallback |
| renderer/features/density/densityMapPaneWire.test.tsx | 7 | 3 | TRIM | 4 tests repeat `setMapRendererProp` forwarding with another propName / assert a missing label |
| renderer/features/density/symmetryPaneWire.test.tsx | 5 | 3 | FOLD+TRIM | two extents on one path; Unit-cell button is forwarding |

density subtotal: 3 files / 14 tests -> 3 files / 8 tests.

### animation/ (5 files, 50 tests)

| file | now | after | action | reason |
|---|---|---|---|---|
| renderer/features/animation/stripDrag.test.ts | 3 | 3 | KEEP | snap grid, axis bounds, chained-element bound |
| renderer/features/animation/useAnimTimeline.test.ts | 4 | 2 | FOLD+TRIM | mount fetch = forwarding; two subscription masks in one test |
| renderer/features/animation/useAnimTransport.test.ts | 9 | 5 | TRIM | 3 routing tests are forwarding; baseMgr/op precedence stated twice |
| renderer/features/animation/animationPanel.test.tsx | 28 | 18 | FOLD+TRIM | forwarding to mocked hooks, visual, three delete-selection branches |
| renderer/features/animation/useAnimEdit.test.ts | 6 | 4 | TRIM | 2 routing tests are forwarding (ServiceMap types the payload) |

animation subtotal: 5 files / 50 tests -> 5 files / 32 tests.

## 2. Details for every non-KEEP file

### inspector/genericTab.test.tsx (6 -> 4)
- Delete: "builds every editor from the form-kit catalog, not raw Blueprint" (class names; visual), "renders the filter box as a form-kit TextField" (visual).
- Survive: "disables the editor at default and re-enables it when "default" is unchecked", "commits an edited value once "default" has been cleared", "checking "default" resets the property", "never offers a reset for name, and keeps its editor live whatever the dump says".

### inspector/inspectorResetAllButton.test.tsx (4 -> 2)
- Fold "opens the confirm Alert without resetting yet" into "runs the reset exactly once on confirm" (assert not-called before the confirm click).
- Delete "is disabled when nothing is modified" (forwarding of `canResetAll` to `disabled`).
- Survive: the folded confirm test, "does not reset on cancel".

### inspector/rendererSectionParity.test.tsx (KEEP, add 3 fixture variants)
- Add to `VARIANTS` in `__fixtures__/rendererPropFixtures.ts`: `dsurface: { 'drawmode-line': { drawmode: 'line' } }`, `molsurf: { 'drawmode-line': { drawmode: 'line' } }`, `isosurf: { 'drawmode-line': { drawmode: 'line' } }`. One line each replaces three 30-line tests (see dsurface / molsurf / isosurf below). The snapshot has to be regenerated for the three new entries only.

### inspector/genericObjectEditors.test.tsx (13 -> 7, +2 moved)
- Move to `renderer/h3-kit/form/` (no test there references `parseVector`/`formatVector`; grep confirmed): the 3 "parseVector / formatVector" tests, folded to 2 ("round-trips 3- and 4-component vectors..." absorbing "accepts the real-number and whitespace forms", plus "rejects anything that is not a 3/4-component tuple").
- Delete (visual: which control class renders): "gives a colour property the colour picker field", "gives a vector property one labelled cell per component", "gives a time property the timecode field".
- Survive: the 4 `cppTimeToMs / msToCppTime` tests (TS-owned wire text of `LScrTime`), "falls back to the raw text editor for a malformed time value", "previews as the C++ time string with mode preview, then commits once with the original", "keeps the detail editor mounted when the selected entry value changes".

### inspector/propModel.test.ts (14 -> 4)
- isModified: fold 3 -> 1 (one truth table).
- isResettable: delete all 3; `modifiedKeys` is `filter(isResettable && isModified)` and "returns only resettable modified keys, preserving input order" + "excludes never-reset keys (name / sel) even when modified" cover no-default, normal and never-reset keys.
- modifiedKeys: delete "returns an empty array when nothing is modified" (the first test already has an at-default entry excluded). Keep the other 2.
- formatDefaultLabel: fold 5 -> 1 table (undefined / boolean / real / string-form real / passthrough are five distinct rules, one row each).

### inspector/SchemaSection.test.tsx (8 -> 6)
- Delete "keeps the rows in the order the schema lists them" (covered by rendererSectionParity: every snapshot records rows in layout order).
- Delete `makePropCtx` "reads properties by key, and reports an absent one as undefined" (getter; passed through by every gate test in this file).
- Survive: the 6 engine decisions (absent row dropped, gated row disabled, row gated away, disabled section, gated-away section, hideWhenEmpty).

### inspector/propertiesTabSceneFlat.test.tsx (2 -> 0, DELETE)
- "shows every Scene section expanded, with its heading kept": layout look (`.expanded`, no chevron, headings present) = visual.
- "keeps one-at-a-time accordions on a renderer page": the parity test opens each section in turn and reads `.insp-accordion.expanded .h3-form-prop-row`; a non-exclusive accordion would mix rows of two sections into every snapshot.

### inspector/renderSettingsEditor.test.tsx (14 -> 8)
- Delete "does not render the Image group (it lives in the Image tab)", "does not render the backend selector (it lives in the run bar)", "merges into one group set (no separate "Umbreon Quality" section)" (absence of labels; visual, cannot regress without someone adding the group back on purpose).
- Fold "hides POV-Ray-only common settings when Umbreon is active" + "keeps those common settings for the POV-Ray backend" -> 1.
- Fold "swaps the depth-cue axis with the method" and "offers no depth-cue axis for Raytrace only" into "shows the Lighting selector and one dropdown per applicable axis" as one table (lighting gi / ao / none -> axis labels).
- Fold "hides both method groups while no depth cue is selected" into "shows only the selected method group and hides the switches it owns".
- Survive: backend filter (1), axis table (1), "offers Custom only on an axis whose values match no step", "reports the picked method and the axis step separately", method-group visibility (1), "has no quality section for a backend without a preset table", "offers the NPR backend raytracing and AO only, with the Hatching group". That is 7 + the backend filter = 8.

### inspector/animElementInspector.test.tsx (18 -> 12)
- Delete "fetches, renders Common + the Spin section, and reports the header" (renders = visual). Move its one real assertion (`onHeaderChange("Spin0", "Simple spin")`) into "locks the spin-axis x/y/z boxes unless Cartesian is selected", which mounts the same SimpleSpin detail.
- Delete "commits a discrete toggle (Enabled) via setAnimElementProp" (forwarding; the same click is driven in "closes only when a write reports the element gone").
- Delete "renders the Common timing fields as time strings (TimeField) seeded from detail" (visual; start/duration derivation is covered by anim/useAnimTimingDrag.test.ts "shows start and duration from the committed pair while idle").
- Delete "keeps a negative relative start when the duration is edited" (covered by anim/useAnimTimingDrag.test.ts "a duration drag keeps the start (a legacy negative one too) and floors at zero" and "a release without a drag start commits against the committed pair"; the service payload shape stays pinned by "a Start drag previews each frame and commits once from the pre-drag span").
- Delete "lists every candidate, disabling the ones that cannot be chosen" (covered by anim/animElementForm.test.ts "lists usable candidates plainly and disables the rest with the reason in the label").
- Delete "shows a reference that no longer exists as such, and (absolute) repairs it" (option shape covered by anim/animElementForm.test.ts "represents a reference that no longer exists as a selected, disabled entry"; the repair write is forwarding of `timeRefName: ""`).
- Survive (12): "calls onGone when the element is already deleted", "re-seeds the form on element switch even with a prior uncommitted edit (no stuck Loading)", "switches to the Generic tab and lists the element's full property set", "multi-selects target renderers via a checklist that commits a joined rend string", "subscribes to scene-tree renderer/object/camera changes so target lists refetch", "locks the spin-axis x/y/z boxes unless Cartesian is selected", "a Start drag previews each frame and commits once from the pre-drag span", "explains a refused Relative-to write under the field, without an alert or closing", "keeps the element, restores the field and alerts when a name write is refused", "re-mirrors Start after a refused timing commit and alerts", "closes only when a write reports the element gone", "a legacy negative start survives an interaction that changes nothing, and is stated".

### inspector/anim/animElementForm.test.ts (8 -> 6)
- Fold "names each cardinal axis" + "falls back to cartesian for anything else" -> 1.
- Fold the two `legacyStartNote` tests -> 1.

### inspector/rows/textRow.test.tsx (2 -> 1)
- Fold "re-seeds its draft when the committed value changes" into "does not write the previous text back after an external rename" (same rerender; assert the input value before the blur).

### inspector/rows/inspectorRowHelpers.test.tsx (6 -> 2)
- Delete "commits a transformed value to two targets via onSetMany" (same keys, same 0.5 -> 60 % -> 0.4, same expected array as schema/cartoonRendererSection.test.tsx "shows the inverted basw percentage for Arrow height and commits it back (both head+tail)").
- Delete "falls back to onSet for a single target" and "shows the inverted percentage and commits the stored value back" (covered by schema/cartoonRendererSection.test.tsx "commits the single sheethead.basw via onSet (not onSetMany)").
- Delete "renders disabled when told" (forwarding of `disabled`).
- Survive: the two pure `writeMany` tests (1 target -> onSet, 2 targets -> onSetMany array).

### inspector/schema/objectCommonSection.test.tsx (3 -> 1)
- Fold "renders Name / Visible / Locked / Linked rows; no Selection without sel" and "marks Linked (src) read-only" into one test: Linked is read-only, no Selection row without `sel`.
- Delete "shows the object-common page (Basic settings, no placeholder) when isObject" (covered by schema/densityMapObjectSection.test.tsx "leaves an object class with no page on the common page alone", same `MolCoord` + `isObject` mount).

### inspector/schema/nuclRendererSection.test.tsx (3 -> 2)
- Fold "shows base_thick as a percentage of base_size" into "commits base_thick back as an absolute value (pct * size / 100)". Keep "rescales base_thick with base_size so its percentage stays put".

### inspector/schema/isosurfRendererSection.test.tsx (5 -> 3)
- Delete "writes drawmode and gates Line/Point size by mode": the write and the fill-disabled half are in snapshot `isosurf / default` ("Drawing mode -> set drawmode:enum="line"", "Line/Point size ... {resettable,disabled}"); the line-enabled half becomes the `isosurf / drawmode-line` variant.
- Delete "shows the resolved map kind as static text with no control" (same `readonlyText` row kind and label map as schema/densityMapObjectSection.test.tsx "shows what auto resolved to as static text").
- Survive: "falls back to the raw region_mode when the resolved prop is absent", "writes cap_mode as raw enum ids in Auto / On / Off order", "drops the Map kind row when nothing resolved".
- Note: `cap_mode` and `map_type_resolved` are missing from the captured fixture JSON, so the snapshot does not see "Seal boundary" or "Map kind" at all (see Gaps). Until the fixture is re-captured these tests are the only pins.

### inspector/schema/dsurfaceRendererSection.test.tsx (1 -> 0, DELETE after the variant exists)
- "enables the Line/Point size row in line / point draw modes" -> `dsurface / drawmode-line` fixture variant. Do not delete before the variant is in the snapshot.

### inspector/schema/molsurfRendererSection.test.tsx (4 -> 2)
- Delete "does not surface a coloring-mode row even though colormode is in the entries" (covered by rendererSectionParity `molsurf / default`: the captured molsurf list contains `colormode` and the snapshot's row list has no such row).
- Delete "writes drawmode and gates Line/Point size by mode" (write + disabled half in `molsurf / default`; enabled half -> `molsurf / drawmode-line` variant).
- Survive: "commits the Selection mol target and keeps the current value selectable (no "(none)")", "hands the Selection picker the molecule, so it can count matched atoms".

### inspector/schema/contourRendererSection.test.tsx (7 -> 6)
- Fold "derives the Center-update display from the boolean pair (drag)" into "writes the autoupdate/dragupdate pair in one step for each Center-update choice" (the latter already asserts the `auto` read; mount once more with the drag pair inside it or start from the drag state).

### inspector/schema/rendererCommonSection.test.tsx (6 -> 3)
- Delete "never offers reset for name even when it has a non-default value" (covered by propModel.test.ts "excludes never-reset keys (name / sel) even when modified", genericTab.test.tsx "never offers a reset for name...", and every parity snapshot: `Name [text]` has no `resettable` flag although the captured entry has `hasdefault: true`).
- Delete "surfaces the default value via the reset button (no inline label)" (aria-label text = visual; formatting covered by propModel.test.ts formatDefaultLabel).
- Delete "suppresses the Edge lines block for the line-only renderers" (covered by rendererSectionParity `simple / default`, `trace / default`, `contour / default`: no "Edge lines" section, while the captured lists contain egtype).
- Survive: "marks a non-default property modified and resets it on the reset button", "commits a selection as object<MolSelection>", "enables Width and Color when the edge type is not "none"".

### inspector/schema/sceneRenderingSection.test.tsx (19 -> 12)
- Fold "renders Enabled + Preset only; the tuning knobs have no rows" + "renders the Quality dropdown only; method / jitter / threshold have no rows" -> 1 (AO and AA are preset-only).
- Fold "keeps the Enabled toggle active while AO is off" into "disables the AO Preset while AO is off; the AA Quality stays enabled".
- Delete "every AO preset keeps aoHalfRes on" (asserts a constant; the behaviour is in "a scene with Medium values but half-res off reads Custom").
- Delete "AA Quality reads "standard" on defaults and applies a step as one multi-write" and "AA Quality reads Custom when SMAA is picked in the Method row" (same `QualityPresetRow` path as the two AO tests with another axis; the AA axis data stays covered by "every step of an axis writes the same key set" and "the default steps match the C++ defaults").
- Delete "renders the background Color row" (visual).
- Delete "shows the four scene sections (no placeholder) for the Scene typeLabel" (covered by "resolves the scene typeLabel "Scene" to the curated sections"; PropertiesTab on `rendererType="Scene"` is mounted by propertiesTabSceneName.test.tsx).
- Survive (12): registry titles; AO/AA rows (folded); key-set invariant; default steps; epsilon compare; half-res-off reads Custom; aoSlices outside the patch; AO apply as one multi-write; AO Custom offered only then; AO disabled / AA enabled (folded); the two colour-proofing tests.

### inspector/schema/densityMapObjectSection.test.tsx (6 -> 5)
- Delete "registers under the object class name" (passed through by "follows Basic settings with a Density map section").

### inspector/schema/atomIntrRendererSection.test.tsx (5 -> 4)
- Fold "shows blank cells for unused (negative) segments and the value otherwise" into "commits an edited stipple cell as a parsed number, blank as -1" (assert the six cell values before typing).

### inspector/schema/ribbonRendererSection.test.tsx (2 -> 1)
- Delete "shows the inverted basw percentage for Head arrow height and commits it back": the row is built by `schema/shared/junction.ts` for both ribbon and cartoon; covered by schema/cartoonRendererSection.test.tsx "commits the single sheethead.basw via onSet (not onSetMany)".
- Survive: "enables Sharpness only for roundsquare / fancy1" (ribbon's own `SHARP_TYPES` gate; all ribbon snapshots show it disabled only).

### MERGE: propertiesTabDispatch.test.tsx (new, 4 tests, replaces 3 files)
- rendGroupInspector.test.tsx (1) + schema/simpleRendererSection.test.tsx (1) + propertiesTabSceneName.test.tsx (2). All four mount `PropertiesTab` with a hand-made entry list and ask which page shows; three copies of the `entry()` / `labels()` / `accordionTitles()` helpers collapse into one. No test is dropped.

### coloring/PaintSelCell.test.tsx (7 -> 6)
- Fold "does not commit on keystroke (draft-only)" into "commits + pushes history when the input blurs with a change" (assert not-called between typing and blur).

### coloring/useRendererColoringState.{test,burst,race}.test.tsx (7 -> 4, 3 files -> 1)
- Merge the two burst tests into `useRendererColoringState.test.tsx`; replace the three hand-rolled `mountHook` copies with `makeRenderHook` from testHarness.
- Delete "fetches state on mount via getRendererColoringState" (forwarding; every other test passes through the mount fetch).
- Delete "removes the listener on unmount" (covered by hooks/cuemol/useCueMolEventListener.test.ts "removes the listener on unmount with the resolved cbid").
- Delete the race test "a stale fetch for the OLD rendId resolving LAST must not overwrite the NEW selection" (covered by hooks/cuemol/useLiveFetch.test.tsx "drops a fetch that resolves after a newer one started"; the hook has no token logic of its own any more). UNSURE: it is a past-bug pin; if kept, move it into the merged file (then 5 tests).
- Survive: "subscribes with SEM_OBJECT|SEM_RENDERER|SEM_SCENE source mask scoped to the scene", "refetches on Elepot renderer-level and coloring PROPCHG" (11-name whitelist table), "refetches on a coloring event that arrives behind an unrelated one", "does not refetch for a burst of unrelated events alone".

### coloring/colorPaneMultiGradWire.test.tsx (9 -> 6)
- Delete "routes multigrad colormode to the MultiGradSection deck" (passed through by Add / Preset / optimistic tests, which need the deck).
- Delete "Color map selector change fires setMultiGradColorMap" (forwarding `{sceneId, rendId, mapName}`).
- Delete "a sparse map floors the bin width instead of splitting further" (floor math covered by h3-kit/gradient/gradientGeometry.test.ts "floor 2: keeps ~10 samples per bin, excluding the dominant peak" and "a sparse map gets a much coarser floor than a dense one"). UNSURE: it is the only test that the pane passes `mapVoxelCount` / `mapPeakCount` into the floor; if that wiring matters, keep it.
- Survive: "map renderer dropdown offers only Multi-gradient and fires the switch", "Add commits an inserted node with the Add label", "Preset Rainbow commits the UXP rainbow nodes over the map range", "mutations apply optimistically before the service round-trip", "zoom-out widens the histogram request beyond the stop range", "with no stops the fit domain falls back to the central-95% range".

### coloring/colorPaneWire.test.tsx (21 -> 18)
- Delete "Solid deck default-color commit fires setRendererDefaultColor" (forwarding of the committed colour).
- Fold "Paint Cut deletes in the worker and writes the rows out" into "Paint Copy reads the row then writes it to the OS clipboard" as an `it.each` (copy / cut): same handler shape, two service names.
- Delete "paste reaches pastePaintEntries with the selected row and clipboard rows" in the clipboard-scope block (covered by "Paint Paste with no row selected appends (idx null)", which already drives `scope.paste()`, and "Paint Paste is gated on the OS clipboard and passes the selected row as idx").
- "Paint Delete all fires clearPaintEntries and is absent from the toolbar": drop the toolbar-absence assertion (visual), keep the call and the disabled-when-empty assertion.
- Everything else survives: CPK `col_C` mapping, Brightness x100 scale, Bfac silent reject (no h3-kit test covers `RejectNumberInput`), Add defaults, paste gating, multi-row delete, edit-on-double-click + Escape, Move gating, Shift range, drag reorder, modifier-mousedown default, colour-cell merge of selStr, coloring-mode -> coloringId, scope registration, scope copy/cut `it.each`.

### density/densityMapPaneWire.test.tsx (7 -> 3)
- Delete "color commit fires setMapRendererProp with propName color" and ""Solid color" menu in multigrad mode fires colormode=solid" (same `setMapRendererProp` path with another propName; the payload shape incl. the three undefined write opts is pinned once by the use_abslevel test).
- Delete ""Redraw" button fires redrawMapCenter with sceneId/rendId/viewId" (forwarding; ServiceMap types the payload).
- Delete "the mode menu offers no multi-gradient entry" (absence of a menu label; visual).
- Survive: ""Use absolute contour level" menu fires setMapRendererProp use_abslevel=true", "no-op guard: picking the already-active level mode fires no service", "the swatch is disabled outside solid colormode and never embeds a gradient editor".

### density/symmetryPaneWire.test.tsx (5 -> 3)
- Fold "Symm mol "50 A" item fires showSymmRenderer with extent 50" into "Symm mol "Unit cell" item fires showSymmRenderer with extent "unitcell"" (one test, both menu items: number vs the `'unitcell'` literal).
- Delete ""Unit cell" button fires showUnitCellRenderer with sceneId/objId" (forwarding). The header comment of densityMapPaneWire.test.tsx cites this test as the owner of that wire; update the comment.
- Survive: the folded extent test and the two gating tests.

### animation/useAnimTimeline.test.ts (4 -> 2)
- Delete "fetches the timeline on mount and exposes it" (forwarding).
- Fold "subscribes to SEM_ANIM scoped to the active scene" + "also subscribes to SEM_CAMERA|SEM_SCENE (start-camera list sync)" -> 1.
- Survive: the folded subscription test, "does not fetch and stays null when no scene is active".

### animation/useAnimTransport.test.ts (9 -> 5)
- Delete "play() routes to animPlay with the active scene + view" and "stop() and setLoop() route to their services" (forwarding).
- Delete "seek() routes to animGoTime with the ms target and reflects the snapshot" and "exposes baseMgr until an op supersedes it": both are the first two steps of "lets a refetched baseMgr supersede an earlier op's reply" (base -> op reply -> newer base). Add the initial-base assertion to that test.
- Survive: "is inert (canControl=false) without an active view", "lets a refetched baseMgr supersede an earlier op's reply", "takes the elapsed time from the worker's pushes, asking for nothing", "ignores progress for another scene", "reports a refused play / seek through onError and keeps the manager state".

### animation/useAnimEdit.test.ts (6 -> 4)
- Delete "addElement routes to animAddElement with type + insertIndex + the active view" and "remove / move / setElementTime route to their services" (forwarding).
- Survive: "hands the post-add manager snapshot to onMgrState (start-camera seeding)", "is inert without an active scene", "reports a refused edit through onError and resolves false", "still adopts the manager snapshot a refused add carries (start-camera seeding ran)".

### animation/animationPanel.test.tsx (28 -> 18)
- Delete "shows an empty hint (and the edit toolbar) when the scene has no animation" (visual).
- Delete "renders one strip per element positioned by absStart/absEnd * pxPerMs" (position math is asserted in "holds the dropped span across an unrelated refetch and hands over when the edit shows": 100px / 50px; the type class is visual).
- Delete "disables the playback buttons when canControl is false" (visual; the guard is useAnimTransport.test.ts "is inert (canControl=false) without an active view" and this file's "does not scrub when there is no active view").
- Delete "clicking play/pause calls togglePlay" and "commits the picked camera name via setStartCam" (forwarding to a mocked hook).
- Fold "offers (none) plus every scene camera, selecting the manager's startcam" + "falls back to (none) when the stored startcam no longer exists (UXP parity)" -> 1.
- Fold "selects the following element after a delete so the button stays live", "falls back to the preceding element when the last one is deleted", "clears the selection when the only element is deleted" -> 1 `it.each` with three rows (three branches of one rule).
- Delete "seeks once to a typed time on Enter" (seek-once is pinned by "previews the playhead locally while dragging and seeks once on release"; typed entry is owned by h3-kit/form/timeFieldInteraction.test.tsx; overlap to confirm with the form-kit auditor).
- Delete "is disabled without an active view" (current-time field; visual, and "says why the chain does not resolve and refuses playback until it does" asserts the same `is-disabled` state).
- Survive (18): ruler one-seek; no scrub without view; startcam options+fallback (folded); startcam usable without a view; released span on rejected write; delete-selection table; Move down; Add menu after the selection; 4 inspector-wiring tests; time-field drag preview; abandoned drag; held span across refetch; unresolved/clamped strip; chain-unresolved refusal; error alert one at a time.

## 3. Cross-file duplicates

| contract | pinned in | owner |
|---|---|---|
| basw inversion written to 2 targets via onSetMany | rows/inspectorRowHelpers "commits a transformed value to two targets via onSetMany"; schema/cartoonRendererSection "shows the inverted basw percentage ... (both head+tail)" | cartoonRendererSection (runs the real `junction.ts` transform) |
| basw inversion written to 1 target via onSet | rows/inspectorRowHelpers (2 tests); schema/cartoonRendererSection "commits the single sheethead.basw via onSet"; schema/ribbonRendererSection "shows the inverted basw percentage for Head arrow height..." | cartoonRendererSection |
| `name` is never resettable | propModel (2 tests), genericTab "never offers a reset for name...", schema/rendererCommonSection "never offers reset for name...", every parity snapshot | propModel for the rule, genericTab for the Generic-tab regression |
| Line/Point size gated on `drawmode` | isosurf, molsurf, dsurface section tests + 3 parity snapshots (disabled half) | parity snapshot (add the 3 `drawmode-line` variants) |
| object class without a page shows the common page only | schema/objectCommonSection "shows the object-common page ... when isObject"; schema/densityMapObjectSection "leaves an object class with no page on the common page alone" | densityMapObjectSection |
| Scene page section list | schema/sceneRenderingSection "resolves the scene typeLabel..." and "shows the four scene sections..."; propertiesTabSceneFlat | sceneRenderingSection registry test |
| time-reference option list (disabled reasons, missing entry) | anim/animElementForm (2 tests); animElementInspector "lists every candidate..." and "shows a reference that no longer exists..." | animElementForm |
| timing preview / commit / negative start | anim/useAnimTimingDrag (4 tests); animElementInspector (4 tests); worker/server/services/anim/animDetailService.test.ts "realtime timing" block (worker side) | useAnimTimingDrag for the pair math, one animElementInspector drag test for the payload shape |
| stale-fetch token guard | coloring/useRendererColoringState.race; hooks/cuemol/useLiveFetch "drops a fetch that resolves after a newer one started" | useLiveFetch |
| pre-debounce filter | coloring/useRendererColoringState.burst; hooks/cuemol/useLiveFetch "a listener filter runs before the debounce..."; hooks/cuemol/useCueMolEventListener "filtered events are discarded without consuming the debounce window" | generic hooks own the mechanism; the coloring burst test stays as the pin that this hook passes its whitelist as the pre-debounce filter |
| listener removed on unmount | coloring/useRendererColoringState "removes the listener on unmount"; hooks/cuemol/useCueMolEventListener "removes the listener on unmount with the resolved cbid" | useCueMolEventListener |
| histogram bin-width floor | coloring/colorPaneMultiGradWire "a sparse map floors the bin width..."; h3-kit/gradient/gradientGeometry floor tests | gradientGeometry |
| paste via clipboard scope | coloring/colorPaneWire "Paint Paste with no row selected appends (idx null)" and "paste reaches pastePaintEntries with the selected row and clipboard rows" | the first |
| `showUnitCellRenderer` wire | density/symmetryPaneWire; referenced as owner by density/densityMapPaneWire header | neither (forwarding); fix the comment |
| h3-kit overlaps (for the form-kit auditor) | genericObjectEditors parseVector/formatVector (no h3-kit test exists); colorPaneWire Bfac reject (`RejectNumberInput` has no own test); animationPanel / animElementInspector typed TimeField entry vs h3-kit/form/timeFieldInteraction.test.tsx | h3-kit/form should own all three |

## 4. Gaps

1. The parity fixture is stale. `inspector/__fixtures__/rendererProps.json` has no `cap_mode` and no `map_type_resolved` on isosurf/contour/gpu_mapmesh and no `clip_cap_mode` on ballstick (checked by key). The snapshot therefore never shows "Seal boundary", "Map kind" or ballstick's clip-cap rows, although its header claims every page is frozen. Re-capture, then the isosurf `cap_mode` test can go too.
2. Several enabled rows record `-> (nothing)` in the snapshot (all "Arrow height" % rows, nucl "Base thick", cartoon "Width smooth" when enabled, "Opacity"): the captured value sits at the row's max, so the single right-step is clamped and the write is never observed. Stepping left when at max would make the snapshot pin those writes.
3. `coloring/useMultiGradState.ts` `shouldRefetchMultiGrad` (exported, pure whitelist: `multi_grad*`, `colormode`, `color_mapname`, `coloring`, `coloring.*`, undefined propname) has no test. It is the same kind of whitelist whose omission caused the Elepot regression pinned in useRendererColoringState.test.tsx.
4. Scene quality presets vs C++ defaults: "the default steps match the C++ defaults (a fresh scene is not Custom)" uses defaults hand-copied into the test (`aoRadius: 10`, `aoSteps: 8`, ...). No `worker/integration/*.itest.ts` reads a fresh scene's values (grep for aoRadius/aoSteps/aaJitterLevel: none). A changed C++ default silently makes every new scene read "Custom". One itest row would own it.
5. `density/useDensityMapPanel.ts` and `density/useLevelHistogram.ts` have no test; densityMapPaneWire's header says the realtime drag path "is covered by the realtime-drag hook tests", but no test in the area drives the Level / Extent drag through `setMapRendererProp` with `mode` / `originalValue` / `originalWasDefault` (the only pinned payload has all three undefined).
6. `inspector/ActionStepInspector.tsx` (162 lines) and `inspector/MolStructInspector.tsx` (197 lines) have no test at all. MolStructInspector parses a part key and calls `getMolStructInfo` with a stale-prone async fetch; whether it needs a guard test was not verified.

## 5. Shared boilerplate

- `entry()` factory, `rowByLabel()`, `selectValue()`, `dragArrow()`, `accordionTitles()` and the same three `vi.mock` blocks (`useCueMol`, `CueColorField`, `MolSelList`) are re-declared in about 20 inspector files (every `schema/*.test.tsx`, rendGroupInspector, propertiesTabScene*, SchemaSection, rows/*). Roughly 25-40 lines per file, 500+ lines in total. Put the DOM helpers and `entry()` next to `mountTree` / `pressStepArrow` in `src/renderer/__test__/helpers/testHarness.tsx`; the mocks can be factories in the same style as the existing `__test__/helpers/paneEnv` (`mockCueMolModule()`).
- `typeInto` / `setInputValue` (native value setter + `input` event) is re-declared in genericTab, atomIntr, rendererSectionParity, animElementInspector (twice inline), animationPanel (inline), colorPaneWire, PaintSelCell. One export from testHarness.
- The ColorPane wire files (colorPaneWire, colorPaneMolFancWire, colorPaneMultiGradWire) each repeat ~60 lines of `vi.mock` seams plus a `makeCm` / `mountWith` pair; densityMapPaneWire and symmetryPaneWire repeat the first five mocks. A `makePaneCm(routes)` helper beside `paneEnv` (route table of service name -> reply, default `{ ok: true }`) plus a shared `mutationCalls(cm, reads)` would remove ~200 lines.
- `useRendererColoringState.*` hand-roll `mountHook` + `flush` three times (about 50 lines each) where `makeRenderHook` / `flushPromises` from testHarness already do this (used by animation/*.test.ts).

## 6. Totals

| area | files now | files after | tests now | tests after | lines now | lines after (rough) |
|---|---|---|---|---|---|---|
| inspector | 34 | 30 | 182 | 117 (+2 moved to h3-kit/form) | 5,818 | ~4,000 |
| coloring | 8 | 6 | 52 | 42 | 2,319 | ~1,850 |
| density | 3 | 3 | 14 | 8 | 582 | ~380 |
| animation | 5 | 5 | 50 | 32 | 1,102 | ~780 |
| total | 50 | 44 | 298 | 199 | 9,821 | ~7,000 (about 6,400 with the helper extraction of section 5) |

The 3,059-line parity snapshot is not counted; it grows by three entries.

## Unsure

- `useRendererColoringState.race.test.tsx`: deleted on the grounds that useLiveFetch owns and pins the guard. It is a documented past bug; keeping it costs one test once the harness is shared.
- `colorPaneMultiGradWire` "a sparse map floors the bin width...": the math is owned elsewhere, but this is the only test that the pane hands the voxel counts to the floor. The test's own comment is muddled about what it proves.
- `propertiesTabSceneFlat.test.tsx`: judged visual. If "Scene sections never collapse" is treated as a behaviour decision rather than a look, keep the first test.
- `genericTab` "builds every editor from the form-kit catalog": judged visual (class names), but it is also the only place the string / real / boolean / enum -> editor dispatch of the Generic tab is asserted.
- `animationPanel` "marks an unresolved strip and draws a negative span clamped to the axis": kept, although half of its assertions are class names; the clamp-to-axis and the `title` carrying the resolve error looked like real rules.
- Moving the drawmode / other one-line gates into parity fixture variants trades readable tests for snapshot entries. The count barely changes for cartoon / anisou / ribbon gates, so those were left as tests; only the three identical drawmode gates are moved.
- Whether `invokeService` payloads are fully type-checked at these call sites (the tests pass `cm as never`) was taken from the project's ServiceMap convention, not verified per call.
