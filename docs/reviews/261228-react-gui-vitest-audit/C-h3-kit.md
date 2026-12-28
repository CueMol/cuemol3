# Audit C: `renderer/h3-kit/` (UI component kit)

Scope: 31 test files, 344 tests (counted by reading; an `it.each` counts as 1), 5,724 lines.
Nothing was run or edited. All paths are relative to `src/`.

Verdict in one line: the interaction suites (TimeField, DragNumericField, GradientStopBar,
useListKeyNav) are mostly real state-machine contracts and shrink only a little; the bulk of
the removable volume is (a) same-formula value repeats in the pure-math files, (b) class-name /
DOM-structure tests of the catalog, (c) setter/echo tests.

## 1. Per-file table

| file | now | after | action | reason |
|---|---|---|---|---|
| renderer/h3-kit/gradient/gradientGeometry.test.ts | 41 | 28 | FOLD + TRIM | same-path-repeat in `minHistogramBinWidth` / `histogramBarFraction`; constants test; degenerate cases split one per test |
| renderer/h3-kit/form/timeFieldInteraction.test.tsx | 40 | 35 | TRIM + FOLD | 3 cases covered by a sibling (unmount cancel is centralised in `useTimeRun`), 1 visual, 1 fold |
| renderer/h3-kit/form/DragNumericField.test.tsx | 35 | 29 | TRIM + FOLD | subsumed edit/arrow cases, pointer-lock pair -> `it.each`, 2 visual fill-bar cases |
| renderer/h3-kit/selection/selectionExpr.test.ts | 29 | 18 | FOLD | one rule spread over several tests (tokenising, `canApplyBinary`, `applyBinary`) |
| renderer/h3-kit/form/TimeField/timeMath.test.ts | 23 | 20 | FOLD | already table-style; 3 `parseTimeInput` cases repeat a path |
| renderer/h3-kit/gradient/gradientStopBar.test.tsx | 17 | 14 | TRIM + FOLD | 1 visual, 2 folds into the test that needs them as a precondition |
| renderer/h3-kit/form/formKit.test.tsx | 15 | 2 | TRIM + FOLD | visual (canonical class names, DOM order); keep one no-inline-sizing guard + one "controls report values" test |
| renderer/h3-kit/list/useListKeyNav.test.ts | 13 | 12 | FOLD | minimal already; two pass-through tests are one rule |
| renderer/h3-kit/MolSelList/MolSelList.test.tsx | 12 | 8 | TRIM + FOLD | forwarding / controlled-echo / visual |
| renderer/h3-kit/selection/selBuilderReducer.test.ts | 12 | 8 | TRIM + FOLD | setter actions, type-guaranteed absence checks |
| renderer/h3-kit/selection/SelectionBuilder.test.tsx | 11 | 8 | TRIM | 2 visual, 1 covered-by |
| renderer/h3-kit/MolSelList/selHistory.test.ts | 11 | 7 | FOLD + TRIM | three tolerant-read cases are one fallback; round-trip and clear covered by siblings |
| renderer/h3-kit/form/numericMath.test.ts | 11 | 7 | FOLD | same-path-repeat inside each helper |
| renderer/h3-kit/colorpicker/ColorPicker.test.tsx | 9 | 7 | TRIM | 2 visual |
| renderer/h3-kit/colorpicker/colorMath.test.ts | 8 | 8 | KEEP | one test per rule already (sextants, greys, wrap, pad, clamp, hsb string) |
| renderer/h3-kit/form/NumericField.test.tsx | 7 | 3 | TRIM + FOLD | 2 visual/echo, 2 folds |
| renderer/h3-kit/form/__bounds.test.tsx | 6 | 3 | TRIM (+ move 1) | 2 duplicated in NumericField.test.tsx; the DragNumericField case folds into DragNumericField.test.tsx |
| renderer/h3-kit/primitives/useDarkPortalClass.test.tsx | 6 | 3 | TRIM + FOLD | 1 cannot-fail, 1 getter, 1 fold |
| renderer/h3-kit/form/SliderField.value.test.tsx | 5 | 4 | TRIM, and receives SliderField.test.tsx | 1 echo case covered by the float-noise case |
| renderer/h3-kit/form/SliderField.test.tsx | 1 | 1 | MERGE into SliderField.value.test.tsx (rename result `SliderField.test.tsx`) | same component, same boilerplate; two files for 5 tests |
| renderer/h3-kit/MolSelList/CountTag.test.tsx | 5 | 2 | FOLD + TRIM | abbreviation thresholds are one table; warning intent is visual |
| renderer/h3-kit/gradient/levelHistogram.test.tsx | 4 | 3 | TRIM (move 1 out) | the `getMapHistogram` case is a worker-service test living in the UI kit; move it, do not delete it |
| renderer/h3-kit/primitives/appIcon.test.tsx | 4 | 0 | DELETE | visual (svg present, px per size token, `currentColor`); icon keys are type-guaranteed |
| renderer/h3-kit/list/listboxTree.test.tsx | 3 | 3 | KEEP | caret-slot logic and expand/collapse callbacks with node path; one test per rule |
| renderer/h3-kit/form/TextAreaField.test.tsx | 3 | 3 | KEEP | IME / submit-key rules, shipped broken once |
| renderer/h3-kit/form/ComboBoxField.test.tsx | 3 | 2 | TRIM | "no native datalist" is a structural negative (visual / cannot regress without a rewrite) |
| renderer/h3-kit/list/listKit.test.tsx | 3 | 0 | DELETE | visual (class names, `is-selected`), plain `onClick` forwarding |
| renderer/h3-kit/primitives/disclosureCaret.test.tsx | 3 | 0 | DELETE | covered-by listboxTree.test.tsx: "replaces the Blueprint caret with a kit caret slot on every row" (asserts `data-expanded` true / false / absent-for-leaf through the real caret) |
| renderer/h3-kit/colorpicker/cueColorField.test.tsx | 2 | 1 | TRIM | provider -> props case is forwarding |
| renderer/h3-kit/primitives/tooltipFocus.test.tsx | 1 | 1 | KEEP | regression pin (`openOnTargetFocus: false`); optionally drop `compact` / `placement` from the matcher (visual defaults) |
| renderer/h3-kit/markdown/MarkdownBlock.test.tsx | 1 | 1 | KEEP | raw HTML never becomes markup (security) |

