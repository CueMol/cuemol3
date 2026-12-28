# Vitest audit D: renderer shell / state / dialogs / contexts / commands / hooks / utils / data / plugin-host / input / crash

Read-only audit of 106 test files under `tritium/react-gui/src/renderer/` (excluding features/, h3-kit/, worker/). Every file was read in full; nothing was run and nothing in the repo was changed. "Lines after" are estimates.

The report has four parts, each with the rubric's sections 1-6 (table, per-file detail, cross-file duplicates, gaps, boilerplate, totals):

- Part 1: dialogs/ (23 files)
- Part 2: shell/, contexts/, commands/ (38 files)
- Part 3: state/, hooks/ (23 files)
- Part 4: utils/, data/, plugin-host/, input/, crash/, viewInputConfig.test.ts (22 files)

Counting rule: one `it(` site = 1; an `it.each` or a `for (...) it(...)` loop = 1 with the row count noted. Three files generate tests in a loop, so Vitest reports more than the numbers below: `dialogs/dialogOutsideClick.test.tsx` (20 rows), `shell/menuDispatch.test.tsx` (28 rows), `commands/renderMenuModes.test.tsx` (2 rows).

## Combined totals

| part | files now | files after | tests now | tests after | lines now | lines after (approx.) |
|---|---|---|---|---|---|---|
| dialogs | 23 | 23 | 128 | 69 | 3508 | 2700 |
| shell | 19 | 18 | 99 | 65 | 2662 | 2040 |
| contexts | 9 | 9 | 40 | 31 | 1224 | 1080 |
| commands | 10 | 8 | 60 | 45 | 1762 | 1480 |
| state | 16 | 16 | 104 | 78 | 2601 | 2255 |
| hooks | 7 | 7 | 53 | 37 | 1034 | 890 |
| utils / data / plugin-host / input / crash / top-level | 22 | 22 | 145 | 109 | 2030 | 1750 |
| **total** | **106** | **103** | **629** | **434** | **14821** | **12195** |

- As Vitest counts (loop rows expanded): about 676 now -> about 441 after.
- Two of the removed shell tests are moves to `shared/menuAccel.test.ts`, not deletions.
- About 45 of the 106 files are KEEP untouched. Whole-file removals are only three: `shell/macAppMenu.test.tsx` (DELETE), `commands/sceneMenuCommands.test.tsx` (DELETE, with one replacement test listed as a gap), `commands/renderMenuModes.test.tsx` (MERGE into `commands/windowMenu.test.tsx`).
- Taking every listed gap adds about 12 tests.

## Reconciliation between parts (overrides the part text where they differ)

1. `contexts/dialogContext.test.tsx`: Part 2 proposes 10 -> 3 and was unsure whether "Cancel -> null" for `FileOpenOptionDialog` is held elsewhere. It is not: `dialogs/fopen-opt-dlgs/fileOpenOptionDialog.test.tsx` has no cancel case, and Part 1 removes the only dialog-level cancel test (`editInteractionListDialog`, which only checked `onCancel` was called). Keep `useShowFileOpenOptionDialog: Cancel resolves with null` as the one pin of the factory's cancel-to-null path that the open flow depends on. So 10 -> 4, and the contexts subtotal is 40 -> 31 (shown above).
2. `dialogs/fopen-opt-dlgs/rendTypeHistory.test.ts` (Part 1) drops its corrupt-JSON case as covered by `utils/localStorageJSON.test.ts`. Part 4 folds that file's three fallback cases into one; the folded case must keep the malformed-JSON input, since it is now the named survivor.
3. Dialog factory mechanism ownership: `dialogs/dialogFactorySupersede.test.tsx` (KEEP) owns "show -> resolve" and supersede; `contexts/modalMenuBlock.test.tsx` owns the modal counter and the `MENU_SET_MODAL_BLOCKED` wire; `contexts/dialogContext.test.tsx` keeps only dialog-specific result shapes. Part 1 and Part 2 agree on this.
4. `useMolEditCommit` (Part 1 gap) lives in `hooks/cuemol/`, which Part 3 covers; Part 3 lists no test for it. After the Part 1 trims the hook rests on `dialogs/cutSurfByPlaneDialog.test.tsx` alone. Either leave that file as the named owner, or add one direct hook test before trimming the four consumer dialogs.

## Strongest gaps across the area (details in the parts)

1. `shell/useElectronIpc.ts` is untested: nothing pins that the renderer listens on `MENU_GENERIC`, the pass-through channels and `MENU_OPEN_RECENT`, nor the reshaping of `SCENE_FILE_OPENED` / `OBJ_FILE_OPENED` into command args.
2. `state/inspector/InspectorProvider` `fetchProps` stale-response guard is unpinned.
3. `useActiveViewState` tab-switch guard during a fetch is unpinned (the race `tritium/CLAUDE.md` names).
4. `WorkspaceProvider.closeTab` when `removeView` rejects is unpinned.
5. `crash/installGlobalCrashHandlers.ts` is untested: `crashSeverity.test.ts` pins what each source does, but nothing pins that `window.onerror` / `unhandledrejection` are tagged with the right source.
6. `shell/notifications/notificationStore.ts` `notificationReducer` (pure state machine) has no test.
7. `SceneColorProof`: the menu check follows `res.enabled` from the worker, not the requested value; untested, and the file that looked like its owner is deleted as forwarding.
8. `shell/useCueMolBusy.ts`: no test that `busy` turns true after the delay, or stays false when the worker went idle first.
9. `hooks/cuemol/useMolEditCommit` has no direct test (see reconciliation 4).
10. `input/inputDeviceDetector` `reset`: the existing case cannot detect a missing latch clear.

## Shared boilerplate (summary)

- Hand-rolled `createRoot` + `act` + cleanup, private `setupElectronAPI` / `flushPromises` / `makeRenderHook` in about 10 files where `src/renderer/__test__/helpers/testHarness.tsx` already provides them (list in Parts 2 and 3).
- The `CommandProvider` wrapper is redefined in 12 files; a `CommandWrapper` / `makeCommandHook` export in the harness would cover it (Part 2).
- A listener-capturing fake `cm` is hand-rolled in 4 state/hooks files; the harness has no helper for it (Part 3).
- An `installLocalStorage` shim in three dialogs files looks obsolete (Part 1; not verified by a run).

## Unsure items (kept unless stated)

