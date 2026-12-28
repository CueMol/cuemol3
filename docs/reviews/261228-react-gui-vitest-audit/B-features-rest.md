# Audit B: renderer/features (all except inspector, coloring, density, animation)

Scope: 51 test files under `renderer/features/` (render 13, molview 10, scene 10, selection 3, file-io 3, settings 5, camera 4, actions 1, styles 1, update 1). All 51 were read in full. Source modules were read where needed to decide whether a test pins TS-owned logic (`useSceneTree.ts`, `hooks/sceneTree/useSceneTree{Node,Renderer}Ops.ts`, `useNaviContextMenu.ts`, `usePickClickHandler.ts`, `useActiveTool.ts`). Nothing was run.

Counting: `it(` / `test(` by reading; an `it.each` or a `for` loop over a case table counts as 1 (row count noted). Under that rule the area has **374 tests in 51 files, 9,526 lines**. Runtime case count is higher (about 420) because of `useSceneTree.test.tsx` (22-row loop) and `NaviContextMenu.test.tsx` (15 `it.each` rows).

On the suspicion in the brief: partly confirmed, not uniformly.
- Exact-`invokeService`-arg forwarding: confirmed in `scene/useSceneTree.test.tsx` (16 of 22 wire rows are plain forwarding typed by `ServiceMap`) and `molview/NaviContextMenu.test.tsx` (a 1:1 transcript of a `switch`). Not confirmed for render, file-io, camera: their arg assertions pin real TS decisions (which source, which preference, complete order, flag value).
- Same path with different values: confirmed widely (`useRenderSettings`, `selStrFromTree`, `labelFont`, `useActiveTool`, `useSettingsPaneNav`, `useSystemFonts`).
- DOM structure / class names: confirmed in `renderSettingsPane`, `imageSettingsPanel`, `renderPanel`, `ViewportToolPalette`, `settingRow`, `atomLabelPreview`, `scenePaneVisibility` (first test), `ViewPane` (2 tests).

## 1. Per-file table