## 2. Details for files with action != KEEP

### gradient/gradientGeometry.test.ts (41 -> 28)
- `valueToX / xToValue` 3 -> 2: fold "degenerate domain maps to mid-lane" into "maps value linearly into the lane and clamps" (the xToValue test already carries its own degenerate row).
- `hitTestStop` 3 -> 2: fold "returns -1 outside tolerance" into "returns the nearest stop within tolerance"; keep "prefers the closer stop when two are within tolerance".
- `interpolateHexAt` 3 -> 2: fold "empty stop list yields black, single stop its own color" into "clamps outside the stop range" (one "no bracketing pair" test); keep "blends linearly".
- `gradientCssStops` 3 -> 2: fold "empty stops render solid black" + "single stop renders solid color" into one degenerate test; keep "positions stops by percentage".
- `keepRatioRescale` 6 -> 5: fold "vetoes an endpoint move that collapses the span" into "vetoes each of the four 0.001-spacing conditions" (same veto rule). Keep middle / min-endpoint / max-endpoint (three distinct branches of the UXP port) and "single stop just moves".
- `moveStopFree` 3: keep all.
- `unionDomain / zoomDomain` 2: keep.
- `histogram bin grid` 5 -> 4: delete "pan invariance: overlapping windows share identical bin edges" -- covered-by "alignedBinRange snaps bounds onto bin-width multiples" (if min is a multiple of the width for every window, edges coincide; the test re-derives that with two more values).
- `minHistogramBinWidth` 7 -> 4: keep "floor 1", "floor 2: keeps ~10 samples per bin, excluding the dominant peak", "floor 3: an 8-bit map is bounded by its value lattice" (fold "floor 3: continuous storage (0 or null) leaves the floor alone" into it), "falls back gracefully when statistics are unavailable". Delete "the dominant peak does not inflate the sample estimate" and "a sparse map gets a much coarser floor than a dense one" (same-path-repeat of floor 2 with other numbers; the floor-2 test already computes with `voxelCount - peakCount`).
- `histogramBarFraction` 5 -> 2: keep "normalizes log(1+n) against the given max" (add the `1e9 -> 1` clamp row from "is monotonic and never exceeds 1") and "degenerate inputs yield no bar". Delete "keeps small bins visible against a huge dominant bin" (same formula, loose thresholds, and its last assertion compares two test constants: cannot-fail), "is monotonic..." (monotonicity of `log1p` is not a rule of this code; clamp row moved), "handles fractional counts from rebinning" (same-path-repeat).
- `constants` 1 -> 0: delete "pins the drag thresholds" (constants compared with literals). The values that matter are held by gradientStopBar.test.tsx: "dragging below the lane arms deletion and commits it" (41 px) and "bare click on a marker selects without committing".