- `shell/menuDispatch.test.tsx`: after trimming 28 rows to about 5, the full channel -> command association (e.g. `menu:save` -> `FileSave`) is pinned nowhere. Treated as a constant compared with its copy; if a pin is wanted it should be one `toEqual` on `MENU_ACTION_MAP` in `shared/`.
- Dropping "reset-on-open" from `makeMolSurfDialog` and `interactionAnalysisDialog`: each dialog's `onReset` is its own code, so the surviving `cutSurfByPlane` case covers the mechanism, not each dialog's choice of what to keep.
- `data/renderBackendsRegistry.test.ts` "names umbreon's supersampling group after what it holds" cites an issue; deleted as a literal group name, keep if the owner counts it as a past breakage.
- `commands/toolCommands.test.tsx` "registers every command in the table" may be type-guaranteed; kept.
- `state/sceneTree/SceneTreeProvider.test.tsx` "mounts the command handlers" is prop wiring but the only unit test that would notice unmounted scene commands; kept.
- `features/scene/useSceneContextMenu.test.tsx` (another auditor's area) re-lists four action-to-command rows owned by `state/sceneTree/commands/sceneCtxActionToCommand.test.ts`.
- `clearRendTypeHistory` has no production caller (dead code that could go with its test).

---

# Part 1

# Vitest audit -- renderer/dialogs (23 files)

Scope: every `*.test.ts(x)` under `src/renderer/dialogs/` incl. `fopen-opt-dlgs/`. All 23 files were read in full.
Sources skimmed: `DialogShell.tsx`, `useDialogFactory.tsx` (supersede part), `hooks/cuemol/useMolEditCommit.ts`,
`fopen-opt-dlgs/useRendererOptions.ts`, `rendTypeHistory.ts`, `coordPathHistory.ts`, `mtzColumns.ts`, `chainNameInput.ts`,
`resIndexInput.ts`, `exportPngSize.ts`, `molSuperposeHistory.ts`, `utils/createStringPref.ts`.
Nothing was run; counts are by reading.

Counting note: `dialogOutsideClick.test.tsx` generates 20 `it`s from a `for` loop over a `cases` array. Vitest reports 22 tests
for that file; by the rubric's "it.each = 1" rule it is 3 (one of them with 20 rows). The table uses the Vitest number and the
totals give both.

## 1. Table

| file (relative to src/) | tests now | tests after | action | reason |
|---|---|---|---|---|
| renderer/dialogs/aboutInfo.test.ts | 1 | 1 | KEEP | one test, pins the copied text format |
| renderer/dialogs/calcApbsPotDialog.test.tsx | 4 | 4 | KEEP | 4 distinct contracts: settings gate, `calcApbsStart` payload, `complete` push -> result, Stop -> `calcApbsCancel {jobId}` |
| renderer/dialogs/chainNameInput.test.ts | 6 | 1 (4 rows) | FOLD | 4 rules (empty / blank / long / ok), 6 tests; 2 are same-path-repeat |
| renderer/dialogs/cutSurfByPlaneDialog.test.tsx | 6 | 6 | KEEP | owner of the shared `useMolEditCommit` contracts (ok:false, throw, reset-on-open) plus 3 dialog payloads |
| renderer/dialogs/dialogFactorySupersede.test.tsx | 4 | 4 | KEEP | documented regression (hung `await` on second `show()`); 4 distinct outcomes |
| renderer/dialogs/dialogOutsideClick.test.tsx | 22 (3 by rubric, 20 rows) | 3 | FOLD | all 20 rows go through the one `DialogShell` `<Dialog>`; same-path-repeat + label (title) + type-guaranteed (width rung) |
| renderer/dialogs/editInteractionListDialog.test.tsx | 4 | 1 | TRIM | visual (render rows/labels), same-path-repeat (empty removeIds), forwarding (Cancel) |
| renderer/dialogs/exportPngSize.test.ts | 6 | 4 | FOLD | 3 unit-conversion tests are one rule with a different factor |
| renderer/dialogs/interactionAnalysisDialog.test.tsx | 3 | 1 | TRIM | ok:false and reset-on-open are `useMolEditCommit` paths, covered-by cutSurfByPlaneDialog |
| renderer/dialogs/makeMolSurfDialog.test.tsx | 6 | 2 | TRIM | same hook paths; stepper is SliderField's own behavior; one negative assertion folds into the payload test |
| renderer/dialogs/molSuperposeDialog.test.tsx | 5 | 4 | FOLD | "persists history" is the same act as the payload test; its second `expect` re-checks `createDialogPrefs` |
| renderer/dialogs/newRendererDialog.test.tsx | 13 | 7 | TRIM | 5 tests re-pin `useRendererOptions` behavior that fileOpenOptionDialog.test owns; 1 covered within the file |
| renderer/dialogs/qscWriterOptionDialog.test.tsx | 3 | 2 | TRIM | gzip pass-through = same path as the default test with another select value |
| renderer/dialogs/regenMolSurfDialog.test.tsx | 6 | 2 | TRIM | 2 visual (read-only fields, "(all atoms)" label), 1 SliderField path, 1 hook path |
| renderer/dialogs/resIndexInput.test.ts | 9 | 1 (7 rows) | FOLD | 7 rules, 9 tests |
| renderer/dialogs/styleEditorDialog.test.tsx | 1 | 1 | KEEP | one test; both service payload shapes |
| renderer/dialogs/symmetryChangeDialog.test.tsx | 4 | 3 | FOLD | "opens by fetching" folds into the edit test (which cannot pass without the fetch) |
| renderer/dialogs/fopen-opt-dlgs/coordPathHistory.test.ts | 3 | 1 | FOLD | 3 tests for a 2-line wrapper; only test of `createStringPref`, so 1 stays |
| renderer/dialogs/fopen-opt-dlgs/fileOpenOptionDialog.test.tsx | 19 | 12 | TRIM | owner of `useRendererOptions`; drops positive controls, DOM-structure checks, and 2 cases owned elsewhere |
| renderer/dialogs/fopen-opt-dlgs/mapReaderDefaultsToFormatOptions.test.ts | 3 | 3 | KEEP | C++ prop name -> dialog field mapping, one per format, regressions named in header |
| renderer/dialogs/fopen-opt-dlgs/mtzColumns.test.ts | 8 | 2 (6 rows + 1) | FOLD | 5 conventions + fallback are a table; empty list is same-path-repeat |
| renderer/dialogs/fopen-opt-dlgs/rendererOptionsPrefs.test.tsx | 1 | 1 | KEEP | one test; per-host prefs round trip |
| renderer/dialogs/fopen-opt-dlgs/rendTypeHistory.test.ts | 10 | 3 | FOLD | storage fallback is `loadJSON`'s (tested in utils); `clearRendTypeHistory` has no production caller |

## 2. Per-file detail (action != KEEP)

### dialogs/chainNameInput.test.ts (6 -> 1)
- Replace all six with one `it.each`, rows: `'' -> {kind:'empty'}`, `'   ' -> blank '_'`, `'  AB  ' -> long 'AB'`, `' A ' -> ok 'A'`.
- Goes: "treats a single space as a blank chain ID" (same path as whitespace-only), "flags a trimmed value longer than one
  character" and "accepts a single character directly" (both subsumed by the trimmed rows).

### dialogs/resIndexInput.test.ts (9 -> 1)
- One `it.each`, rows: shift `'abc'` invalid; shift `'0'` invalid; shift `'-3'` ok -3; start `'0'` ok 0; start `'10000'` pdb-warn
  (value 10000); start `'-1000'` pdb-warn; start `'42abc'` ok 42.
- Goes: "rejects a non-numeric value in start mode" (same NaN branch; only the message differs and no test reads the message),
  "accepts an in-range start number" (same path as start 0), the `'5'` half of "accepts a non-zero shift".

### dialogs/exportPngSize.test.ts (6 -> 4)
- Fold "passes pixels through unchanged", "converts inches to pixels", "converts mm and cm to pixels" into one `it.each`
  (px / in / mm / cm, one row each).
- Survive unchanged: "round-trips pixels <-> physical units" (only test of `fromPixels` for a physical unit), "returns 0 for
  non-positive or invalid input", "rounds display values".

### dialogs/dialogOutsideClick.test.tsx (22 -> 3)
- `DialogShell.tsx` is the only non-test file that imports Blueprint `Dialog`, and it hard-codes `canOutsideClickClose={false}`,
  `isCloseButtonShown={false}`, `portalClassName`, `style.width = WIDTH_VAR[width]`. The 20 rows therefore run one path 20 times;
  the per-row `title` is a label and the width rung is guaranteed by the `DialogWidth` type.
- The list is not a completeness guard either: it omits about a dozen dialogs (Regen, CalcApbs, Symmetry, StyleEditor,
  NewRenderer, ExportPng, MorphAnim, ApplyRendStyle, CreateRendStyle, SaveAction, EditInteractionList, ...).
- Keep one frame test (render `DialogShell` directly, or the single `ErrorAlertDialog` row since it is the one the comment says
  regressed) asserting the two booleans, `portalClassName === ''`, and the `var(--dialog-w-` width.
- Keep both "DialogShell escape hatches" tests ("lets Escape close a dialog by default", "refuses Escape while a download is in
  flight").
- This also removes 19 dialog imports and the `GetPdbDialog` cross-import from `@plugins`.

### dialogs/editInteractionListDialog.test.tsx (4 -> 1)
- Survives: "deleting a row then OK returns that id in removeIds" (already asserts the row count drops and the payload shape).
- Goes: "renders a row per definition with mode label + atoms" (visual), "OK returns no removals when nothing is deleted"
  (same path, empty value), "Cancel resolves null" (forwarding; it only checks `onCancel` was called).

### dialogs/makeMolSurfDialog.test.tsx (6 -> 2)
- Survive: "OK fires makeMolSurf with the prefilled name + default fields" (add the one-line assertion from "default-path OK
  writes no selection history" to it), "a typed density commits on blur and is clamped into 1-10" (pins the dialog's range and
  the density -> payload wiring).
- Go: "default-path OK writes no selection history" (folded), "density is a slider+stepper field; stepping up updates the commit
  payload" (covered-by h3-kit/form/SliderField.test.tsx: "steps the shown value on press and commits once on release"; wiring is
  held by the clamp test), "on {ok:false} surfaces the error and does NOT resolve success" and "reset-on-open clears the error
  while the molecule id persists" (covered-by dialogs/cutSurfByPlaneDialog.test.tsx: "on {ok:false} surfaces the error and does
  NOT resolve success" / "reset-on-open clears the error but the surface id persists").

### dialogs/regenMolSurfDialog.test.tsx (6 -> 2)
- Survive: "OK fires regenMolSurf with the prefilled orig_den", "re-seeds the density when reopened on another surface"
  (provider keeps the component mounted; real stale-state risk).
- Go: "renders the generation parameters read-only" and "shows \"(all atoms)\" ..." (visual), "a typed density commits on blur
  and flows into the commit payload" (covered-by h3-kit/form/SliderField.value.test.tsx: "commits a typed value on blur without
  snapping to 0 when emptied"; density state -> payload is held by the two survivors), "on {ok:false} ..." (covered-by
  cutSurfByPlaneDialog, same title).

### dialogs/interactionAnalysisDialog.test.tsx (3 -> 1)
- Survives: "OK fires analyzeInteractions with the default field payload" (12-field payload + `count` forwarded).
- Go: "on {ok:false} ..." and "reset-on-open ..." (covered-by cutSurfByPlaneDialog, same titles).

### dialogs/qscWriterOptionDialog.test.tsx (3 -> 2)
- Survive: "defaults to Ver 3.0 (QDF1) with xz compression live and embedAll=false", "disables and coerces compress / base64
  when switched to Ver 2.2 (QDF0)".
- Goes: "passes through compress / base64 selections on QDF1" (same-path-repeat: same confirm path with a different select value;
  it does not touch base64 despite the title).

### dialogs/symmetryChangeDialog.test.tsx (4 -> 3)
- Move the `getSymmetryPanelInfo` args assertion (`{ sceneId: 7, objId: 99 }`) into "edited cell -> OK fires changeSymmetryInfo
  with the edited payload" and delete "opens by fetching getSymmetryPanelInfo + getSpaceGroupNames".
- Keep "unchanged cell -> OK short-circuits ..." and "on {ok:false} ..." (this dialog does not use `useMolEditCommit`, so its
  error path is its own).

### dialogs/molSuperposeDialog.test.tsx (5 -> 4)
- Fold "on {ok:true} persists the 8-field molSuperposeHistory record" into "OK fires superposeMol with default fields ..." as one
  `localStorage` assertion; drop its `loadMolSuperposeHistory()` round-trip assertion (covered-by utils/createDialogPrefs.test.ts:
  "round-trips a saved record").
- Keep "on {ok:false} ... writes no history", "defaults the moving molecule to one other than the saved reference", "on open the
  selections and algorithm are restored from saved history".