| file (relative to src/) | tests now | tests after | action | reason |
|---|---|---|---|---|
| renderer/features/render/useRenderSettings.test.ts | 41 | 25 | FOLD + TRIM | TS-owned state machine, worth keeping, but 16 cases are same-path-repeat (one setter, another table value) or covered by a later superset test |
| renderer/features/render/renderwindow/renderSettingsPane.test.tsx | 19 | 8 | TRIM + FOLD | 5 tests are visual (class names, which tab shows which label); paired positive/negative cases fold |
| renderer/features/render/renderwindow/useSceneSettingsSync.test.ts | 1 | 1 | KEEP | load-never-writes, debounce = one write, echo loop guard; already one dense test |
| renderer/features/render/sceneRenderSettings.test.ts | 3 | 3 | KEEP | round trip, tolerant-read fallback, numeric-enum mapping |
| renderer/features/render/imageSettingsPanel.test.tsx | 4 | 0 | DELETE | all four are visual (row count, unit suffix, combobox present, labels absent); the one rule (movie mode drops unit/DPI) is covered by renderSettingsPane "adds the Movie section in movie mode and drops unit / DPI" (RenderImageTab renders this panel) |
| renderer/features/render/renderImageViewer.test.tsx | 9 | 7 | FOLD | regressions with documented history; three pinch-zoom cases are one path |
| renderer/features/render/renderPanel.test.tsx | 7 | 2 | TRIM + FOLD | 4 visual / plain prop forwarding; enabled/disabled pair folds |
| renderer/features/render/renderResultExport.test.tsx | 5 | 4 | FOLD | payload shapes are a contract; the two pure-function tests are one rule table |
| renderer/features/render/useHatchTemplate.test.ts | 4 | 4 | KEEP | fetch gating, stale reply drop, failure path: four distinct rules |
| renderer/features/render/useMovieOutputPrefs.test.ts | 11 | 9 | FOLD + TRIM | tolerant read + persistence; two unknown-enum cases fold, one case is a subset of another |
| renderer/features/render/useRenderJob.test.ts | 5 | 5 | KEEP | job state machine; owns the `renderStart` / `renderCancel` payloads |
| renderer/features/render/useRenderWindowBridge.test.ts | 13 | 11 | FOLD + TRIM | cross-window wire contract; two start-source cases fold, one view-size case is a subset |
| renderer/features/render/useRenderWindowClient.test.ts | 16 | 12 | FOLD + TRIM | wire contract + history state machine; ordering pair and start pair fold, one case is a subset |
| renderer/features/molview/NaviContextMenu.test.tsx | 17 (29 runtime) | 8 | FOLD | action -> service `switch` transcribed case by case; one table test holds it |
| renderer/features/molview/rectSelectOverlay.test.tsx | 10 | 7 | FOLD | bounds normalisation and click/drag routing are TS-owned; paired cases fold |
| renderer/features/molview/useActiveTool.test.ts | 10 | 3 | TRIM + FOLD | initial value, setter, "unknown key" are getter/setter/cannot-fail; case and modifier pairs fold |
| renderer/features/molview/useBondEditClickHandler.test.tsx | 5 | 1 | TRIM | 4 of 5 re-test `usePickClickHandler` (shared with measure); only the payload/service names are this hook's |
| renderer/features/molview/useMeasureClickHandler.test.tsx | 5 | 4 | FOLD | becomes the owner of the shared pick-handler contract; LBTN yes/no fold |
| renderer/features/molview/useNaviClickHandler.test.tsx | 8 | 4 | FOLD | button-bit routing is a contract with C++ InDevEvent; branches fold per event |
| renderer/features/molview/useHoverInfoHandler.test.tsx | 3 | 3 | KEEP | throttle / latest-wins / stale-drop state machine; already minimal |
| renderer/features/molview/useViewXform.test.ts | 3 | 2 | TRIM | listener removal is owned by `useCueMolEventListener` |
| renderer/features/molview/ViewPane.test.tsx | 8 | 4 | TRIM | section titles and "no Background control" are visual; mount fetch is covered by useViewXform; Perspective toggle is forwarding |
| renderer/features/molview/ViewportToolPalette.test.tsx | 8 | 2 | TRIM + FOLD | 6 are visual (button count, classes, separators, aria-labels, prop re-render) |
| renderer/features/scene/useSceneTree.test.tsx | 16 (37 runtime) | 9 (14 runtime) | TRIM + FOLD | 16 of 22 wire rows are plain forwarding; selection cases repeat one path |
| renderer/features/scene/useSceneTree.staleFetch.test.tsx | 1 | 1 | KEEP | named regression (B4); see cross-file duplicates |
| renderer/features/scene/InlineRenameInput.test.tsx | 3 | 1 | FOLD + TRIM | Enter/Escape fold; `inputRef` exposure is type-guaranteed |
| renderer/features/scene/scenePaneDnd.test.tsx | 2 | 2 | KEEP | drop -> `MoveSceneNodeArgs` payload; second pins a documented hitbox regression (ADR-0001) |
| renderer/features/scene/scenePaneKeyNav.test.tsx | 9 | 4 | TRIM + FOLD | up/down, Home/End belong to `h3-kit/list/useListKeyNav.test.ts`; Delete and rename guard duplicate scenePaneRenameKeys |
| renderer/features/scene/scenePaneRangeSelect.test.tsx | 5 | 4 | FOLD | two fallback cases are one rule |
| renderer/features/scene/scenePaneRenameKeys.test.tsx | 5 (7 runtime) | 3 | FOLD | named regression; guard cases fold into one, pass-through cases into one |
| renderer/features/scene/scenePaneVisibility.test.tsx | 2 | 1 | TRIM | first test is class names / svg path (visual); the tristate rule is held behaviourally by the second |
| renderer/features/scene/sceneTreeStability.test.tsx | 2 | 1 | FOLD | one identity contract |
| renderer/features/scene/useSceneContextMenu.test.tsx | 5 | 3 | TRIM | two cases re-check the mapping owned by `sceneCtxActionToCommand.test.ts` |
| renderer/features/selection/molStruct/selStrFromTree.test.ts | 18 | 5 | FOLD | TS-owned selection grammar; every case is a row of one of four rule tables |
| renderer/features/selection/MolStructPane.test.tsx | 1 | 1 | KEEP | paging regression (main-thread block) |
| renderer/features/selection/SelectionPane.test.tsx | 10 | 6 | FOLD + TRIM | selector population is forwarding; apply/history and disabled-state cases fold |
| renderer/features/file-io/useFileDrop.test.tsx | 9 | 5 | TRIM + FOLD | three batch cases duplicate `useOpenFilePaths.test.tsx` under the same titles |
| renderer/features/file-io/useOpenFilePaths.test.tsx | 13 | 9 | FOLD + TRIM | owner of the batch contract; basename pair folds, two single-instance policy cases are subsets of the shared-mutex case |
| renderer/features/file-io/useShellOpenFiles.test.tsx | 9 | 5 | FOLD + TRIM | three gate cases fold; empty queue and unsubscribe are nice-to-have |
| renderer/features/settings/settings/atomLabelPreview.test.tsx | 1 | 0 | DELETE | visual (inline style of a preview); the string is owned by `labelFont.test.ts` |
| renderer/features/settings/settings/labelFont.test.ts | 7 | 1 | FOLD | one format rule (C++ `setupFont` parity), seven values -> one table |
| renderer/features/settings/settings/settingRow.test.tsx | 7 | 2 | TRIM + FOLD | self-described smoke test; mostly "uses h3-kit class X" |
| renderer/features/settings/settings/useSettingsPaneNav.test.ts | 3 | 1 | FOLD | one persistence path, three fields |
| renderer/features/settings/useSystemFonts.test.ts | 7 | 2 | FOLD | list building = one table, fallback = one table |
| renderer/features/styles/styleCtxActionToCommand.test.ts | 2 | 2 | KEEP | minimal mapping table |
| renderer/features/update/updateFlow.test.tsx | 5 | 5 | KEEP | two shipped bugs pinned; reducer case is the only test of `notificationStore` (see section 3) |
| renderer/features/actions/actionHistoryPane.test.tsx | 2 | 2 | KEEP | "looking never moves the undo stack" + `goToStep` table |
| renderer/features/camera/CameraPane.test.tsx | 5 | 3 | TRIM + FOLD | list rendering is visual/forwarding; button gating folds into the flag test |
| renderer/features/camera/cameraDragDrop.test.tsx | 5 | 4 | FOLD | "complete order" payload contract; two end-of-list cases fold |
| renderer/features/camera/cameraInspectorLink.test.tsx | 2 | 2 | KEEP | two-way selection sync across a boundary |
| renderer/features/camera/useCameraCtxMenu.test.tsx | 3 | 3 | KEEP | menu payload shape + only test of the camera action mapping |