### form/timeFieldInteraction.test.tsx (40 -> 35)
Go:
- "shows an hours segment from one hour on" -- covered-by timeMath.test.ts "shows hours from exactly one hour on" plus this file's "keeps the active segment by unit when the hours segment appears" (asserts `1:00:59.000`).
- "non-realtime: no announcement, still one release" -- covered-by "scrubs the segment under the pointer by its unit" (3 non-realtime drags, `onRelease` x3) and the `realtime=false` row of "losing pointer lock (Esc) abandons the drag" (`onDragStart` x0). If wanted, add `expect(onDragStart).not.toHaveBeenCalled()` to "scrubs".
- "unmounting mid-press cancels the run" -- covered-by "unmounting mid-drag cancels the run": the unmount cancel lives once in `TimeField/useTimeRun.ts`, not per gesture.
- "disables the down button at min and the up button at max" -- visual affordance; the clamp itself is held by timeMath "stepValue moves one segment, keeps the others, and clamps".
Fold:
- "a pending digit buffer is released by a segment move" + "...released when focus leaves the field" -> one test with two mounts (same rule: any exit from the buffer releases once). Keep "Enter with a digit buffer pending only releases it" separate (extra rule: the editor does not open).
Everything else stays: each remaining test is a different gesture (digits, key hold, Esc, wheel, stepper, editor, drag) wiring `begin/update/end/cancel`, which is exactly what the undo stack depends on.

### form/DragNumericField.test.tsx (35 -> 29)
- Delete "calls onCommitNext after committing the edit with Enter": add the one `onCommitNext` assertion to "commits the typed value on Enter".
- Delete "steps by `step` on a quick arrow press and commits once": covered-by "auto-repeats while an arrow is held and commits once on release" (immediate step, no release before mouseup, exactly one release). Move its left-arrow press (2 lines) to the end of that test.
- Delete "steps out of edit mode when an arrow is pressed while editing": covered-by "steps relative to the typed draft when an arrow is pressed mid-edit" (same exit path, stricter).
- Fold "cancels (onDragCancel, not onRelease) on Esc / pointer-lock loss in realtime mode" + "cancels rather than commits on pointer-lock loss when realtime is off" into one `it.each([true, false])`, as timeFieldInteraction already does. Keep the regression comment.
- Delete "omits the fill bar when the range is not finite" and "hides the fill bar while text-editing" (visual). Keep "clamps the fill bar to 0%/100% for out-of-range values" (computed value).
- In "auto-repeats while an arrow is held...": drop `realtime: true` so it also holds the `__bounds` contract "announces an arrow press even when not realtime" (see section 3); carry that test's comment over.
- Keep the rest: drag-rate rules (range sweep, fixed rate, `pxPerStep`, play before threshold, `invertDrag`), Shift/Ctrl rules, the stray-mouseup and overshoot regressions, `focusEdit`, Tab routing, unmount cancel, disabled.

### selection/selectionExpr.test.ts (29 -> 18)
- `parseNameList` 7 -> 4: fold "joins trimmed comma tokens" + "drops empty tokens" + "returns empty string when no tokens remain" (tokenising); fold "does not quote pure-numeric tokens" + "passes through regex / quoted / null tokens unquoted" (the not-quoted set); keep "single-quotes alphabetic tokens..." and the `*` wildcard regression.
- `parseNumList` 4 -> 2: fold "keeps single numbers and ranges" + "strips internal whitespace in ranges" + "returns empty string..."; keep "preserves insertion codes".
- `buildTerm` 9 -> 8: delete "maps resn / name to their emitted keywords" (same path as the chain case, emit == key). Keep the rest, including the `*` chain regression and "returns null on incomplete input".
- `canApplyBinary` 3 -> 1: one rule ("set always; add / intersect / sub need a non-empty current").
- `applyBinary` 4 -> 1: one table test, four rows (each row is a distinct output shape).
- `applyUnary` 2: keep.