### dialogs/newRendererDialog.test.tsx (13 -> 7)
Both dialogs take type / name / history behavior from `useRendererOptions`; fileOpenOptionDialog.test owns that, this file keeps
what only the New Renderer path has (its confirm result, the Selection checkbox seeding, presets).
- Go:
  - "initial renderer type is rendererTypes[0] without history" (covered-by worker/shared/fileOpenDefaults.test.ts and every
    fopen test that starts on `simple`)
  - "initial renderer type comes from per-objClassName history" (covered-by fopen: "initial rendererType comes from history when
    the value is in rendererTypes")
  - "renderer name follows the selected type while still default" (covered-by fopen: "renderer name auto-updates on type change
    while flag=true")
  - "renderer name does NOT follow after the user edits it" (covered-by fopen: "renderer name does NOT auto-update on type change
    after user edits it")
  - "Create with empty objClassName does not write history" (covered-by rendTypeHistory.test.ts: "set is a no-op when objType is
    empty")
  - "Selection checkbox defaults ON when the mol has a current selection" (covered-by this file: "Create records the targeted
    selection", whose payload carries the selection only when the box is on)
- Survive: "Create writes the selected renderer type to history", "Selection checkbox defaults OFF when the mol has no
  selection", all four "presets" tests, "Create records the targeted selection".

### dialogs/fopen-opt-dlgs/fileOpenOptionDialog.test.tsx (19 -> 12)
- Go:
  - "on mount: requests scene-wide unique renderer name for the default type" (covered-by this file: "renderer name auto-updates
    on type change while flag=true", same args shape with another prefix)
  - "typing into the renderer name does NOT trigger sceneRenderer fetches": fold into the regression test "clearing the renderer
    name does NOT trigger immediate auto-fill" (type `abc` -> 0 fetches, then clear -> 0 fetches, field stays empty); one test
    for both flag transitions
  - "Open with empty objType does not write history (no-op set)" (covered-by rendTypeHistory.test.ts: "set is a no-op when
    objType is empty")
  - "shows a Presets optgroup when presetTypes is supplied and Open carries presetName" (covered-by newRendererDialog.test.tsx:
    "renders a leading Presets optgroup ..." and "picking a preset derives the short name, disables Selection, and Create carries
    presetName"; both dialogs hand the same hook `options` object to `onConfirm`)
  - "keeps the flat option list (no optgroup) when presetTypes is absent" (visual / DOM structure)
  - "keeps the atom selection for a molecule" (positive control; add `hasRow('Selection')` to "keeps the recenter switch for a
    molecule and defaults the policy to auto")
- Survive (12): object-name probe args (`tryBare` + `suffix:'parens'`), auto-update on type change, no auto-update after edit,
  clearing re-arms, the merged mid-edit regression test, history restore, fallback when history value is not offered, Open writes
  history, stale-response seq guard, map without FormatKind hides atom selection, map view policy, molecule recenter defaults.
- Also remove the empty `afterEach`.

### dialogs/fopen-opt-dlgs/coordPathHistory.test.ts (3 -> 1)
- One test: unset -> `undefined`; set path -> same path; `set('')` leaves the stored path. `createStringPref` has no test of its
  own, so this stays as its only holder.

### dialogs/fopen-opt-dlgs/mtzColumns.test.ts (8 -> 2)
- One `it.each` with 6 rows (PHENIX, REFMAC5, SIGMAA, RESOLVE, DM, no known pattern), each asserting the full 5-field result.
  Each row is a distinct branch.
- Keep "no phase columns: phaseEnabled false, columnPhi empty".
- Goes: "empty column list" (same `?? ''` path as the no-phase test).

### dialogs/fopen-opt-dlgs/rendTypeHistory.test.ts (10 -> 3)
- Survive / fold into:
  1. "keeps entries for different objTypes independent" extended with an overwrite of one key (absorbs "round-trips a value per
     objType" and "overwrites the existing value for the same objType").
  2. One tolerant-read test with two stored payloads: an array, and `{ MolCoord: 123 }` -> `undefined` (the module's own
     `asStringMap` guard and the `typeof v === 'string'` check).
  3. One no-op test for empty objType and empty rendType (two assertions).
- Go: "returns undefined when storage is empty" (implied), "returns undefined when stored JSON is corrupt" (covered-by
  utils/localStorageJSON.test.ts: "returns the fallback when the stored payload is malformed JSON"), "clearRendTypeHistory
  removes the storage entry" (`clearRendTypeHistory` is referenced only by this test; covered-by utils/localStorageJSON.test.ts:
  "removeKey clears the stored payload"). The export itself is dead code and could go with the test.

## 3. Cross-file duplicates

- **`useMolEditCommit` outcome handling** (`ok:false` -> `.h3-dialog-error`, no success; reset on reopen): pinned in
  cutSurfByPlaneDialog, makeMolSurfDialog, interactionAnalysisDialog, regenMolSurfDialog, molSuperposeDialog. The hook has no
  test of its own. Owner: cutSurfByPlaneDialog.test.tsx (it also has the thrown-commit case). An alternative with the same count
  is to move those three cases to a new `hooks/cuemol/useMolEditCommit.test.ts` and delete them from cutSurfByPlane.
- **`useRendererOptions` type / name / history rules**: fileOpenOptionDialog.test.tsx and newRendererDialog.test.tsx
  (the latter's header says it exists to show parity). Owner: fileOpenOptionDialog for type/name/history, newRendererDialog for
  presets.
- **"empty objType writes no history"**: rendTypeHistory.test.ts, fileOpenOptionDialog.test.tsx, newRendererDialog.test.tsx.
  Owner: rendTypeHistory.test.ts.
- **Corrupt-JSON fallback**: rendTypeHistory.test.ts vs utils/localStorageJSON.test.ts. Owner: utils.
- **contexts/dialogContext.test.tsx and contexts/modalMenuBlock.test.tsx (titles only, files not audited)**: no duplicate with
  dialogFactorySupersede (none of their titles covers a second `show()`) or with dialogOutsideClick (none reads Dialog frame
  props). `dialogContext` mounts FileOpenOption / NewTab / TextPrompt / ConfirmCloseTab through their providers for
  Cancel/OK resolution, which is provider wiring, a different contract from the frame props.

## 4. Gaps (strong ones only)

- `hooks/cuemol/useMolEditCommit.ts` is used by 10 dialogs and is tested only through dialog mounts. After the trims above its
  contract rests on cutSurfByPlaneDialog.test.tsx alone; acceptable, but a move to a direct hook test would be sturdier.
- MakeMolSurfDialog saves `useSel / selStr / probeRadius / density / backend` prefs on success and restores them on open; no
  test pins that the dialog round-trips them (only the generic `createDialogPrefs` is tested). MolSuperpose has the equivalent
  test; MakeMolSurf does not.
- No test or lint rule stops a new dialog from importing Blueprint `Dialog` directly and bypassing `DialogShell`. The 20-row
  loop does not catch that either (a new dialog is simply absent from the list). A `no-restricted-imports` rule would hold it;
  no such rule was found in the ESLint config by a grep for `blueprintjs`.

## 5. Shared boilerplate

- `installLocalStorage()` (12-line in-memory shim) in makeMolSurfDialog, interactionAnalysisDialog, molSuperposeDialog. Its
  comment says jsdom here has no `localStorage`, yet fileOpenOptionDialog, newRendererDialog, rendTypeHistory, coordPathHistory
  and rendererOptionsPrefs call `globalThis.localStorage.clear()` with no shim. The shim looks obsolete; delete it in all three
  (unverified, nothing was run).
- `okButton()` / button-by-text finder: 9 files (makeMolSurf, regen, interaction, cutSurf, molSuperpose, symmetry, calcApbs,
  qscWriter, editInteractionList, plus `findByText` in fopen and newRenderer). Add `buttonByText(label)` to
  `__test__/helpers/testHarness.tsx`.
- Native value setter (`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set` + input/change/blur events):
  fopen, newRenderer, symmetry, makeMolSurf, regen. Add `setNativeValue(el, value)` to the harness.
- `controlByLabel` (form-kit row lookup) is copied verbatim in fopen and newRenderer; only 2 files, move it to the harness only
  if a third consumer appears.
- The `commitCalls()` + `routeInvoke()` + `mount()` with a captured result is repeated in 6 dialog files with per-dialog
  differences; not worth a shared helper.

## 6. Totals

| | now | after |
|---|---|---|
| files | 23 | 23 |
| tests (as Vitest reports) | 147 | 69 |
| tests (rubric counting, the 20-row loop = 1) | 128 | 69 |
| lines (rough) | 3,508 | ~2,700 |

Actions: 7 KEEP, 8 FOLD, 8 TRIM, 0 DELETE, 0 MERGE.


---

# Part 2

# Vitest audit D (part): renderer/shell, renderer/contexts, renderer/commands

Scope: every `*.test.ts(x)` under `src/renderer/shell/` (19 files), `src/renderer/contexts/` (9), `src/renderer/commands/` (10). All 38 files were read in full; the modules under test were skimmed where a verdict depended on them (`useMenuDispatch.ts`, `useElectronIpc.ts`, `MenuBar.tsx`, `useCueMolBusy.ts`, `useSceneCommands.ts`, `useToolCommands.ts`, `ApbsConfigContext.tsx`, `notificationStore.ts`, the two menu-sync hooks). For duplication, `src/shared/menuPipelineExhaustiveness.test.ts` and `src/shared/menuAccel.test.ts` were read in full, and the titles of `shared/menuStateApply`, `shared/pluginMenu`, `shared/guiGate`, `main/menuBlock`, `main/menuAccelerators`, `state/layout/LayoutProvider`, `state/undoRedo/useUndoRedoState.tabSwitch`, `dialogs/dialogFactorySupersede` were listed.

Nothing was run and nothing in the repo was changed. Line counts "after" are estimates.

Counting rule: one `it(` call site = 1. A `for (...) it(...)` loop is counted as 1 like `it.each`, with the row count noted. Two files have such loops, so Vitest itself reports more: `shell/menuDispatch.test.tsx` 33 (28 rows) and `commands/renderMenuModes.test.tsx` 3 (2 rows). Runtime total for the area is therefore 227, not 199.

## 1. Table

### renderer/shell (19 files)

| file (relative to src/) | tests now | tests after | action | reason |
|---|---|---|---|---|
| renderer/shell/renderIsolation.test.tsx | 2 | 2 | KEEP | Re-render counts for StatusBar / SidePanel memo boundaries; the only pin of that contract. |
| renderer/shell/StatusBarBusy.test.tsx | 4 | 1 | FOLD | Four cases of one two-state label; "Ready"/"Busy" text is visual. One transition test keeps the only real point (the flag reaches the bar past `React.memo`). |
| renderer/shell/MenuBar.test.tsx | 16 | 6 | TRIM | 3 visual / cannot-fail cases, and same-path repeats of "state slice -> aria-checked / aria-disabled". Keeps one case per resolver rule plus the click -> command dispatch. |
| renderer/shell/e2eBridge.test.ts | 1 | 1 | KEEP | Gate of the dev-only bridge; minimal. |
| renderer/shell/windowTitleSync.test.ts | 5 | 3 | FOLD | "follows a rename" and "follows a tab switch" are the same path (derived subtitle changed -> send); the first test is their first assertion. |
| renderer/shell/useCueMolBusy.test.ts | 5 | 3 | TRIM | "initial false" is asserted inside two other cases; "no second timer" folds into the schedule case. Hand-rolled `makeRenderHook` should be the harness one. |
| renderer/shell/windowCloseFlow.test.tsx | 7 | 7 | KEEP | Close-flow state machine: reply on every path, re-entrancy guard, save-before-proceed order, regression for the missing `catch`. Each case is a distinct branch. |
| renderer/shell/macAppMenu.test.tsx | 3 | 0 | DELETE | Scaffolding for a finished refactor. Two cases compare `shared/menuTemplate` constants with copies; the third cannot fail (the mac group is not in `APP_MENU`, so MenuBar cannot draw it). |
| renderer/shell/Toolbar.test.tsx | 7 | 3 | TRIM | Label presence (visual), a disabled state that is a forwarded prop pinned in `undoRedoSplitButton.test.tsx`, and an enabled/disabled pair for one gate. |
| renderer/shell/menuDispatch.test.tsx | 6 (33 at runtime) | 6 (about 10 at runtime) | TRIM rows | The 28-row loop replays `MENU_ACTION_MAP` through one code path (same-path repeat / constant vs copy). Keep about 5 rows that carry a reason. The other 5 tests stay. |
| renderer/shell/PaneSectionHeader.test.tsx | 5 | 2 | FOLD | Chevron expanded / collapsed / absent are DOM-attribute (visual) cases of one prop; keep the stopPropagation rule and one toggle case. |
| renderer/shell/useBusyCursor.test.tsx | 3 | 3 | KEEP | `data-busy` attribute is the hook <-> stylesheet wire; rising-edge delay, falling edge, unmount cleanup are three rules. |
| renderer/shell/startupResilience.test.tsx | 6 | 6 | KEEP | Startup resilience and flush-on-close, each written after a real failure. (Location note only: 4 of 6 test `state/layout/LayoutProvider`.) |
| renderer/shell/welcomePane.test.tsx | 6 | 3 | TRIM + MOVE | Icon `<img>` case is visual. The two `formatAccelerator` tests are pure `shared/menuAccel` tests and move to `shared/menuAccel.test.ts` (not deleted). |
| renderer/shell/contentPane.molViewStaysMounted.test.tsx | 1 | 1 | KEEP | The OffscreenCanvas mount invariant; one test. |
| renderer/shell/keybindings/menuKeyBindings.test.tsx | 10 | 8 | FOLD | "Ctrl+V", "the other edit keys", "Ctrl+O" are one path with different keys; fold into one table case. The other seven are distinct rules. |
| renderer/shell/reveal/useRevealWindow.test.ts | 4 | 4 | KEEP | Reveal gate state machine (ready, hold before, hold during pending task, hook-held); `WINDOW_REVEAL` channel. |
| renderer/shell/toolbar/undoRedoSplitButton.test.tsx | 3 | 2 | FOLD | Body-disabled and caret-disabled are one "empty history" case. Pick-by-index (the `undo(depth)` argument) stays. |
| renderer/shell/menu/contextMenuProvider.test.tsx | 5 | 4 | FOLD | Click-away and Escape both pin "dismiss resolves null"; one case with both inputs. |
| **subtotal shell** | **99** | **65** | | lines 2662 -> about 2040 |

### renderer/contexts (9 files)

| file (relative to src/) | tests now | tests after | action | reason |
|---|---|---|---|---|
| renderer/contexts/logContext.test.tsx | 3 | 2 | TRIM | "throws outside a provider" is a nice-to-have guard. Buffer API and stable-identity cases stay. |
| renderer/contexts/UndoRedoLockContext.test.tsx | 1 | 1 | KEEP | One test, both halves of the lock (flags + `MENU_UPDATE_STATE` payload, and `pickUndo` refusing). |
| renderer/contexts/newSceneDefaultsContext.test.tsx | 4 | 4 | KEEP | Launch-race wait, single-key `UI_SAVE` patch, no-electronAPI fallback. |
| renderer/contexts/renderConfigContext.test.tsx | 5 | 4 | TRIM | "loads persisted paths over the defaults" is covered by "prefers a persisted path over the Main-resolved default" in the same file. |
| renderer/contexts/apbsConfigContext.test.tsx | 4 | 4 | KEEP | Same fallback chain as RenderConfig but a separate implementation (copied, not shared), plus the `setApbsDefaults` push to the worker. |
| renderer/contexts/viewInputConfigContext.test.tsx | 7 | 7 | KEEP | Each case is a separate rule of the device-mode state machine (no re-apply of the seed, no redundant apply, inert when not auto, switch signal). |
| renderer/contexts/modalMenuBlock.test.tsx | 3 | 2 | TRIM | The inc/dec case through the test provider is implied by the 0<->1 boundary case, which uses the real provider. |
| renderer/contexts/fileOpenPrefsContext.test.tsx | 3 | 3 | KEEP | `getShellTarget` settles on load failure; single-key patch. |
| renderer/contexts/dialogContext.test.tsx | 10 | 3 | FOLD | Ten runs of the one `createDialogHook` mechanism. Keep the three dialog-specific result shapes; "Cancel -> null" x3, About OK and "throws outside provider" go. |
| **subtotal contexts** | **40** | **30** | | lines 1224 -> about 1070 |

### renderer/commands (10 files)

| file (relative to src/) | tests now | tests after | action | reason |
|---|---|---|---|---|
| renderer/commands/fileCommands.test.tsx | 12 | 11 | FOLD | The two ExportPng cancel cases (options dialog / save dialog) fold into one. The rest is TS-owned orchestration with payload shapes and early-out gates, not plain forwarding. |
| renderer/commands/sceneCommandsAutoScene.test.tsx | 12 | 12 | KEEP | Every case is a distinct branch of the open flow, several fixed bugs (stranded empty tab, quiet open for the CLI). |
| renderer/commands/renderMenuModes.test.tsx | 2 (3 at runtime) | 0 | MERGE into windowMenu.test.tsx | Template label case is a constant compared with its copy; the two channel -> `RENDER_WINDOW_OPEN { mode }` rows join the windowMenu table. |
| renderer/commands/menuActionMap.pureCmdIds.test.ts | 3 | 2 | TRIM | Cases 1 and 2 are the same set check written twice. |
| renderer/commands/commandRegistry.test.tsx | 11 | 6 | FOLD | Sync handler / async handler / args / `has()` / unknown id are one "dispatch" contract; "throws outside provider" is nice-to-have. |
| renderer/commands/windowMenu.test.tsx | 3 | 1 (4 rows) | FOLD + receives MERGE | Template label case goes; the two dispatch cases plus the two from renderMenuModes become one table: menu channel -> IPC channel + payload. |
| renderer/commands/saveSceneFlow.test.tsx | 6 | 6 | KEEP | Save / Save As state machine: channels, backup-before-save, `.qsc` suffix, cancel. |
| renderer/commands/toolCommands.test.tsx | 4 | 3 | FOLD | "does nothing when no scene is active" folds into the per-dispatch case (third dispatch with `info = undefined`). |
| renderer/commands/sceneMenuCommands.test.tsx | 3 | 0 | DELETE | Plain forwarding (command -> `invokeService` / callback with the same id) plus the no-scene guard. The one piece of logic in that code is not tested here (see Gaps). |
| renderer/commands/focusEditCommands.test.tsx | 4 | 4 | KEEP | Focus routing of undo / redo / clipboard; written after a real bug (Cmd+Z in a text field rolled back the scene). |
| **subtotal commands** | **60** | **45** | | lines 1762 -> about 1480 |

## 2. Per-file detail (action != KEEP)

### renderer/shell/StatusBarBusy.test.tsx (4 -> 1)
- Survives, as one test: "switches from Ready to Busy when the worker picks up work", extended to flip back to idle.
- Go: "shows 'Ready' when the worker is idle", "shows 'Busy' while the worker is processing" (the starting assertions of the transition test), "switches from Busy to Ready when the worker goes idle" (folded in).

### renderer/shell/MenuBar.test.tsx (16 -> 6)
- Go, visual: "renders menu group labels", "opens dropdown on click and shows items" (every surviving test opens a dropdown).
- Go, cannot fail: "does not render on macOS" (the body asserts the opposite of the title and says the guard lives in App).
- Fold: "closes dropdown on Escape" + "closes dropdown on outside click" -> one dismissal test.
- Fold: "checks Perspective when the active view is perspective" + "checks Orthographic when the active view is not perspective" + "disables projection items without an active MolView" -> one projection test (true, false, null).
- Keep: "checks the active center mark radio item". Go: "disables center mark radio items without an active MolView" (same null-view path as the projection test).
- Fold: "disables scene-operation File items when no scene is active" + "enables scene-operation File items when a scene is active" -> one.
- Fold: "shows "(none)" and a disabled Clear Menu when recents is empty" + "renders recent entries (basenames) with Clear Menu enabled" -> one.
- Keep: "dispatches recent.clear when Clear Menu is clicked" (the only pin that a MenuBar click reaches the command bus).
- Note for the implementer: the four state tests really test `shell/menu/resolveAppMenu.ts` (`resolveAppMenuNodes`), which has no test of its own. Rewriting them against that pure function would remove most of the DOM plumbing. Optional.

### renderer/shell/windowTitleSync.test.ts (5 -> 3)
- Keep: "sends an empty subtitle for a non-molview tab and for no tab at all", "does not re-send when a tab change leaves the subtitle unchanged".
- Fold into one: "sends the active molview tab title as the subtitle", "follows a rename of the active tab", "follows a tab switch".

### renderer/shell/useCueMolBusy.test.ts (5 -> 3)
- Go: "is false initially when cm.isBusy() is false" (asserted again in the schedule and cancel cases).
- Fold: "does not schedule another timer if one is already pending" into "schedules a 150ms rising-edge timer when subscribeBusy notifies busy".
- Keep: "cancels the pending timer (clearTimeout) when subscribeBusy notifies not-busy", "calls unsubscribe on unmount".
- Replace the local `makeRenderHook` with the harness one.

### renderer/shell/macAppMenu.test.tsx (3 -> 0, delete file)
- "APP_MENU has no group-level darwinOnly group": constant check on `shared/menuTemplate`, kept from a refactor that has landed.
- "MenuBar on win32 does not render the macOS App group": cannot fail, since MenuBar draws `APP_MENU` and the mac group is not in it.
- "the macOS App group carries About / Preferences (Cmd+,) / Quit": ids, a label and an accelerator of `macAppMenuGroup` compared with copies. If any of it is worth keeping (the `mac-prefs` item on `Cmd+,` reaching Settings), it belongs to the shared / main owner as a test that the native builder prepends the group on darwin. The renderer half, `MENU_OPTIONS -> UiSettingsTab`, is a row in `menuDispatch.test.tsx`.

### renderer/shell/Toolbar.test.tsx (7 -> 3)
- Keep: "real buttons dispatch their CmdId", with the two rows of "Undo / Redo body buttons dispatch edit commands when enabled" folded in.
- Keep: "draws a contributed button after its anchor and dispatches its plugin command".
- Fold: "disables scene-only buttons when no molview tab is active" + "enables scene-only buttons when a molview tab is active" -> one.
- Go: "disables the Undo / Redo body buttons when nothing can be undone/redone" (covered by `shell/toolbar/undoRedoSplitButton.test.tsx`: "disables the body button when canExecute is false"; Toolbar only forwards `canUndo`).
- Go: "carries no dead buttons -- every one dispatches" (label presence; visual).

### renderer/shell/menuDispatch.test.tsx (6 -> 6; rows 28 -> about 5)
- All `it` sites stay: the plugin-channel decode, the unknown-channel warning, the three `dispatchOpenRecent` payload cases.
- The loop becomes one `it.each` with only the rows that carry a reason: `IPC.MENU_UNDO -> EditUndoFocused` and `IPC.MENU_REDO -> EditRedoFocused` (must not be the scene `Undo` / `Redo`), `IPC.MENU_CLOSE_TAB -> TabCloseActive`, `IPC.MENU_OPTIONS -> UiSettingsTab`, and one literal-string row such as `'menu:about' -> UiAboutDialog`.
- The other 23 rows run the identical `MENU_ACTION_MAP[channel].dispatch` lookup. Channel-name literals are pinned in `shared/menuPipelineExhaustiveness.test.ts` ("every template ipcChannel is dispatch-handled or explicitly unimplemented"), and "the target is a real, implemented command" in `commands/menuActionMap.pureCmdIds.test.ts`.
- Unsure: see section 7, item 1.

### renderer/shell/PaneSectionHeader.test.tsx (5 -> 2)
- Keep: "renders actions and stops their click from toggling the header".
- Fold into one: "shows the caretDown chevron when expanded", "flips to the caretRight chevron when collapsed", "fires onToggleCollapse when the header is clicked".
- Go: "omits the chevron when onToggleCollapse is not provided" (visual).

### renderer/shell/welcomePane.test.tsx (6 -> 3 here, 2 moved)
- Keep: "shows the product name from the shared constant, not a copy" (regression), "every shortcut it advertises is bound in the app menu and usable with no tab", "prints Cmd glyphs on macOS and Ctrl words elsewhere".
- Go: "renders the app icon asset rather than a text glyph" (visual).
- Move to `shared/menuAccel.test.ts`: `formatAccelerator` "joins modifier words with + off macOS" and "uses glyphs in canonical macOS order regardless of source order". That file's header already says the display half lives here.

### renderer/shell/keybindings/menuKeyBindings.test.tsx (10 -> 8)
- Fold into one table case: "turns Ctrl+V into the Paste menu command and consumes the key", "covers the other text-edit keys with the Windows accelerators (Ctrl+Y for Redo)", "reaches non-edit menu items as well (Ctrl+O opens the file dialog)".
- The other seven stay (text field, disabled item, `data-own-keys`, non-accelerator chord, modal, IME, macOS installs nothing).

### renderer/shell/toolbar/undoRedoSplitButton.test.tsx (3 -> 2)
- Fold: "disables the body button when canExecute is false" + "disables the caret when there is no history".
- Keep: "lists one item per description and picks by index (top = 0)".

### renderer/shell/menu/contextMenuProvider.test.tsx (5 -> 4)
- Fold: "resolves null on click-away (overlay mousedown)" + "resolves null on Escape".

### renderer/contexts/logContext.test.tsx (3 -> 2)
- Go: "throws when the hooks are used outside a provider".

### renderer/contexts/renderConfigContext.test.tsx (5 -> 4)
- Go: "loads persisted paths over the defaults" (covered by "prefers a persisted path over the Main-resolved default" plus "falls through to the compiled-in default when Main resolves empty strings").

### renderer/contexts/modalMenuBlock.test.tsx (3 -> 2)
- Go: "Provider increments / decrements counter on visible change" (covered by "IPC fires only on 0<->1 boundaries, not on 1<->2 stacking", which cannot pass unless the factory increments and decrements). `ModalOpenCounterTestProvider` may then be unused; check before removing it.

### renderer/contexts/dialogContext.test.tsx (10 -> 3)
- Keep, folded: "useShowConfirmCloseTabDialog: Cancel resolves with "cancel"" + "... Don't Save resolves with "discard"" -> one (these values feed the window-close flow).
- Keep: "useShowNewTabDialog: OK resolves with { mode: new-scene, name, inheritViewProps, sceneDefaults }".
- Keep, folded: "useShowTextPromptDialog: OK resolves with the trimmed default value" + "... custom confirmLabel renders on the OK button" + "... Cancel resolves with null".
- Go, same path: "useShowNewTabDialog: Cancel resolves with null", "useShowFileOpenOptionDialog: Cancel resolves with null".
- Go: "useShowAboutDialog: opens, OK resolves the Promise" (the factory's resolve path is held by `contexts/modalMenuBlock.test.tsx` and `dialogs/dialogFactorySupersede.test.tsx`: "the surviving dialog still resolves normally").
- Go: "useShowAboutDialog throws outside its provider" (nice-to-have guard).
- Unsure: see section 7, item 2.

### renderer/commands/fileCommands.test.tsx (12 -> 11)
- Fold: "ExportPng: cancelling the options dialog does not export" + "ExportPng: cancelling the save dialog does not export".

### renderer/commands/renderMenuModes.test.tsx (-> merged, file removed)
- Go: "the template leads with Image rendering and Movie rendering" (ids, labels and menu order compared with a copy).
- Move the two loop rows (`MENU_IMAGE_RENDER -> { mode: 'still' }`, `MENU_MOVIE_RENDER -> { mode: 'movie' }`) into the windowMenu table.

### renderer/commands/windowMenu.test.tsx (3 -> 1 table of 4 rows)
- Go: "exposes Main Window and Rendering Window on their menu channels" (labels / ids copy).
- One `it.each`, menu channel -> expected `invoke` call: `MENU_WINDOW_MAIN -> WINDOW_FOCUS_MAIN`, `MENU_WINDOW_RENDER -> RENDER_WINDOW_OPEN {}`, and the two rows from renderMenuModes.

### renderer/commands/menuActionMap.pureCmdIds.test.ts (3 -> 2)
- Go: "leave no value that is neither a command nor the unimplemented marker" (same check as "are all CmdId values -- no leftover special markers").
- Keep: "are each implemented by the command layer".

### renderer/commands/commandRegistry.test.tsx (11 -> 6)
- Fold into one "dispatch" test: "dispatch invokes the registered sync handler", "dispatch awaits Promise-returning handler", "dispatch forwards typed args (TabClose: string)", "has() reflects registration state", "dispatch on unregistered id rejects".
- Keep: "a synchronously throwing handler rejects instead of throwing", "unmount removes the registered command", "overriding an existing id warns; latest handler wins", "carries plugin commands on the same bus, keyed by string", "handler closure sees latest value via useRegisterCommand ref".
- Go: "useCommands throws when used outside provider".

### renderer/commands/toolCommands.test.tsx (4 -> 3)
- Fold "does nothing when no scene is active" into "resolves the active scene per dispatch, not at registration".

### renderer/commands/sceneMenuCommands.test.tsx (3 -> 0, delete file)
- "SceneColorProof toggles color proofing on the active scene": forwarding. The service behaviour is held by `worker/server/services/scene/sceneBgColorService.test.ts` (`describe('toggleSceneColorProofing')`).
- "SceneProperties opens the active scene in the inspector": forwarding of one id to a callback.
- "both are no-ops when no scene is active": the `getActiveSceneInfo()` guard, same shape as in every command file.

## 3. Cross-file duplicates

| contract | pinned in | owner |
|---|---|---|
| Menu channel-name literals, and "this channel is handled" | `renderer/shell/menuDispatch.test.tsx` (28 rows) and `shared/menuPipelineExhaustiveness.test.ts` (`DISPATCH_HANDLED`, about 52 literals) | shared. The shell file keeps only the rows where the target command matters. |
| "Every dispatch target is a real command" | `renderer/commands/menuActionMap.pureCmdIds.test.ts` and, implicitly, `shared/menuPipelineExhaustiveness.test.ts` ("the unimplemented entries in the map match the allowlist exactly") | Different halves; keep both. The commands file tests `shared/menuActionMap` and sits in `commands/` only because `shared/` cannot import `CmdId`. |
| Menu template labels / ids / order | `renderer/commands/windowMenu.test.tsx`, `renderer/commands/renderMenuModes.test.tsx`, `renderer/shell/macAppMenu.test.tsx` | None should hold it: copies of `shared/menuTemplate.ts`. If the shared auditor wants a template pin, it lives in `shared/`. |
| `formatAccelerator` display text | `renderer/shell/welcomePane.test.tsx` (2 pure tests) while parse / match is in `shared/menuAccel.test.ts` | `shared/menuAccel.test.ts` |
| GUI gate (scene-op items disabled with no scene) | `shared/guiGate.test.ts` (the table), `shared/menuStateApply.test.ts` ("guiGate: re-decides every gated item on each apply..."), `renderer/shell/MenuBar.test.tsx` (2 cases), `renderer/shell/Toolbar.test.tsx` (2 cases), `renderer/shell/keybindings/menuKeyBindings.test.tsx` ("leaves a disabled item's key alone") | The rule belongs to `shared/guiGate.test.ts`. Each surface keeps one case proving it consults the gate. |
| View-state radio / check (projection, center mark) | `shared/menuStateApply.test.ts` (native menu) and `renderer/shell/MenuBar.test.tsx` (React menu) | Two implementations (`applyMenuStateTo` vs `resolveAppMenuNodes`), so both stay, one case per slice on the React side. |
| Undo / Redo body button disabled | `renderer/shell/Toolbar.test.tsx` and `renderer/shell/toolbar/undoRedoSplitButton.test.tsx` | `undoRedoSplitButton.test.tsx` |
| Dialog factory "show -> click -> promise resolves" | `renderer/contexts/dialogContext.test.tsx` (10 times), `renderer/contexts/modalMenuBlock.test.tsx`, `renderer/dialogs/dialogFactorySupersede.test.tsx` | The mechanism belongs with `dialogs/useDialogFactory`. `dialogContext.test.tsx` keeps only dialog-specific result shapes. |
| Menu block on modal: renderer sends `MENU_SET_MODAL_BLOCKED` on 0<->1; main ref-counts | `renderer/contexts/modalMenuBlock.test.tsx` and `main/menuBlock.test.ts` | Two halves of one wire; keep both. |
| Three-level binary-path fallback | `renderer/contexts/renderConfigContext.test.tsx` and `renderer/contexts/apbsConfigContext.test.tsx` | Both: the providers are separate copies of the logic. If the providers are ever unified, one file goes. |
| LayoutProvider load / save | `renderer/shell/startupResilience.test.tsx` (4 cases) and `renderer/state/layout/LayoutProvider.test.tsx` (3 cases) | No overlap in content (failure paths vs normal paths). The four cases would sit better beside `state/layout`; placement only. |

## 4. Gaps (strong ones only)

1. `shell/useElectronIpc.ts` has no test. It is the renderer end of every native-menu click: it subscribes to `MENU_GENERIC` (payload = channel), to each `MENU_PASS_THROUGH_CHANNELS` entry and to `MENU_OPEN_RECENT`, and reshapes `SCENE_FILE_OPENED` (`d.path`) and `OBJ_FILE_OPENED` into command args. The shared tests pin the channel sets, not that anything listens. One test: a push on `MENU_GENERIC` and on one pass-through channel reaches a command, and unmount unsubscribes.
2. `SceneColorProof` in `commands/useSceneCommands.ts`: `onColorProofingChanged(res.enabled)` makes the menu check follow what the worker reports, not what was asked. `sceneMenuCommands.test.tsx` never asserts it. One test should replace the three deleted ones.
3. `shell/useCueMolBusy.ts`: no test that `busy` becomes true after the delay, nor that it stays false when the worker went idle before the timer fired (`if (cm.isBusy()) setBusy(true)`). The current tests only check that a timer was scheduled. `useBusyCursor.test.tsx` shows fake timers work for this shape.
4. `shell/notifications/notificationStore.ts`: `notificationReducer` is a pure TS state machine with no test anywhere (a persistent or progress item cannot be closed; `add` while the center is open makes no toast and no unread mark; `update` with `reToast`). One table test.
5. `shell/menu/useToolPaletteMenuSync.ts`: it must not push the pre-load default (`if (!loaded) return`), and the payload is `{ toolPalette: { visible: !collapsed } }`. Small, and nothing pins it. `useGuiGateMenuSync.ts` is plain forwarding and needs nothing.

Checked and not gaps: the window close flow, save flow, reveal gate, keybinding dispatcher, undo lock and focus edit routing are all held by the files above.

## 5. Shared boilerplate

- Seven files hand-roll `createRoot` + `act` + container cleanup, and often a private `setupElectronAPI`, instead of `mountTree` / `makeRenderHook` / `setupElectronAPI({ platform })` from `src/renderer/__test__/helpers/testHarness.tsx`: `shell/MenuBar.test.tsx`, `shell/macAppMenu.test.tsx`, `shell/StatusBarBusy.test.tsx`, `shell/useCueMolBusy.test.ts`, `shell/welcomePane.test.tsx`, `shell/menu/contextMenuProvider.test.tsx`, `contexts/logContext.test.tsx`. About 15-25 lines each.
- Twelve files define the same `Wrapper = ({ children }) => createElement(CommandProvider, null, children)`: eight in `commands/` (all but `saveSceneFlow` and `menuActionMap.pureCmdIds`), `shell/menuDispatch`, `shell/keybindings/menuKeyBindings`, `contexts/UndoRedoLockContext`; `commands/saveSceneFlow` and `shell/MenuBar` build the same tree by hand. A `CommandWrapper` export (or `makeCommandHook(fn)`) in the harness would cover it. The "register a catcher for every CmdId" loop appears in `shell/menuDispatch` and `shell/keybindings/menuKeyBindings` and could be the same helper.
- The four-module stub block for menu state (`state/activeView`, `state/workspace`, `features/file-io/useRecentFiles`, `state/layout`) is copied in `shell/MenuBar.test.tsx`, `shell/macAppMenu.test.tsx`, `shell/keybindings/menuKeyBindings.test.tsx`. Both consumers read it through `shell/menu/useMenuBarState`; mocking that one module would replace four `vi.mock` calls per file.
- `findButtonByText` / `clickButton` by visible text is re-implemented in `contexts/dialogContext.test.tsx`, `shell/Toolbar.test.tsx`, `shell/toolbar/undoRedoSplitButton.test.tsx`, and as `byLabel` / `itemByLabel` in `shell/MenuBar.test.tsx` and `shell/menu/contextMenuProvider.test.tsx`. Small; worth a harness helper only if the harness is touched anyway.

Not worth extracting: the eleven `vi.mock` blocks in `commands/toolCommands.test.tsx` (hoisting prevents a loop) and the UI_LOAD / APP_PATH router in the two config-context tests (two files only).

## 6. Totals

| | files now | files after | tests now | tests after | lines now | lines after (approx.) |
|---|---|---|---|---|---|---|
| renderer/shell | 19 | 18 | 99 | 65 | 2662 | 2040 |
| renderer/contexts | 9 | 9 | 40 | 30 | 1224 | 1070 |
| renderer/commands | 10 | 8 | 60 | 45 | 1762 | 1480 |
| **total** | **38** | **35** | **199** | **140** | **5648** | **4590** |

- Runtime test count as Vitest reports it: 227 now -> about 147 after (the menuDispatch loop goes from 28 rows to about 5; the windowMenu table has 4 rows).
- Two of the removed tests are moves to `shared/menuAccel.test.ts`, not deletions, so the suite-wide reduction from this area is 57 tests (78 at runtime).
- The gaps add about 5 tests if all are taken.
- 20 of the 38 files are KEEP untouched. The area is mostly sound; the removals sit in the menu and dialog DOM tests and the forwarding command tests.

## 7. Unsure

1. `menuDispatch.test.tsx` rows. After trimming, the full channel -> command association (for example `menu:save` -> `FileSave` rather than `FileSaveAs`) is pinned nowhere; it is then just the content of `MENU_ACTION_MAP`. I read it as "a constant compared with its copy", which the policy says not to keep. If the owner wants a snapshot of the map, one `toEqual` on the map in `shared/` is the place, not 28 mounted hooks.
2. `dialogContext.test.tsx`. I did not check whether NewTab / FileOpenOption / TextPrompt / ConfirmCloseTab have their own dialog tests (none by that name under `renderer/dialogs/`). If "Cancel -> null" for `FileOpenOptionDialog` is held nowhere else, keeping that one case (4 tests instead of 3) is defensible, because the open flow relies on it ("OpenObjByPath cancelled option dialog loads nothing and leaves no tab" mocks the dialog).
3. `toolCommands.test.tsx` "registers every command in the table". I could not confirm from the source whether the `dialogs` record is typed so that a missing key is a compile error. If it is, this case is type-guaranteed and can go (3 -> 2).
4. `macAppMenu.test.tsx` third case. Deleted here as a constant check; whether the shared / main owner wants a "native builder prepends the app group on darwin" test is their call.
5. `fileCommands.test.tsx` was kept nearly whole. A stricter reading could call "ObjectSaveAs: single object skips the picker" and "SceneReload: scene with no source file does not reload" nice-to-have gates; I kept them as distinct branches of TS-owned flow.


---

# Part 3

# Vitest audit D (part): renderer/state + renderer/hooks

Scope: every `*.test.ts(x)` under `src/renderer/state/` (16 files) and `src/renderer/hooks/` (7 files).
All 23 files were read in full; the modules under test were read where a judgement depended on them
(`useActiveViewState.ts`, `ActiveViewStateProvider.tsx`, `workspaceReducer.ts`, `useMolViewTabTitleSync.ts`,
`useLiveFetch.ts`, `useCueMolEventListener.ts`, `buildSceneCtxPayload.ts`, `sceneCtxActionToCommand.ts`,
`useSceneNodeCommands.ts`, `useSceneTreeController.ts`, `SceneTreeProvider.tsx`, `resolveNodeTarget.ts`,
`useEnsureActiveScene.ts`, parts of `InspectorProvider.tsx` / `WorkspaceProvider.tsx`).
Nothing was run or edited. Line counts "after" are estimates.

Overall: this area is in decent shape. 11 of 23 files are KEEP as they are; no whole file is deleted.
The reduction comes from one real Provider-vs-hook duplicate, forwarding cases in two scene-tree files,
and one over-enumerated gating file.

## 1. Table

| file (relative to src/) | tests now | tests after | action | reason |
|---|---|---|---|---|
| renderer/state/activeView/activeViewState.test.tsx | 6 | 2 | TRIM | 4 cases covered-by ActiveViewStateProvider.test.tsx (the provider runs the real hook); only the two failure fallbacks are unique |
| renderer/state/activeView/ActiveViewStateProvider.test.tsx | 6 | 5 | FOLD | "ignores scene properties it does not mirror" is the negative side of the same filter as "re-reads the scene ..." |
| renderer/state/inspector/InspectorProvider.test.tsx | 11 | 10 | FOLD | "does not subscribe for an animation element" is one assertion that belongs in the anim-element test; the rest are distinct contracts (payload shapes, per-scene memory, masks regression) |
| renderer/state/inspector/resolveNodeTarget.test.ts | 2 | 2 | KEEP | minimal; type whitelist + unknown-id fallback |
| renderer/state/inspector/inspectorSelHistory.test.tsx | 1 | 1 | KEEP | one contract (record only accepted MolSelection writes) |
| renderer/state/layout/LayoutProvider.test.tsx | 3 | 3 | KEEP | drag-storm regression, load, reactive flags; minimal |
| renderer/state/workspace/WorkspaceProvider.test.tsx | 6 | 6 | KEEP | the lifecycle pins named in tritium/CLAUDE.md (activate once / remove once / teardown order / declined prompt / render cost) |
| renderer/state/workspace/workspaceReducer.test.ts | 13 | 10 | TRIM+FOLD | 1 constant check (cannot-fail), 1 same-path-repeat, 2 close cases fold to 1. The rest are TS-owned transitions, not trivial enumeration |
| renderer/state/workspace/useNewSceneAction.test.tsx | 5 | 3 | TRIM+FOLD | bindView pass-through is forwarding (fold into the explicit-name case); cm-null guard is type-forced |
| renderer/state/workspace/resolveOpenTarget.test.ts | 3 | 3 | KEEP | ordering / reject / no-background-reuse; minimal. (front-molview side is held by commands/sceneCommandsAutoScene.test.tsx) |
| renderer/state/workspace/useMolViewTabTitleSync.test.ts | 5 | 3 | TRIM+FOLD | subscription-mask case folds into the refetch case; "no tab belongs to the renamed scene" is the same filter the refetch case already exercises (view 20 of scene 2 not refetched) |
| renderer/state/sceneTree/SceneTreeProvider.test.tsx | 3 | 1 | TRIM | state publish = forwarding of a mocked hook; actions identity covered-by useSceneTreeController.test.tsx (provider passes `actions` through unchanged) |
| renderer/state/sceneTree/useSceneTreeController.test.tsx | 18 | 11 | TRIM+FOLD | 1 pure forwarding test, 1 cannot-fail, several two-sided rules split into 2 tests |
| renderer/state/sceneTree/commands/useSceneNodeCommands.test.tsx | 8 | 6 | TRIM | not just forwarding: single-vs-bulk branching and Copy's "landed" result are TS-owned. Two cases are pure forwarding; one case repeats itself with a second error string |
| renderer/state/sceneTree/commands/sceneCtxActionToCommand.test.ts | 10 | 8 | FOLD | already grouped (about 30 rows in 10 tests); the gates are real. Only the three "object-only" tests fold to one |
| renderer/state/undoRedo/useUndoRedoState.tabSwitch.test.tsx | 4 | 4 | KEEP | regression file (undo state across tab switch); each case a distinct step of the bug |
| renderer/hooks/cuemol/useCueMolEventListener.test.ts | 6 | 4 | FOLD | subscribe / forward / unsubscribe are one lifecycle; race, filter-before-debounce and coalescing stay |
| renderer/hooks/cuemol/useLiveFetch.test.tsx | 3 | 3 | KEEP | stale guard, fallback+onError, filter pass-through (see duplicates) |
| renderer/hooks/sceneContextMenu/buildSceneCtxPayload.test.ts | 20 | 9 | FOLD+TRIM | per-flag gating spread over 6 tests and label formatting over 4; same-path repeats in the regen group |
| renderer/hooks/sceneContextMenu/runObjectSaveFlow.test.ts | 7 | 5 | FOLD | remembered-writer forwarding folds into the save case; ok:false and reject fold into one failure case |
| renderer/hooks/react/useRealtimeDragProp.test.ts | 9 | 8 | TRIM | "anchors a non-drag commit" is covered-by the second half of "tells the commit that the drag previewed ..." |
| renderer/hooks/react/useDebouncedCallback.test.ts | 5 | 5 | KEEP | one case per semantic (trailing, flush/cancel, unmount, leading, identity) |
| renderer/hooks/react/useStaleGuard.test.ts | 3 | 3 | KEEP | minimal |

## 2. Per-file detail (action != KEEP)

### state/activeView/activeViewState.test.tsx (6 -> 2)
`ActiveViewStateProvider` is a thin wrapper that calls the real `useActiveViewState`, so the provider test
exercises the same code with stricter (`toEqual`) payload assertions.
- DELETE "no active molview tab -> all nulls + menu state disabled" -- covered-by ActiveViewStateProvider.test.tsx: "with no molview in front, every mirrored item is disabled".
- DELETE "active molview tab -> fetches all three, updates cache, syncs menu" -- covered-by "with a molview in front, the fetched values are mirrored".
- DELETE "onProjectionChanged updates only viewProjection + sends partial menu state" and "onBgColorChanged updates only sceneBgColor" -- covered-by "a change through a command pushes only that attribute" (which asserts the exact partial payload for projection, bg colour and colour proofing).
- KEEP "failed fetch (rejection) -> all nulls + disabled menu" (fallback; add the missing assertion that the last MENU_UPDATE_STATE is the disabled one -- the title claims it, the body does not check it).
- KEEP "failed `ok: false` projection -> null without throwing" (per-slice tolerant read).
- Optional: move the two survivors into the provider file and delete this file; the provider's hoisted `cm.invokeService` can be overridden per test.

### state/activeView/ActiveViewStateProvider.test.tsx (6 -> 5)
- FOLD "ignores scene properties it does not mirror" into "re-reads the scene when its background or colour proofing changes" (one extra `fire(SEM_SCENE, { propname: 'name' })` -> false). The view test already holds both sides in one case.

### state/inspector/InspectorProvider.test.tsx (11 -> 10)
- FOLD "does not subscribe for an animation element (it owns its SEM_ANIM listener)" into "an anim element is an Animation target with no generic fetch; ..." (one `listener.opts` assertion).
- Everything else stays.

### state/workspace/workspaceReducer.test.ts (13 -> 10)
Verified against the suspicion: these are not one-test-per-action enumerations; most pin a no-churn identity
or a cross-action invariant (`lastMolViewTabId`, both ids from one record).
- DELETE "starts with no tabs and no active tab (the WelcomePane empty state)" -- compares an exported constant with a literal (cannot-fail); the empty state is also asserted at the end of "closing the active tab activates the last remaining one, or nothing".
- DELETE "close then activateView in the same tick does not throw (the window-close sweep)" -- same path as "activateView resolves by view id and is a no-op for a view without a tab" (tab not found -> same state). Keep the window-close-sweep remark as a comment there.
- FOLD "closing an inactive tab leaves the active one alone" into "closing the active tab activates the last remaining one, or nothing".
- Survive: opening adds + both ids ride the record; re-opening only activates; activateView; non-molview in front; close; Settings singleton; setMolViewTitle; reorder; same state for every no-op; lastMolViewTabId.

### state/workspace/useNewSceneAction.test.tsx (5 -> 3)
- FOLD "passes bindView=false to createNewSceneAndView (launch path)" into "with explicit name: ..." (call with `{ name, bindView: false }`); an option passed through unchanged is forwarding.
- DELETE "returns null and skips tab registration when cm is null" -- `cm: AsyncCueMol | null` makes the guard type-forced; nice-to-have.
- Survive: "without name: fetches default ...", "with explicit name ...", "forwards the caller's initialProps instead of the remembered defaults" (documented race).

### state/workspace/useMolViewTabTitleSync.test.ts (5 -> 3)
- FOLD "subscribes for scene name PROPCHG across any scene" into "refetches and updates the title for tabs of the renamed scene" (assert the three masks there).
- DELETE "does nothing when no open tab belongs to the renamed scene" -- same-path-repeat: the refetch case already proves scene 2's view is not touched by a scene-1 event.
- Survive: refetch case, "ignores PROPCHG events whose propname is not \"name\"", "does not update the title when the view is gone (ok:false)".
- Replace the hand-rolled `createRoot` mount and local `flushPromises` with `makeRenderHook` / `flushPromises` from testHarness.

### state/sceneTree/SceneTreeProvider.test.tsx (3 -> 1)
- DELETE "publishes the tree and the selection as state" -- copies fields of a mocked `useSceneTree` into context (forwarding).
- DELETE "the actions keep their identity across a selection and a tree change" -- covered-by useSceneTreeController.test.tsx: "keeps the bundle identity while the selection changes" (the provider hands the controller's `actions` to the context without wrapping it). Extend that controller case with a tree change if the second half is wanted.
- KEEP "mounts the command handlers with the live tree and the active scene" (UNSURE, see section 7).

### state/sceneTree/useSceneTreeController.test.tsx (18 -> 11)
- DELETE "routes the selection gestures straight to useSceneTree" -- forwarding (`select` -> `setSelectedId`, etc.).
- DELETE "registers under the id ScenePane tags its wrapper with" -- cannot fail independently: `mountScope` throws in every other clipboard test when the scope is missing.
- FOLD "a double-click opens the inspector" into "visibility and property act on the row they were given" (same command, same args).
- FOLD "focus fits the whole multi-selection together" into "focus needs an active molview".
- FOLD "opens and closes the editor" into "routes a row through renameNode (keyed by node id)" (begin -> editingNodeId -> commit -> renameNode called and editor closed).
- FOLD "ignores synthesised rows and non-persistable node types" into "persists object / rendGroup rows via setNodeUiCollapsed".
- FOLD "does NOT delete when the copy was refused" into "cuts by copying first and deleting only once the copy landed" (two sides of one rule; keep the comment).
- Survive (11): bundle identity; context menu gets the live selection; visibility/property/double-click; Delete multi vs row; Add by row type; focus; rename; expand persistence; copy; cut; paste.

### state/sceneTree/commands/useSceneNodeCommands.test.tsx (8 -> 6)
- DELETE "rename opens the inline editor rather than a dialog" -- forwarding (`beginInlineRename(id)`).
- DELETE "selectMol passes the kind the menu picked" -- forwarding.
- TRIM "reports UXP's wording for a refused multi-copy, and says it did not land": drop the second scenario (`h2`, a different error string through the same path).
- Survive: visibility single vs selection; delete bulk vs single; copy reports landed; refused multi-copy; paste by target id (incl. unknown id); inspector target resolved against the live tree.

### state/sceneTree/commands/sceneCtxActionToCommand.test.ts (10 -> 8)
- FOLD "selectMol is object-only", "Save As names the right-clicked object, so no picker is needed" and "the object-only entries are gated" into one "object-only entries" test (move the selectMol rows out of the node-operations describe).
- Everything else stays. Verified against the suspicion: rows are already grouped and each group ends with its gate; `features/scene/useSceneContextMenu.test.tsx` passes through four rows indirectly but this file is the owner of the table.

### hooks/cuemol/useCueMolEventListener.test.ts (6 -> 4)
- FOLD "subscribes with the supplied filter args on mount", "forwards events to the handler when no debounce is set" and "removes the listener on unmount with the resolved cbid" into one lifecycle test (subscribe args -> two events forwarded -> unmount removes cbid 101).
- Survive: lifecycle; "still removes the listener when addEventListener resolves after unmount"; "filtered events are discarded without consuming the debounce window"; "coalesces events within the debounce window into one handler call".
- Replace the hand-rolled mount / `flushPromises` with testHarness.

### hooks/sceneContextMenu/buildSceneCtxPayload.test.ts (20 -> 9)
- `nodeMenuLabel` (4 -> 1): fold the four label cases into one table test (label text is close to "visual"; one test keeps the `Untitled` fallback).
- gating (6 -> 1): one table test, row = node (object MolCoord, object MolSurfObj, renderer simple, `*selection`, `*namelabel`, `atomintr`, `isosurf`, rendGroup, scene), expected = the flag set via `toMatchObject`. Each flag is a distinct rule so a table is legitimate; it also picks up `canEditInteractions`, which nothing asserts today.
- regen (4 -> 2): fold "keeps the item visible but disabled when the origin molecule is gone" into "enables the item from the pre-fetched canRegen flag" (same path, other value); fold "does not pre-fetch for non-MolSurfObj object rows" into "object node only pre-fetches getObjectPaintInfo ..." below; keep "degrades to disabled when the pre-fetch throws".
- pre-fetch dispatch (6 -> 5): DELETE "skips all pre-fetches when cm is null but still returns gates" (type-forced guard, nice-to-have). Keep renderer fan-out, `*selection` skips paint, object pre-fetch, scene pre-fetch, paint-rows clipboard.

### hooks/sceneContextMenu/runObjectSaveFlow.test.ts (7 -> 5)
- FOLD "forwards the remembered writer as preferredWriter" into "writes the file and persists the writer actually used" (same fixture; add the `getObjectSaveInfo` assertion).
- FOLD "reports an error when saveObjectToFile rejects" into "treats ok:false as an error and does not remember the writer" (two fixtures, one outcome).
- Survive: default-writer fallback; save + persist; failure; cancelled; no-writer.

### hooks/react/useRealtimeDragProp.test.ts (9 -> 8)
- DELETE "anchors a non-drag commit (arrow / text) on the current committed value" -- covered-by "tells the commit that the drag previewed, so a release on the starting value can still restore" (its last step is a release without `onDragStart`, asserting anchor = committed and previewed = false).

## 3. Cross-file duplicates

| contract | files | owner |
|---|---|---|
| MENU_UPDATE_STATE payloads: no molview / molview in front / partial push from a command | state/activeView/activeViewState.test.tsx and state/activeView/ActiveViewStateProvider.test.tsx | Provider test (stricter payloads, also holds the event path). Hook file keeps only the two failure fallbacks |
| scene-tree actions bundle keeps its identity | state/sceneTree/SceneTreeProvider.test.tsx and state/sceneTree/useSceneTreeController.test.tsx | controller test |
| listener `filter` runs before the debounce | hooks/cuemol/useCueMolEventListener.test.ts ("filtered events are discarded ...") and hooks/cuemol/useLiveFetch.test.tsx ("a listener filter runs before the debounce ...") | semantics: useCueMolEventListener. The useLiveFetch case only proves `filter` is passed to the listener; kept because no consumer test in this area would notice a dropped `filter: l?.filter` and that exact placement is a documented past bug (UNSURE) |
| a row id resolves to an inspector target | state/inspector/resolveNodeTarget.test.ts and useSceneNodeCommands.test.tsx ("opening a row in the inspector resolves it against the live tree", which runs the real resolver) | resolveNodeTarget owns the type whitelist; the command test owns "unknown id never reaches showNode". Small, keep both |
| ctx action -> command rows `show`, `paintRend`, `multiHide`, non-applicable | state/sceneTree/commands/sceneCtxActionToCommand.test.ts and features/scene/useSceneContextMenu.test.tsx (other area) | table file owns the rows; the hook test should hold one dispatch case plus dismiss, not re-list rows (for that area's auditor) |

Not duplicates (checked): workspaceReducer vs WorkspaceProvider (transitions vs side effects, as the provider
file header states); InspectorProvider vs inspectorSelHistory (different contract); useUndoRedoState.tabSwitch
has no sibling in this area.

## 4. Gaps (strong only)

1. `state/inspector/InspectorProvider.tsx` `fetchProps`: the stale-response guard (`if (targetRef.current !== t) return`) is not pinned. Show node A (slow fetch), then node B; A's late answer must not replace B's entries/header.
2. `state/activeView/useActiveViewState.ts` `refresh`: the tab-switch guard (`scopeRef.current.activeMolViewId !== viewId`) is not pinned. A fetch for view 5 that resolves after the switch to view 7 must not write the cache or push MENU_UPDATE_STATE. tritium/CLAUDE.md names this race.
3. `state/workspace/WorkspaceProvider.tsx` `closeTab`: when `cm.removeView` rejects, the tab record is still dropped and `closeTab` resolves true (the `try/catch`). No case covers a failing teardown; a change that lets the rejection escape would leave an unclosable tab.
4. `hooks/sceneContextMenu/buildSceneCtxPayload.ts`: the renderer and scene pre-fetch `catch` fallbacks are unpinned (only the object one is). One case with a throwing `getRendererStyleEntries` is enough. Minor: `canEditInteractions` has no assertion (picked up by the table fold above).

## 5. Shared boilerplate

- Listener-capturing fake `cm` (`addEventListener` that stores `fire`, `removeEventListener`, often `invokeService`) is hand-rolled in 4 files here: hooks/cuemol/useCueMolEventListener.test.ts, hooks/cuemol/useLiveFetch.test.tsx, state/workspace/useMolViewTabTitleSync.test.ts, state/undoRedo/useUndoRedoState.tabSwitch.test.tsx (and a non-capturing one in WorkspaceProvider.test.tsx). testHarness.tsx has no such helper; a `makeEventCm()` returning `{ cm, listeners, fire(scope?) }` there would save about 15 lines per file and likely more across the suite.
- hooks/cuemol/useCueMolEventListener.test.ts and state/workspace/useMolViewTabTitleSync.test.ts hand-roll `createRoot` mounting and a local `flushPromises`; both exist in `src/renderer/__test__/helpers/testHarness.tsx` (`makeRenderHook`, `flushPromises`). About 25 lines each.
- The `vi.mock('.../useCueMolEventListener')` "capture the opts" stub appears in ActiveViewStateProvider.test.tsx and InspectorProvider.test.tsx only (2 files) -- not worth extracting.
- The 2-line `node()` SceneTreeNode factory appears in 5 files; too small to matter.

## 6. Totals

| | files now | files after | tests now | tests after | lines now | lines after (approx.) |
|---|---|---|---|---|---|---|
| state/ | 16 | 16 | 104 | 78 | 2601 | 2255 |
| hooks/ | 7 | 7 | 53 | 37 | 1034 | 890 |
| total | 23 | 23 | 157 | 115 | 3635 | 3145 |

No `it.each` is used in these files today. Adding the four gap tests would bring the total to about 119.
With the optional move of the two activeViewState survivors into the provider file, files after = 22.

## 7. Unsure

- SceneTreeProvider.test.tsx "mounts the command handlers with the live tree and the active scene": strictly prop wiring, but it is the only unit test that would notice the scene commands not being mounted. Kept; deleting the whole file is defensible if a launch/E2E check is considered the owner.
- useLiveFetch "a listener filter runs before the debounce": kept as a pass-through pin for a documented past bug, although the semantics are owned by useCueMolEventListener.test.ts.
- useSceneTreeController "hands the context menu the live selection": half forwarding; kept because the multi-selection menu depends on it and I did not confirm another owner.
- buildSceneCtxPayload label tests: folded to one table rather than deleted; if main's menu-builder test (outside this area) already asserts the header label, the label test can go entirely.


---

# Part 4

## Part: utils / data / plugin-host / input / crash / viewInputConfig

### Table

| file (relative to src/) | tests now | tests after | action | reason |
|---|---|---|---|---|
| renderer/utils/classifyDropFile.test.ts | 13 | 13 | KEEP | each case is a distinct rule (synthetic rows ignored, compound ext, obj-before-scene, contentFirst, MIME deny list, fail-open) |
| renderer/utils/commandRecall.test.ts | 4 | 4 | KEEP | state machine owned by TS (draft stash) |
| renderer/utils/createDialogPrefs.test.ts | 2 | 2 | KEEP | round trip + tolerant-read fallback, already minimal |
| renderer/utils/editClipboard.test.ts | 14 | 14 | KEEP | every case is a separate routing branch (field vs scope vs last-scope memory vs modal); several are regression-shaped |
| renderer/utils/fireService.test.ts | 3 | 1 | FOLD | forwarding + type-guaranteed (`void` return); only the rejection policy is a contract |
| renderer/utils/localStorageJSON.test.ts | 6 | 4 | FOLD | three fallback cases are one rule (unset / malformed / guard reject) |
| renderer/utils/logFilter.test.ts | 11 | 6 | FOLD | `parseFilter` is only used by `applyLogFilter` (sole consumer features/log/LogPanel.tsx calls applyLogFilter); parse cases repeat what the apply cases already pass through |
| renderer/utils/selectAllScope.test.ts | 4 | 4 | KEEP | priority contract, 4 distinct branches |
| renderer/data/hatchSpec.test.ts | 11 | 11 | KEEP | text <-> record wire format, round trip, unknown-key survival, kind filtering; dense, no repeats |
| renderer/data/newSceneDefaults.test.ts | 4 | 3 | TRIM | one same-path repeat |
| renderer/data/renderBackendsRegistry.test.ts | 7 | 4 | TRIM | three cases compare literal labels / group names of a constant table (visual / constant-vs-constant) |
| renderer/data/renderSizeUnits.test.ts | 14 | 5 | FOLD | per-unit cases repeat one formula; one case pins a literal constant |
| renderer/data/viewportTools.test.ts | 5 | 1 | FOLD | 3 of 5 are type-guaranteed or cannot fail (`TOOL_BY_ID` is `Object.fromEntries(TOOLS...)`, category is a union type) |
| renderer/plugin-host/pluginChannels.test.ts | 1 | 1 | KEEP | wire prefix contract |
| renderer/plugin-host/PluginProvider.test.tsx | 10 | 9 | TRIM | one pure case repeated at provider level |
| renderer/plugin-host/startupGate.test.ts | 2 | 2 | KEEP | once-per-launch + timeout, minimal |
| renderer/input/inputDeviceDetector.test.ts | 7 | 5 | TRIM | constructor getter + a reset case that cannot detect a missing state clear |
| renderer/input/wheelDeviceClassifier.test.ts | 5 | 5 | KEEP | each case is one classification rule |
| renderer/crash/crashReporter.test.ts | 7 | 4 | FOLD | DOM mount / subscriber notification are asserted again by first-wins and by crashSeverity |
| renderer/crash/crashSeverity.test.ts | 6 | 5 | TRIM | first-fatal-wins is owned by crashReporter.test.ts |
| renderer/crash/errorBoundary.test.tsx | 2 | 1 | FOLD | same mount, two asserts |
| renderer/viewInputConfig.test.ts | 7 | 5 | TRIM | two cases assert a literal default constant |

Subtotal: 22 files -> 22 files; 145 tests -> 109 tests; ~2,150 lines -> ~1,850 lines.

### Details for non-KEEP files

**renderer/utils/fireService.test.ts (3 -> 1)**
- Drop `forwards (name, args) to cm.invokeService` (forwarding) and `returns void (fire-and-forget, does not surface the promise)` (type-guaranteed: the signature returns `void`).
- Keep `logs a warning on rejection and does not throw`; add `toHaveBeenCalledWith('showSymmRenderer', args)` to it so the pass-through is still observed once.

**renderer/utils/localStorageJSON.test.ts (6 -> 4)**
- Fold `returns the fallback when the key is unset`, `... malformed JSON`, `... guard rejects the parsed value` into one "falls back when unset / malformed / rejected".
- Keep `round-trips a typed value via saveJSON`, `lets the guard return a sanitised value`, `removeKey clears the stored payload`.

**renderer/utils/logFilter.test.ts (11 -> 6)**
- `parseFilter`: fold the four cases into one (`splits whitespace and routes tokens...` extended with a mixed-case token and a bare `!`); drop `returns empty arrays for an empty filter` (covered by `applyLogFilter: returns the input unchanged for an empty filter`).
- `applyLogFilter`: keep `returns the input unchanged for an empty filter`, `keeps only lines containing every include token`, `combines include and exclude in the same query`, `preserves trailing newline...`. Drop `excludes lines that contain any exclude token` (covered by the combine case), `matches case-insensitively` (every other case already matches lower-case tokens against upper-case lines), `returns empty string when no line matches` fold into the include case as one extra expect.

**renderer/data/newSceneDefaults.test.ts (4 -> 3)**
- Drop `expands a chosen preset into the properties behind it` (same path as `expands the factory defaults to High AA / Medium AO`, other table rows). Keep the other three.

**renderer/data/renderBackendsRegistry.test.ts (7 -> 4)**
- Drop `registers the povray, umbreon and umbreon NPR backends` (ids are a typed union; labels are visual), `names umbreon's supersampling group after what it holds` and `keeps edge lines on/off in the Edges group, not Quality` (literal group names of a constant table = visual). UNSURE on the supersampling one: its comment cites an issue; if the owner counts that as "broke in the past", keep it (then 5).
- Keep the NPR "raytracing and AO only" case and the three table invariants (lighting patch keys exist, props belong to declared groups, no key collision with common props).

**renderer/data/renderSizeUnits.test.ts (14 -> 5)**
- `sizeUnitToPx` 4 -> 1 table case (px / in / mm / cm).
- `pxToSizeUnit` 4 -> 1 (inverse for each unit plus px rounding).
- `pixelImageSize` 4 -> 2: one "applies unit + DPI" (in or mm; px passthrough folded in), keep `clamps to at least 1 pixel`.
- `SIZE_UNIT_FIELD_META`: drop `keeps px ranging 100..10000` (literal constant); keep `sizes every unit step so one drag spans min..max` (regression: the original 1px step).

**renderer/data/viewportTools.test.ts (5 -> 1)**
- Keep one case "ids and shortcuts are unique" (merge the first two).
- Drop `all TOOLS entries have a valid category` (type-guaranteed by `ToolCategory`), `TOOL_BY_ID contains every tool in TOOLS` (cannot fail: derived with `Object.fromEntries`), `CATEGORY_ORDER includes all used categories` (CATEGORY_ORDER lists the whole union; fails only if the union grows, which is a compile-time concern only if typed as a tuple -- UNSURE, cheap to keep folded into the surviving case).

**renderer/plugin-host/PluginProvider.test.tsx (10 -> 9)**
- Drop `keeps an alwaysEnabled plugin on whatever is stored for it` (pure) -- covered by `PluginProvider: applies the stored choices, and ignores one for an always-on plugin`.

**renderer/input/inputDeviceDetector.test.ts (7 -> 5)**
- Drop `seeds to the given device` (getter; every other case starts from a seed).
- Drop `reset re-seeds and clears state`: it resets to the same device it started from and never feeds a wheel afterwards, so it passes even when reset clears nothing. Either delete or rewrite to detect the latch clear (gesture at t, reset, then a MOUSE streak inside the TTL must reach 'mouse').

**renderer/crash/crashReporter.test.ts (7 -> 4)**
- Drop `mounts the DOM-direct fallback on the first report` (asserted inside `first-wins: a second report does not re-mount or re-IPC` and by crashSeverity `%s mounts the fallback overlay`).
- Drop `notifies subscribers on first report` (covered by crashSeverity `subscribers are notified for a fatal crash only`).
- Fold `does not throw when electronAPI is absent` + `does not throw when electronAPI.invoke rejects` into one.
- Keep `forwards the first report to electronAPI.invoke(IPC.CRASH_REPORT)`, `first-wins...`, `invokes a late subscriber synchronously with the stored payload`.

**renderer/crash/crashSeverity.test.ts (6 -> 5)**
- Drop `still reports only the first fatal crash` (covered by crashReporter.test.ts `first-wins: a second report does not re-mount or re-IPC`).

**renderer/crash/errorBoundary.test.tsx (2 -> 1)**
- Merge `renders CrashOverlay when a child throws` into `calls CrashReporter.report with source=react-error-boundary and componentStack` (one mount, both asserts).

**renderer/viewInputConfig.test.ts (7 -> 5)**
- Drop `defaults to mouse` and `defaults to auto` (literal constants; the default is already observed by `normalize...(undefined)` in the two normalize cases).

### Cross-file duplicates (this part)
- First-fatal-report-wins: crash/crashReporter.test.ts `first-wins...` and crash/crashSeverity.test.ts `still reports only the first fatal crash`. Owner: crashReporter.test.ts.
- Subscriber notification on a fatal report: crashReporter `notifies subscribers on first report` and crashSeverity `subscribers are notified for a fatal crash only`. Owner: crashSeverity.test.ts (it also pins the non-fatal half).
- alwaysEnabled beats a stored `false`: PluginProvider.test.tsx pure case and provider case. Owner: the provider case.
- `pixelImageSize` lives in worker/server/services/renderjob/backends/RenderBackend but is tested only here (data/renderSizeUnits.test.ts); no duplicate, just note the owner is a worker module.

### Gaps (this part)
- crash/installGlobalCrashHandlers (the funnel from `window.onerror` / `unhandledrejection` to `report()` with the right `source`) has no test here; crashSeverity pins what happens per source but nothing pins that the handlers tag the source correctly. Worth one case if no test elsewhere covers it (not verified outside this area).
- inputDeviceDetector `reset` clearing the trackpad latch is not actually pinned (see above).