## 2. Details for files with action != KEEP

### render/useRenderSettings.test.ts (41 -> 25)
`describe('useRenderSettings')` 18 -> 7:
- FOLD into one "default backend" test: "starts on the default backend with common + backend props", "defaults to umbreon when the build supports it", "a backend the scene names is kept and counts as chosen". The resolution rule itself is owned by sceneRenderSettings.test "falls back to the C++ default on an invalid or missing value and reports it" (which asserts umbreon-unavailable -> povray, `""` -> umbreon with `backendExplicit:false`); the hook test only needs to show `loadFromScene` carries it.
- DELETE "handleChange updates a common setting value" and "handleChange updates a backend-specific setting value": covered-by "setBackend keeps common settings but resets backend-specific ones" (performs both edits and asserts both lists).
- DELETE "getSnapshot returns the current settings" and "restore loads settings from a snapshot": covered-by "restoring a snapshot reports the steps its values match" and "restores an edited look from a snapshot and keeps it when the template arrives" (both do getSnapshot -> restore).
- KEEP "setBackend keeps common settings but resets backend-specific ones".
- FOLD "applyPreset sets the preset label, image size and dpi" + "a manual size edit resets the preset to Custom" -> one. KEEP "the \"Current view\" preset uses the supplied dynamic size". DELETE "applies a movie video-resolution preset (exact pixels, no DPI change)" (same-path-repeat with another preset-table row). FOLD "movie mode starts on the QVGA preset" + "still mode returns to its default preset (1200x1200)" -> one mode-switch test.
- FOLD "changing the unit reprojects width/height via DPI...", "switching the unit back to px restores...", "unit conversion uses the current DPI" -> one round trip at a non-default DPI. KEEP "applyPreset resets the unit to px".

`quality axes` 14 -> 9:
- KEEP "starts on the default method with every axis at its default step", "setLighting switches the method exclusively", "switching method applies that method's ladder at its selected step", "applyViewCamera defaults the projection to the target view", "switching the lighting method leaves the shared axes alone", "restoring a snapshot reports the steps its values match", "picking a direct method writes the Lights defaults back", "switching backend resets the axes".
- DELETE "the shadow axis is independent of the depth-cue method": covered-by "switching the lighting method leaves the shared axes alone" (superset).
- FOLD "editing a prop off the ladder drops only that axis to Custom" + "editing a prop back onto a step reports that step again" + "editing a look setting no axis owns keeps every axis" -> one Custom-derivation test.
- DELETE "the supersampling axis sets the grid factor only" and "the GI lighting axis trades the headlight for gathered ambient": same-path-repeat of `setQualityStep` with other ladder rows; the values are data-table constants. (Lower confidence: see Unsure.)

`NPR backend` 2 -> 2, `hatch look` 6 -> 6, `scene sync` 1 -> 1: keep.

### render/renderwindow/renderSettingsPane.test.tsx (19 -> 8)
- DELETE "opens on the Image tab: size + output, no backend groups", "switches to the Render tab...", "returns to the Image tab when Image is selected again": visual (which labels sit on which tab); tab switching is exercised by every surviving test through `selectTab`.
- DELETE "titles the pane with the shared panel-header role", "puts the tab strip in the shared mode-bar role": visual (class names). The file argues the class is the mechanism; that is exactly what `lint:style` / `inspect-ui` own.
- FOLD "has no Movie section in still mode" + "adds the Movie section in movie mode and drops unit / DPI" -> one.
- FOLD "offers the location as a radio group, not a segmented control" + "switches back to the app-managed folder when Temporary is picked" -> one (radio -> `onUseCustomDir` / `onUseTempDir`); drop the "no Custom button" assertion.
- FOLD "shows the temporary folder read-only, with a note about its lifetime" + "lets a custom folder be edited and flags it while empty" -> one (readOnly / aria-invalid derived from `useTempDir`); drop the `.movie-settings-hint` assertions.
- FOLD "hides output settings Umbreon does not honor" + "keeps them for the POV-Ray backend" -> one.
- FOLD "offers the tab only with the editor props" + "shows the layers and the shading section on the tab, not on the Render tab" -> one; keep the gating and the layer-row count, drop the label list.
- KEEP "wires the add button and gates Reset on an edited look", "shows the Render tab multipliers as effective values, only when they are not 1" (TS-owned arithmetic), "hides fields a layer kind ignores and flags a pitch pinned at the minimum" (TS-owned minimum-pitch rule).
- DELETE "shows the load status while the template is missing": the state is owned by useHatchTemplate.test "reports a failed load without touching the settings"; showing the string is visual.