### form/TimeField/timeMath.test.ts (23 -> 20)
- `parseTimeInput` 7 -> 4: delete "accepts a plain timecode (same as parseTime)" (delegation; covered-by the parseTime block); fold "reads `m` as minutes and `ms` as milliseconds" into "accepts a unit-suffixed number"; fold "keeps the bare-number-is-seconds rule in the relative form" into "offsets from the current value with a leading + / -". Keep "may return a negative offset result (the caller clamps)" and "returns null for malformed input and unknown units".
- Everything else is already one table per rule.

### gradient/gradientStopBar.test.tsx (17 -> 14)
- Delete "renders one marker per stop and the min/max labels" (visual; every drag test indexes `markers[1]`).
- Fold "click-add on empty lane space uses the domain for the value" into "click on empty lane space inserts an interpolated stop" (run it with a domain wider than the stop range).
- Fold "stops outside the domain are not rendered" into "a hidden edge stop does not swallow lane-edge clicks" (the former is the precondition of the latter).
- Keep: bare click, move, keepRatio, delete, Esc abort, marker placement by domain, the four histogram gestures (incl. the fp-drift case), inert without `onDomainChange`, extra fields ride through.

### form/formKit.test.tsx (15 -> 2)
All but the two below assert canonical class names, DOM order or that a control renders: visual by the project policy (checked by eye and by `inspect-ui`).
- Survives (new, folded) "no catalog component carries inline sizing": mount Field, FieldSection, TextField, SelectField, FormButton/ButtonRow, TimeField (optionally Listbox/ListRow from listKit) in one tree and run `expectNoInlineSizing` once. This is the only automated guard of the "size comes from `_form-kit.css` only" rule on the kit side.
- Survives (folded) "controls report values, not events": TextField `onChange('xyz')`, SelectField `onChange('b')`, SwitchField / CheckboxField `onChange(true)`.
- Go: "Field emits canonical row/label/control classes", "Field inline adds the h3-form-inline modifier", "Field inline controlFirst puts the control before the label", "Field controlFirst is ignored without inline", "FieldGroup emits the group class...", "FieldSection emits the section class...", "FieldSection without a title renders no head", "NumericField emits .h3-form-numeric (+ slider by default)", "NumericField omits the slider when slider=false", "FormButton locks the canonical .h3-form-btn class..." (click part is forwarding), "TimeField emits .h3-form-time with one span per segment" (also duplicated by timeFieldInteraction "renders M:SS.mmm as three segments...").
- The `vi.mock('@cuemol/core/...')` lines are not needed here (nothing imports the wrappers).

### list/useListKeyNav.test.ts (13 -> 12)
- Fold "leaves system gestures alone (plain Cmd+arrow, Alt+arrow)" + "passes through keys it does not own, so callers keep theirs" into one "returns false for what it does not own".

### MolSelList/MolSelList.test.tsx (12 -> 8)
- Fold "invokes getSelDefs with the supplied sceneID on mount" + "forwards molID to getSelDefs" into one payload test (`{ sceneId }` without molId, `{ sceneId, molId }` with it).
- Delete "reflects selectedSel in the input and persists on blur" (controlled-prop echo), "fires onSelectedSelChange on each keystroke" (forwarding), "opens a popover holding the tabbed builder" (visual; covered-by "a builder op composes into selectedSel without committing or writing mol.sel", which opens the popover and uses a tab).
- Keep: builder op composes without commit, nested combobox keeps the popover open, danger intent on `ok:false`, no validation for `*`, Named pick commits once (regression), `currentSel` surfaces, `availHeightModifier`.
- Note: the two validation tests each sleep 600 ms of real time, and the Named-pick test 400 ms.

### selection/selBuilderReducer.test.ts (12 -> 8)
- Delete "defaults to the hierarchical keyword (no current / source owned here)" (absence of fields is type-guaranteed; the default is a constant; "INIT returns the initial draft" still compares against `initBuilderState()`).
- Delete "SET_FIELD merges a single field" and "SET_PICKED / SET_DISTANCE set their values" (setters).
- Fold "around / expand are enabled by default (distance pre-filled)" into "around / expand require a valid non-negative distance".
- Keep: `selectTerm` x3, SET_KEYWORD, RESET_DRAFT, INIT, "blocks everything on an empty current selection".

### selection/SelectionBuilder.test.tsx (11 -> 8)
- Delete "renders the four tabs and opens on Named" (visual; the three Named-tab tests click a Named item without selecting a tab, so "opens on Named" stays held).
- Delete "Term tab: composes space-separated syntax and Set makes it current": covered-by "Term tab: Enter applies the term only while current is empty" (same set path) and MolSelList.test.tsx "a builder op composes into selectedSel..." (clicks Set); the string shape is held by selectionExpr.
- Delete "lists the ready-made sources first in the keyword dropdown" (order of a constant table; visual).

### MolSelList/selHistory.test.ts (11 -> 7)
- Fold "returns [] when storage is empty" + "...holds invalid JSON" + "...is not an array" into one tolerant-read test.
- Delete "round-trips a pushed value" (covered-by "most recent push appears first (LRU)").
- Delete "clearHistory removes the storage entry" (covered: `beforeEach` relies on it; every test fails if it breaks).
- Keep: LRU order, dedup, skips empty / `*` / `none`, cap, `recordAppliedSel`, `recordIncrementalSel`.

### form/numericMath.test.ts (11 -> 7)
- `decimalsOf` 3 -> 2: fold "clamps a step > 1 to 0 decimals" into "derives decimal places from the step".
- `quantize` 3 -> 2: fold "rounds to integer for step 1" into "strips IEEE-754 drift to the step precision".
- `clampAndQuantize` 3 -> 1: one test ("clamps, then quantizes"); delete "quantizes an in-range value" (same path as `quantize`).
- `snapTo` 2: keep.

### colorpicker/ColorPicker.test.tsx (9 -> 7)
- Delete "marks the swatch disabled so the colour reads as inactive" (modifier class: visual).
- Delete "opens one popover defaulting to RGB sliders, and swaps body on segment switch" (visual structure; segment clicking stays held by "applies $molcol immediately when the Mol segment is chosen", initial-panel choice by the hsb and Named tests). If the RGB default matters, add one assertion to the `modes` test.

### form/NumericField.test.tsx (7 -> 3) and form/__bounds.test.tsx (6 -> 3)
NumericField.test.tsx:
- Delete "shows the current value" (echo) and "renders the slider by default and omits it when slider=false" (visual).
- Fold "lets the field go empty mid-edit instead of snapping back to the old digit" + "allows retyping a multi-digit value after clearing" into one (clear -> no `onChange`, stays empty -> retype -> `onChange(25)`); add the `'-'` row from `__bounds`.
- Fold "commits the latest typed value via onRelease on blur" + "...on Enter" into one test (two triggers).
- Keep "reverts the display to the current value when blurred while empty".
__bounds.test.tsx:
- Delete "passes an in-range value through untouched" (covered-by NumericField.test.tsx "allows retyping a multi-digit value after clearing").
- Delete "does not commit while the text is not yet a number" (duplicate of NumericField.test.tsx "lets the field go empty mid-edit..."; move the `'-'` row there).
- Fold "DragNumericField interaction announcements > announces an arrow press even when not realtime" into DragNumericField.test.tsx (see above).
- Keep "clamps a typed value %s" (2 rows) and both VectorField tests. Tighten "still commits a real edit" to the exact wire string (`'(1,7,3)'`) instead of `toContain('7')`. Suggested follow-up: move the clamp test into NumericField.test.tsx and rename the remainder `VectorField.test.tsx` (same file count).