### render/imageSettingsPanel.test.tsx (4 -> 0, DELETE)
All four titles go. Surviving holder of the only rule: renderSettingsPane "adds the Movie section in movie mode and drops unit / DPI".

### render/renderImageViewer.test.tsx (9 -> 7)
- FOLD "zooms in on a pinch (ctrl+wheel) and suppresses the browser page zoom" + "zooms out on the opposite pinch direction" + "treats cmd/ctrl + wheel as zoom too" -> one.
- KEEP the rest (fit before paint, same-size keeps zoom, size change rescales, anchored zoom, plain wheel untouched, limits).

### render/renderPanel.test.tsx (7 -> 2)
- FOLD "disables every render control when not renderable" + "enables every render control and fires onStart when renderable" -> one.
- KEEP "shows Stop (never gated by renderable) while a job is active".
- DELETE "hides the Render Settings shortcut when onOpenSettings is omitted", "hides the dropdown when no backend is supplied", "shows the log without a disclosure step and hosts no settings columns" (visual), "renders the backend dropdown and reports a pick" (forwarding of a select's value to a callback).

### render/renderResultExport.test.tsx (5 -> 4)
- FOLD "exports the frame under the slider once one is shown" + "exports the archived render for a still, whatever the frame index" -> one table over `exportImageRef` / `exportFileName`.

### render/useMovieOutputPrefs.test.ts (11 -> 9)
- FOLD "ignores a stored format this build no longer knows" + "restores the rate control and drops an unknown quality" -> one unknown-enum fallback test.
- DELETE "goes back to the app-managed folder on demand": covered-by "restores the folder last named when the temporary folder is left again" (calls `selectTempDir` and asserts the temp path).

### render/useRenderWindowBridge.test.ts (13 -> 11)
- FOLD "EXEC start uses the explicit source sent by the render window" + "EXEC start without a source falls back to the active view" -> one.
- DELETE "VIEW_SIZE_REQUEST replies with the canvas pixel size": covered-by "measures the molview canvas, not whichever canvas comes first" (same reply shape plus the decoy).

### render/useRenderWindowClient.test.ts (16 -> 12)
- FOLD "subscribes to state pushes before sending the sync command" + "subscribes to the mode push before the sync and mirrors the request" -> one.
- FOLD "start carries the selected target as the source" + "start with an explicit source (re-render) overrides the selection" -> one.
- DELETE "shows the newest render of the pushed history": covered-by "jumps to the newest render when a new one completes mid-history".
- FOLD "stops at the ends of the history" into "steps back and forward, returning the entry now shown".

### molview/NaviContextMenu.test.tsx (17 -> 8)
- FOLD the two payload tests ("calls showNaviContextMenu with correct payload for normal renderer", "...with isSymm=true for symm renderer") -> one.
- FOLD "dispatches centerAt", "dispatches centerAtSymm", the three `it.each` blocks (select x4, addSelect x3, around x8), "dispatches unselect", "dispatches invertSel", "dispatches toggleSidechain" -> ONE `it.each` over `[action, service, args]` (about 20 rows). The action ids are the wire ids main's native menu returns, so the table stays; twelve separate tests do not.
- FOLD "skips centerAtSymm when symm_id is missing" + createSymmMol "is a no-op when symm_id is missing from the hit" -> one.
- KEEP "does nothing when menu is dismissed (action=null)", createSymmMol "prefetches options, shows the dialog, and dispatches the create wire", "does not create when the dialog is cancelled", "shows an error alert when the service reports failure", and "records the expression a selection service reports as applied".

### molview/rectSelectOverlay.test.tsx (10 -> 7)
- FOLD "is click-through and ignores events when tool is not rectSelect" + "does not forward wheel when no select tool is active" -> one.
- FOLD "invokes rectSelect once with normalized bounds on a left drag, no camera forward" + "normalizes a bottom-right -> top-left drag" -> one.
- FOLD "forwards a plain wheel to the view..." + "forwards ctrl+wheel (trackpad pinch) as a GES_PINCH gesture" -> one.
- KEEP "shift+drag selects in add mode", lasso, click replay, non-left buttons.

### molview/useActiveTool.test.ts (10 -> 3)
- DELETE "initial activeTool is 'navigate'" (cannot-fail / default arg), "setActiveTool updates activeTool" (setter), "unregistered key 'q' does nothing" (nice-to-have), "unmount removes the keydown listener" (asserts the implementation call, not a behaviour).
- FOLD "keydown 'N'" + "keydown lowercase 'n'" -> one; "with ctrlKey is ignored" + "with metaKey is ignored" -> one; INPUT + TEXTAREA focus guard -> one.

### molview/useBondEditClickHandler.test.tsx (5 -> 1) and useMeasureClickHandler.test.tsx (5 -> 4)
Both hooks are thin callers of `usePickClickHandler` (which has no test of its own); the two files are line-for-line the same suite with a different service name.
- Measure file becomes the owner of the shared contract: KEEP "subscribes to mouseClicked with srcMask SEM_INDEV scoped to the active view", FOLD "LBTN-set click -> measurePick fires with exact payload" + "click WITHOUT the LBTN bit -> no measurePick", KEEP both reset tests.
- BondEdit file keeps one test: "LBTN-set click -> bondEditPick fires with exact payload { viewId, x, y }" extended with the cleanup `bondEditReset { viewId }` assertion. DELETE the subscription, no-LBTN, and Escape cases (covered-by the measure file's equivalents through the same shared hook).

### molview/useNaviClickHandler.test.tsx (8 -> 4)
- KEEP "subscribes mouseClicked + mouseDoubleClicked with srcMask SEM_INDEV".
- FOLD "LBTN click -> naviClickAtom..." + "click with neither LBTN nor RBTN -> no-op" -> one.
- FOLD "RBTN click on a MolCoord hit..." + "RBTN click on a non-MolCoord hit..." -> one.
- FOLD the three double-click cases -> one.

### molview/useViewXform.test.ts (3 -> 2)
- DELETE "removes the listener on unmount": owned by `hooks/cuemol/useCueMolEventListener` (the hook only passes options to it).

### molview/ViewPane.test.tsx (8 -> 4)
- DELETE "renders the four transform / projection sections" (visual), "fetches the view transform on mount" (covered-by useViewXform.test "fetches getViewXform for the active view and exposes the state"), "routes the Perspective toggle to the view.perspective command" (forwarding), "does not surface a Background control" (visual).
- KEEP the Slab sign test, RotX, TraX (relative-vs-absolute decisions), and "routes the Center mark select to the matching view.centerMark command" (value -> command id).

### molview/ViewportToolPalette.test.tsx (8 -> 2)
- KEEP "clicking a button calls onSelect with the tool id" and "collapsed draws only the cap, and the cap toggles".
- DELETE the other six (button count, active class, inactive class, separators, aria-label text, prop re-render): visual; tool-table integrity is owned by `data/viewportTools.test.ts`.

### scene/useSceneTree.test.tsx (16 -> 9; runtime 37 -> 14)
- KEEP "fetches the tree on mount via getSceneTree" and "subscribes to the CueMol event manager with the scene-event mask". DELETE "refetches when sceneId changes" (covered-by useSceneTree.staleFetch "keeps the newer scene tree when the older fetch resolves late", which switches scene and observes the second fetch).
- WIRE_CASES: keep the 6 rows where the hook resolves something from the tree: `toggleVisibility` (inverts the node's own flag, looks up nodeType), `deleteNode (rendGroup carries childIds)`, the three `pasteNode` rows (three target rules + clipboard bytes threaded from main), `bulkDeleteNodes`. DELETE the other 16 rows as forwarding / type-guaranteed by `ServiceMap`: `focusNodes`, `deleteNode (renderer)`, `renameNode`, `selectObjectMol`, `copyNode (object)`, `setRendererColoring`, `paintRendererSelection`, `paintObjectSelection`, `applyRendererStyle`, `setRendererSelection`, `generateRendererSurfObj`, `createRendererGroup`, `changeRendererType`, `createRendererOnObject`, `moveSceneNode`, `bulkSetNodeVisible`. Service behaviour is owned by `worker/server/services/sceneTree/*.test.ts`.
- DELETE "boolean callbacks resolve to res.ok" (forwarding) and "resolveNodeName looks up the node name from the tree" (trivial lookup).
- Selection 10 -> 6: FOLD "setSelectedId sets the primary id and a singleton set" + "setSelectedId(\"\") clears the selection"; KEEP "toggleInSelection extends and removes set membership"; FOLD "selectRangeTo selects the rows between the anchor and the target" + "works upwards" + "re-extends from the same anchor" -> one; KEEP "with additive unions" and "is a no-op when either end is not visible"; FOLD "selectedHasOps reflects the selected node type" + "multi-select keeps focus and delete but disables property".

### scene/InlineRenameInput.test.tsx (3 -> 1)
- FOLD "commits the current value on Enter" + "cancels (no commit) on Escape". DELETE "exposes the inner <input> through inputRef" (type-guaranteed prop pass-through; the rename flow in cameraInspectorLink.test would break without it).

### scene/scenePaneKeyNav.test.tsx (9 -> 4)
- DELETE "moves down and up through the rows as drawn" (covered-by "skips a collapsed subtree" here + `h3-kit/list/useListKeyNav.test.ts` for the movement), "jumps to the ends with Home / End" (useListKeyNav owns it), "leaves Delete to the tree" (covered-by scenePaneRenameKeys "still deletes the selection when %s is pressed and nothing is being renamed"), "stays out of the way while a row is being renamed" (move the ArrowDown assertion into the scenePaneRenameKeys guard test).
- KEEP "skips a collapsed subtree", "extends the selection with Shift", "Right opens a closed row, then steps into it"; FOLD "Left closes an open row, then steps out to the parent" + "Left on a leaf goes straight to its parent".

### scene/scenePaneRangeSelect.test.tsx (5 -> 4)
- FOLD "falls back to a plain select when there is no anchor yet" + "...when the anchor row is not visible".

### scene/scenePaneRenameKeys.test.tsx (5 -> 3)
- FOLD the Backspace/Delete `it.each` + "does not restart the rename when F2 is pressed while renaming" (+ the ArrowDown guard from KeyNav) -> one guard test.
- FOLD the second `it.each` + "still begins a rename on F2 when nothing is being renamed" -> one.
- KEEP "does not begin a rename when the selected row is clicked again".

### scene/scenePaneVisibility.test.tsx (2 -> 1)
- DELETE "classes the eye button visible / disabled / hidden per own + effective visibility": class names, a CSS selector copied by hand into the test (it cannot see the stylesheet change), svg path equality: visual. The tristate rule is held by "ignores clicks on the gray-out state; visible / hidden still toggle" (rows 21 and 31 no-op, 11 / 12 / 3 toggle).

### scene/sceneTreeStability.test.tsx (2 -> 1)
- FOLD both into one: same bundle across an idle re-render, new bundle after a selection change, stable again.

### scene/useSceneContextMenu.test.tsx (5 -> 3)
- DELETE "carries the row it was raised on into the command arguments" (same-path-repeat; covered-by sceneCtxActionToCommand.test "the renderer-only entries carry the row id and are gated") and "dispatches nothing for an action that does not apply to the row" (covered-by sceneCtxActionToCommand.test "selectMol is object-only").
- KEEP single dispatch, multi-select payload, dismissed.

### selection/molStruct/selStrFromTree.test.ts (18 -> 5)
Every case is one row of a rule table. Fold into:
1. `selStrFromTree` encoding `it.each`: empty, chain, chains joined, residue, residue with insertion code, atom, mixed, undecodable ids dropped (drop "survives multi-char chain names": same-path-repeat).
2. "drops residues / atoms when their chain row is also selected".
3. `decodeMolTreeId` `it.each`: chain, resid, resid+icode, atom, atom+icode.
4. "returns null for malformed ids".
5. range merging `it.each`: adjacent, split, insertion-coded adjacency, no residueOrder.

### selection/SelectionPane.test.tsx (10 -> 6)
- DELETE "populates the molecule selector from listSceneObjects" (forwarding into `ObjectSelect`, which has its own tests).
- FOLD "Apply invokes applyMolSelString with current sceneId/molId/selStr" + "appends to history only when applyMolSelString returns ok:true" -> one. KEEP "does NOT append to history when applyMolSelString returns ok:false".
- KEEP "the Apply arrow enables only when the field diverges from mol.sel", "Clear empties the field...", "Center frames the applied selection without setting it again", "persists the field across unmount/remount but resets on a scene change".
- FOLD "disables Center when no active view is available" + "disables Apply when no molecule is available" into the Center and arrow tests respectively (one extra assertion each).

### file-io/useFileDrop.test.tsx (9 -> 5)
- DELETE "opens a multi-file drop strictly one at a time" (covered-by useOpenFilePaths.test "opens a multi-file batch strictly one at a time"), "continues with the remaining files after one fails" (covered-by the same title there), "reports unsupported files once and dispatches nothing for them" (covered-by useOpenFilePaths.test "reports unsupported files once, merging the caller-supplied names" and, for the drop path, "accepts a drag mixing an openable file with an unopenable one" here).
- FOLD "stops listening after unmount" into "accepts a file drag and ignores an in-app drag".
- KEEP the unopenable-types refusal, the mixed drag, the OpenObjByPath/OpenSceneByPath dispatch (pins `dropTarget`, not `shellTarget`), the nested dragenter counter.

### file-io/useOpenFilePaths.test.tsx (13 -> 9)
- FOLD "derives the basename from a Windows path too" into "dispatches an object file with a basename label and the raw path".
- DELETE "policy 'drop' discards a batch that arrives while one is running" and "policy 'queue' defers a batch behind the running one...": covered-by "shares the mutex across hook instances" (exercises both policies against a busy batch). Lower confidence: see Unsure.
- DELETE "does nothing for an empty batch" (nice-to-have).

### file-io/useShellOpenFiles.test.tsx (9 -> 5)
- FOLD "does not pull before CueMol is ready" + "does not pull before the launch scene has settled" + "ignores a ping that arrives before the gate opens" -> one gate test.
- DELETE "does nothing for an empty queue" and "unsubscribes from the ping on unmount" (nice-to-have).
- KEEP pull-once-and-forward (pins `shellTarget` + `policy:'queue'`), pull on ping, startup hold, missing-files-first.

### settings/settings/atomLabelPreview.test.tsx (1 -> 0, DELETE)
Visual. The font string is held by labelFont.test (the folded `buildLabelFontCss` table).

### settings/settings/labelFont.test.ts (7 -> 1)
One `it.each`: plain, italic + bold order, fractional size truncation, multi-word family unquoted, empty family / NaN fallback. Drop bold-only and italic-only (subsets of the order row).

### settings/settings/settingRow.test.tsx (7 -> 2)
- FOLD the `onChange` halves of the select, toggle and path tests -> one "each control kind reports (key, value)". Drop every `.h3-form-*` / `.config-setting-*` assertion.
- KEEP "limits the colour picker to scene-independent modes".
- DELETE "renders each option in its own typeface...", "renders the h3-kit NumericField...", "renders the colour picker widget (not a native colour input)" (visual).

### settings/settings/useSettingsPaneNav.test.ts (3 -> 1)
One test: category, filter and expanded set survive a remount.

### settings/useSystemFonts.test.ts (7 -> 2)
- `buildFontList` 3 -> 1 (generics first, dedupe, case-insensitive generic collapse, blanks ignored in one input).
- `resolveFonts` 4 -> 1 (`it.each`: no API, throws, empty -> fallback; resolves -> built list).

### camera/CameraPane.test.tsx (5 -> 3)
- DELETE "lists the scene cameras" (visual + fetch forwarding; every other test needs the rows).
- FOLD "needs a selected camera for Save / Apply / Delete" into "raises Save / Apply with the right show/hide flag".
- KEEP double-click apply and Delete key.

### camera/cameraDragDrop.test.tsx (5 -> 4)
- FOLD "moves the row to the end when dropped on the empty space below" + "does nothing when the row dropped below is already last".

## 3. Cross-file duplicates

| contract | pinned in | owner |
|---|---|---|
| Batch open: one file at a time, continue after failure, unsupported files reported once | file-io/useFileDrop.test.tsx and file-io/useOpenFilePaths.test.tsx (same titles) | useOpenFilePaths |
| Pick tool: SEM_INDEV subscription, LBTN gating, reset on cleanup, reset on Escape | molview/useBondEditClickHandler.test.tsx and molview/useMeasureClickHandler.test.tsx | one of them, on behalf of `usePickClickHandler` (measure proposed) |
| Stale-fetch guard | scene/useSceneTree.staleFetch.test.tsx and hooks/cuemol/useLiveFetch.test.tsx "drops a fetch that resolves after a newer one started" | useLiveFetch; the scene test is kept only as the named B4 regression |
| Delete key acts on the selection | scene/scenePaneKeyNav.test.tsx "leaves Delete to the tree" and scene/scenePaneRenameKeys.test.tsx | scenePaneRenameKeys |
| Keys ignored while the rename editor is open | scenePaneKeyNav "stays out of the way while a row is being renamed" and scenePaneRenameKeys | scenePaneRenameKeys |
| Arrow / Home / End movement | scene/scenePaneKeyNav.test.tsx and h3-kit/list/useListKeyNav.test.ts | useListKeyNav |
| Scene context action -> command mapping | scene/useSceneContextMenu.test.tsx and state/sceneTree/commands/sceneCtxActionToCommand.test.ts | sceneCtxActionToCommand |
| Movie mode has no unit / DPI | render/imageSettingsPanel.test.tsx and render/renderwindow/renderSettingsPane.test.tsx | renderSettingsPane |
| Default-backend resolution (umbreon available / unavailable / not chosen) | render/useRenderSettings.test.ts and render/sceneRenderSettings.test.ts | sceneRenderSettings |
| `renderStart` payload `{ sceneId, viewId, snapshot, binaries }` | render/useRenderJob.test.ts and render/useRenderWindowBridge.test.ts (twice) | useRenderJob owns the shape; the bridge owns which source is chosen (keep one folded bridge test) |
| `getViewXform` on mount | molview/ViewPane.test.tsx and molview/useViewXform.test.ts | useViewXform |
| Label font shorthand | settings/settings/atomLabelPreview.test.tsx and settings/settings/labelFont.test.ts | labelFont |
| `notificationReducer` hide / close / clearAll | features/update/updateFlow.test.tsx only | misplaced, not duplicated: it is the sole test of `shell/notifications/notificationStore`; move it beside that module when the file is next touched |

## 4. Gaps (strong ones only)

1. `useSceneTree`: the `ignoreUiCollapsedPropChg` predicate is unpinned. `useLiveFetch.test` proves a filter runs before the debounce, but nothing proves that a `ui_collapsed` PROPCHG is the event filtered out. If it breaks, every twisty click refetches the tree (the write-back loop the filter exists to stop).
2. `hooks/sceneTree/useSceneTreeNodeOps.resolveBulkItems`: the rule "a renderer whose group is also selected is dropped, whatever the selection order" has no test (the only bulk row selects one group). Breaking it double-deletes members inside one undo transaction.
3. `features/scene/sceneTreeDnd.ts` (171 lines of drop resolution): only object -> object is exercised (scenePaneDnd). Renderer -> group, renderer across objects, and refused drops are unpinned on the TS side; `reorderSceneNodeService.test.ts` covers the worker half only.
4. `usePickClickHandler`: after the fold above it is covered through the measure hook, but two branches stay unpinned: a rejected `pick` is swallowed (the listener discards the promise, so an escape is an unhandled rejection), and Escape reports the status message only when the service says `cleared`.
5. `features/camera/cameraCtxActionToCommand.ts`: no table test (scene and styles each have one); `useCameraCtxMenu.test` reaches three of its actions. Low severity, listed because the mapping is the same kind of wire table.

Not verified, so not listed as gaps: `useSceneClipCap`, `useRenderWindowEditKeys`, `useUpdateStatus`, `useSelectionValidation` have no test file; I did not read them to judge whether they hold a contract.

## 5. Shared boilerplate worth extracting

1. Hand-rolled `makeRenderHook` / `mount` + `IS_REACT_ACT_ENVIRONMENT` in files that predate the harness: molview/NaviContextMenu, useActiveTool, useBondEditClickHandler, useMeasureClickHandler, useNaviClickHandler, ViewportToolPalette, rectSelectOverlay; scene/useSceneTree, useSceneTree.staleFetch, useSceneContextMenu; camera/useCameraCtxMenu; render/renderImageViewer, renderPanel; settings/settingRow. Use `makeRenderHook` (it already takes a wrapper) / `mountTree` from `__test__/helpers/testHarness.tsx`. About 15-25 lines per file, 14 files.
2. The click-handler triple (`makeCm` with captured `addEventListener` subscriptions, `fireFor`, `mount`, the three `vi.mock` blocks) is copied across useBondEditClickHandler, useMeasureClickHandler, useNaviClickHandler (about 60 lines each). One helper next to `paneEnv` (for example `eventCm()` returning `{ cm, fire(category, payload) }`); useViewXform, ViewPane, CameraPane, cameraDragDrop, cameraInspectorLink and useRenderWindowBridge hand-roll the same `addEventListener` stub.
3. `mkNode` scene-tree fixture: scenePaneDnd, scenePaneKeyNav, scenePaneRangeSelect, scenePaneRenameKeys, scenePaneVisibility, plus `node()` in useSceneTree.test and inline literals in staleFetch / sceneTreeStability. Belongs in `__test__/helpers/sceneTreeEnv` (already imported by five of them).
4. `makeDataTransfer` + `fireDrag`: scenePaneDnd and cameraDragDrop (identical), a variant in useFileDrop. Two-and-a-half files; extract only if a third pane gains DnD.
5. `menuReturns` (native context-menu stub over `IPC.SCENE_CTX_SHOW`): useSceneContextMenu and useCameraCtxMenu, identical. Two files; mention only.
6. Render job `makeCm` (progress emitter + renderStart/renderCancel routing): useRenderJob and useRenderWindowBridge, identical. Two files; mention only.

Items 1-3 are the ones that shrink the suite noticeably (roughly 500-600 lines).

## 6. Totals

| | now | after |
|---|---|---|
| files | 51 | 49 |
| tests (`it(` count) | 374 | 216 |
| lines (rough) | 9,526 | about 6,300 from removals and folds; about 5,700 with boilerplate items 1-3 |

By group (tests now -> after): render 138 -> 91, molview 77 -> 38, scene 50 -> 29, selection 29 -> 12, file-io 31 -> 19, settings 25 -> 6, camera 15 -> 12, actions 2 -> 2, styles 2 -> 2, update 5 -> 5.

About 60 of the 158 removed tests are folds where every assertion survives inside another test or as a table row; about 100 are real deletions (visual about 30, forwarding / type-guaranteed about 25 counting the scene-tree rows as one, same-path-repeat and covered-by about 45).

## Unsure

- useRenderSettings "the supersampling axis sets the grid factor only" and "the GI lighting axis trades the headlight for gathered ambient": I class them as the `setQualityStep` path with other ladder rows. If the ladder values themselves are considered a contract (they decide what a saved scene renders like), they belong in a data-table test beside `data/renderSettings`, not here; I did not find one. Keep them until that is decided.
- useOpenFilePaths single-instance 'drop' / 'queue' tests: the shared-mutex test covers both policies, but through a second hook instance. If the two-instance mount is ever simplified away, these two become the only holders.
- scenePaneVisibility first test: the open-eye-while-grayed glyph for group members is a UXP-parity decision that only this test states. It is still a visual assertion; flagging it because the comment shows it was fought over.
- scenePaneDnd "renders the label as a full-cell draggable block": an inline-style assertion, kept because ADR-0001 records it as a real breakage and jsdom has no geometry to test it another way.
- renderSettingsPane "shows the load status while the template is missing": deleted as visual; if the error string not reaching the user is considered a failure-path contract, keep it (1 test).
- NaviContextMenu: I kept the action table as one `it.each` rather than deleting it as forwarding, because the action ids cross the main <-> renderer boundary and I found no main-side test for the navi menu. If `shared/` gains a typed exhaustive map for `NaviCtxAction`, the table can go too.