### primitives/useDarkPortalClass.test.tsx (6 -> 3)
- Fold "reports an empty class in the light theme..." + "treats a document with no theme attribute as light".
- Delete "stops observing once unmounted" (cannot-fail: an unmounted container's text is `''` whether or not the observer was released).
- Delete "exposes the raw boolean for callers that are not styling a portal" (getter).
- Keep "reports the dark class when the document is already dark on mount" and "follows a theme change without a remount".

### form/SliderField.value.test.tsx (5 -> 4) + form/SliderField.test.tsx (merge)
- Delete "shows the step-quantized value" (2.5 at step 0.1 is an echo; covered-by "strips IEEE-754 float noise from the display").
- Move "steps the shown value on press and commits once on release" in; one file `SliderField.test.tsx` with 5 tests and one copy of the mount boilerplate.

### MolSelList/CountTag.test.tsx (5 -> 2)
- Fold "shows small counts verbatim, with no tooltip" + "abbreviates large counts so the badge stays ~4 characters" + "keeps the exact count reachable as a tooltip when abbreviated" into one table (9999, 10k, 123k, 1.2M, 12M + tooltip).
- Delete "marks an empty selection with the warning intent" (visual).
- Keep "renders nothing when the count is unavailable".

### gradient/levelHistogram.test.tsx (4 -> 3)
- Move "getMapHistogram > rebins the renderer's parent map into { histo, nmax, globalNmax }" to `renderer/worker/server/services/map/` (a new `histogram.test.ts`, node project). It is the only test of that service's result shape, so it must survive; it just does not belong to a jsdom UI-kit file (and it is the reason this file mocks `@cuemol/core`).
- Keep the three `LevelHistogramField` tests (preview/commit-once with the pre-drag value, Esc abort, click commit).

### primitives/appIcon.test.tsx (4 -> 0, DELETE)
"renders a Phosphor svg for a registered key" (render-only; key is a typed union), "maps size tokens to px" and "accepts an explicit px size" (constant table / visual), "inherits color via currentColor" (asserts the icon library's own default).

### form/ComboBoxField.test.tsx (3 -> 2)
- Delete "is a plain text input with no native datalist / list attribute" (structural negative).
- Keep "disables the chevron trigger when there are no options" and "opens only on chevron click and reports the picked option".

### list/listKit.test.tsx (3 -> 0, DELETE)
Class names, `is-selected` / `aria-selected`, `onClick` forwarding. If the inline-sizing guard is wanted for rows too, add `Listbox` / `ListRow` to the single catalog guard in formKit.test.tsx.

### primitives/disclosureCaret.test.tsx (3 -> 0, DELETE)
`data-expanded` true / false / absent-on-leaf is asserted through the real component by listboxTree.test.tsx "replaces the Blueprint caret with a kit caret slot on every row". The className pass-through and "no svg on a leaf" are visual.

### colorpicker/cueColorField.test.tsx (2 -> 1)
- Delete "forwards provider cm / sceneId and the modes allow-list" (forwarding).
- Keep "commits only on a completed change to a different value".

## 3. Cross-file duplicates

| contract | pinned in | owner |
|---|---|---|
| NumericField: unparseable text does not fire `onChange` | form/NumericField.test.tsx "lets the field go empty mid-edit..." and form/__bounds.test.tsx "does not commit while the text is not yet a number" | NumericField.test.tsx |
| NumericField: in-range typed value reaches `onChange` | NumericField.test.tsx "allows retyping..." and __bounds.test.tsx "passes an in-range value through untouched" | NumericField.test.tsx |
| NumericField slider presence | formKit.test.tsx (2 tests) and NumericField.test.tsx "renders the slider by default..." | neither (visual) |
| DragNumericField arrow press announces `onDragStart` | DragNumericField.test.tsx "auto-repeats while an arrow is held..." (realtime on) and __bounds.test.tsx "announces an arrow press even when not realtime" | DragNumericField.test.tsx, with realtime off |
| TimeField segment structure | formKit.test.tsx "TimeField emits .h3-form-time..." and timeFieldInteraction.test.tsx "renders M:SS.mmm as three segments..." | timeFieldInteraction (it also holds the default active segment) |
| Hours segment appears at 1 h | timeMath.test.ts "shows hours from exactly one hour on" and timeFieldInteraction.test.tsx "shows an hours segment from one hour on" | timeMath |
| Builder tab strip (`Named / History / Term / Mod`) | MolSelList.test.tsx "opens a popover holding the tabbed builder" and SelectionBuilder.test.tsx "renders the four tabs and opens on Named" | neither (visual) |
| Term + Set composes `chain 'A'` | SelectionBuilder.test.tsx "Term tab: composes ... Set", MolSelList.test.tsx "a builder op composes...", selectionExpr.test.ts (`buildTerm`, `applyBinary`) | string shape: selectionExpr; wiring: MolSelList (it adds the no-commit rule) |
| DisclosureCaret `data-expanded` | disclosureCaret.test.tsx and listboxTree.test.tsx | listboxTree |
| Drag / delete thresholds | gradientGeometry.test.ts "pins the drag thresholds" and gradientStopBar.test.tsx (bare click, delete at 41 px) | gradientStopBar (behavioural) |
| Arrow auto-repeat + single commit, pointer-lock cancel, unmount cancel | DragNumericField.test.tsx and timeFieldInteraction.test.tsx | both stay: the two widgets do not share the implementation (`DragNumericField/useStepRepeat` + `useDragValue` vs `TimeField/useTimeRun`), only the timing constants |

## 4. Gaps (strong ones only)

1. `gradient/useRebinnedHistogram.ts`: no test at all. Three rules a refactor can break silently: a pan inside one bin must not refetch (effect keyed on `grid.min/max/nbins`), `paused` skips refetches during a drag, and a late result of an older request is dropped (stale guard). One test with a fake fetcher covers the first two.
2. `MolSelList/useSelHitCount.ts`: no test. The debounce + stale guard (`'loading'` -> count; an older expression's count must not land after a newer one; rejection -> `null`; empty/disabled -> `undefined`) feeds the op-button badges. `useHitCountResolver` / `useSelSimplifier` carry the `getSelHitCount` / `simplifySelection` payload shapes; check whether a consumer test already holds them before adding.
3. `colorpicker/useCompiledColor.ts`: no direct test; ColorPicker.test.tsx never changes `value` while a compile is in flight, so the stale-result path is unpinned.
4. `list/useRowReorderDnd.ts`: `planRowReorder` / `planRowDropAtEnd` (pinned row cannot move, "before" on the pinned row becomes "after", no-op returns null) have no unit test in the kit. `features/camera/cameraDragDrop.test.tsx` exercises the hook from a consumer; I did not read it (outside this area), so confirm it holds the pinned-row and no-op rules before treating this as covered.
5. `form/RejectNumberInput.tsx`: `__bounds.test.tsx`'s header says its doc comment once made a false claim about clamping; the only test that mentions it is `features/coloring/colorPaneWire.test.tsx`. Its reject-and-snap-back rule has no kit-level test.
6. `gradient/levelHistogram.test.tsx` holds the only check of `getMapHistogram`'s result shape, on a hand-written fake of `getHistogramJSON`. By the layer table this C++-JSON-reading service should also have one `worker/integration/*.itest.ts` case; I did not see one in the file list (`ls worker/integration | grep -i hist` returned nothing).

Not gaps: `parseVector` / `formatVector` are tested in `features/inspector/genericObjectEditors.test.tsx`; `selectionGrammar.ts` is a constant table.

## 5. Shared boilerplate

- Native-setter input helper (`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set` + `input` event) is hand-rolled in 9 files of this area (timeFieldInteraction, DragNumericField, formKit, MolSelList, SelectionBuilder, ColorPicker, NumericField, __bounds, SliderField.value) and in 32 test files renderer-wide, under five names (`setInputValue`, `setNativeValue`, `typeInto`, `setSelectValue`, inline). `__test__/helpers/testHarness.tsx` has no such export. Adding `typeInto(el, text)` (input + select) there removes about 8 lines per file.
- `createRoot` + `container` + `beforeEach/afterEach` is hand-rolled in timeFieldInteraction, DragNumericField, NumericField, SliderField.value, SliderField, appIcon; `mountTree` from testHarness does the same (it returns `root`, which the unmount-mid-drag tests need). About 12 lines per file.
- `ResizeObserverStub` is declared in gradientStopBar and levelHistogram (4 files renderer-wide); below the threshold of 3 in this area, but a one-line setup-file stub would remove all four.
- The capture-`setTimeout`/`setInterval` block for auto-repeat appears three times (DragNumericField x2, timeFieldInteraction x1), about 15 lines each; a `captureRepeatTimers()` helper next to `pressStepArrow` in testHarness would cover them.

## 6. Totals

| | now | after |
|---|---|---|
| files | 31 | 27 (appIcon, listKit, disclosureCaret deleted; SliderField.test merged into SliderField.value) |
| tests | 344 | 241 in this area, plus 1 moved to `worker/server/services/map/` |
| lines (rough) | 5,724 | about 4,500 (about 4,350 with the section 5 helpers) |

The reduction is about 30% of the tests but only about 21% of the lines, because the long files are the interaction suites and those are mostly kept.

## Unsure

- formKit.test.tsx: I kept one "no inline sizing" guard although it is close to a visual check; it is the only automated holder of the size-single-source rule on the kit side. If `inspect-ui` is considered enough, the file goes to 1 test.
- timeFieldInteraction "a click on a separator lands on the nearest segment": the hit test is held by timeMath `segmentAtX`; the test only adds the rect wiring. Kept.
- DragNumericField "clamps the fill bar to 0%/100%": kept as a computed value; by a strict reading it is visual.
- MolSelList "reflects selectedSel in the input and persists on blur": the header lists "persists on blur" as a contract; I found no regression note, so I classed it as echo. Keep it if there was a real bug behind it.
- ColorPicker "restricts the segmented switch to the given `modes`": kept as a prop-to-options filter; borderline visual.
