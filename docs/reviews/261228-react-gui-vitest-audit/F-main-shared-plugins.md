# Vitest audit F: main/, shared/, preload/, plugins/{agent,mdtools,sequence,getpdb,mcp}, plugins/index.test.ts

Scope: 69 test files, 389 tests (`it` / `test`; an `it.each` counts as 1), 9,075 lines
(plus an 865-line snapshot for `schemaPin.test.ts`). All 69 files were read in full.
Paths are relative to `/Users/user1/proj64/cuemol2/tritium/react-gui/src/`.

Overall: `main/`, `shared/` and `plugins/agent` are already close to minimal (most tests pin a
documented past failure or a wire contract). The removable mass is in `plugins/sequence`,
`plugins/mdtools`, `plugins/getpdb/pdbIdHistory`, and four `shared/` files that still carry
leftovers from before the `MENU_ACTION_MAP` refactor.

## 1. Per-file table

### main/ (27 files)

| file | now | after | action | reason |
|---|---|---|---|---|
| main/artifactNaming.test.ts | 7 | 7 | KEEP | release-artifact naming; each test names a past release defect; nothing else reads these strings |
| main/dotDir.test.ts | 1 | 1 | KEEP | startup-script order + style/toppar file order, already one test |
| main/fileAssociationSync.test.ts | 6 | 6 | KEEP | three hand-synced lists in three syntaxes; regex guard is needed so the equality tests cannot pass vacuously |
| main/handlers/fileDialogs.test.ts | 9 | 9 | KEEP | already folded (d6b2833e7): one title/filter table, one case per helper, filter-index recovery |
| main/handlers/windowActions.test.ts | 7 | 7 | KEEP | sender-window routing (past bug), destroyed-window guard, WINDOW_REVEAL routing |
| main/helpers/inferContentFirst.test.ts | 3 | 0 | MERGE into shared/openFileKind.test.ts | module is a one-line re-export of `@shared/openFileKind`; 5-row table is covered-by openFileKind + fileExt; 2 row-exclusion rules move (as 1 test) |
| main/helpers/parseFileArgs.test.ts | 10 | 8 | TRIM | 2 same-path-repeat |
| main/installMainCrashHandlers.test.ts | 6 | 5 | FOLD | stderr copy asserted twice |
| main/ipc/windowRelay.test.ts | 6 | 5 | FOLD | request payload case folds into the first test |
| main/localApi/consoleEndpoint.test.ts | 2 | 2 | KEEP | CLI client vs real endpoint, two-package wire format |
| main/localApi/editLock.test.ts | 2 | 2 | KEEP | lock state machine + idle lapse |
| main/localApi/server.test.ts | 4 | 4 | KEEP | security contract (401/403/404), relay shape, info-file ownership |
| main/menuAccelerators.test.ts | 2 | 2 | KEEP | per-platform accelerator ownership |
| main/menuBlock.test.ts | 9 | 8 | FOLD | (c) is the mid-state of (c2) |
| main/movieOutput.test.ts | 8 | 8 | KEEP | each test is one sweep rule (TTL, limit, live pid, non-session, missing root) |
| main/quitFunnel.test.ts | 13 | 12 | FOLD | the two "no close timeout" tests are one contract |
| main/quitState.test.ts | 5 | 1 | TRIM | getter/setter; defaults and the app flag are covered-by quitFunnel (real quitState) |
| main/renderActivity.test.ts | 2 | 2 | KEEP | edge-triggered hold, already folded |
| main/renderHistory.test.ts | 12 | 12 | KEEP (fix 1) | all distinct, but "ignores a directory outside the temp dir" cannot fail -- see below |
| main/secretStore.test.ts | 3 | 3 | KEEP | precedence table (4 rows, each a rule), round trip, refuse-plaintext |
| main/shellOpenLifecycle.test.ts | 10 | 9 | TRIM | 1 cannot-fail |
| main/shellOpenQueue.test.ts | 5 | 5 | KEEP | queue/dedup scope semantics |
| main/stateStore.test.ts | 3 | 2 | TRIM | "does not throw" is covered-by "moves the damaged file aside" |
| main/textContextMenu.test.ts | 10 | 7 | TRIM | 1 exact duplicate, 2 tests of `shared/menuTemplate` data duplicated in shared/menuAccel.test.ts |
| main/updaterLauncher.test.ts | 2 | 2 | KEEP | NSIS launcher <-> WinInstaller text contract; not duplicated in tritium/updater |
| main/windows/reveal.test.ts | 6 | 5 | TRIM | "does not reveal on ready-to-show" covered-by the fallback test |
| main/windows/windowVisibility.test.ts | 4 | 3 | TRIM | "dresses every window to start hidden" covered-by the two creation tests |
| **main total** | **157** | **137** | | |

### shared/ (12 files) and preload/ (1 file)

| file | now | after | action | reason |
|---|---|---|---|---|
| shared/appInfo.test.ts | 2 | 2 | KEEP | APP_ID / productName vs electron-builder.yml |
| shared/collapseSeparators.test.ts | 2 | 2 | KEEP | already folded |
| shared/cuemolClipboard.test.ts | 19 | 17 | TRIM | UXP interop codec, mostly distinct; 2 covered-by |
| shared/fileExt.test.ts | 4 | 4 | KEEP | already folded (6-row table, each a rule) |
| shared/guiGate.test.ts | 2 | 2 | KEEP | availability x tab table |
| shared/menuAccel.test.ts | 5 | 5 | KEEP | parse/match + "every text-edit item declares key and channel" (becomes the single owner, see section 3) |
| shared/menuPipelineExhaustiveness.test.ts | 8 | 4 | TRIM + FOLD | leftovers from before `MENU_ACTION_MAP`: test-local constants compared with the template; one cannot-fail |
| shared/menuStateApply.test.ts | 8 | 5 | TRIM | 1 cannot-fail, 1 covered-by, 1 same-path-repeat (simulated rebuild) |
| shared/openFileKind.test.ts | 1 | 2 | KEEP (+1 moved in) | receives the aggregate / wildcard row rule from main/helpers/inferContentFirst.test.ts |
| shared/pluginMenu.test.ts | 5 | 5 | KEEP | channel round trip, anchor insert/append, APP_MENU immutability, unknown group |
| shared/recentFilesLogic.test.ts | 4 | 4 | KEEP | already folded |
| shared/sceneCtxMenu/sceneCtxTemplates.test.ts | 16 | 8 | FOLD + TRIM | per-node-type label checks; fold gates into tables, drop label-only case |
| **shared total** | **76** | **60** | | |
| preload/electronApi.test.ts | 4 | 3 | TRIM | "exposes platform" is a getter |

### plugins/

| file | now | after | action | reason |
|---|---|---|---|---|
| plugins/index.test.ts | 5 | 4 | TRIM | "let the user switch only what is optional" restates manifest constants |
| plugins/agent/renderer/agentSessionStore.test.ts | 2 | 1 | FOLD | 2-line reset case folds into the clear test |
| plugins/agent/shared/historyImages.test.ts | 1 | 1 | KEEP | |
| plugins/agent/shared/modelCatalog.test.ts | 3 | 3 | KEEP | match strictness, ordering/filter, dateless list |
| plugins/agent/shared/modelSpec.test.ts | 5 | 5 | KEEP | stored-setting tolerant read (unprefixed id), cross-provider sanitising |
| plugins/agent/worker/modelList.test.ts | 2 | 2 | KEEP | provider wire shape (header, paging, prefix) |
| plugins/agent/worker/modelProvider.test.ts | 6 | 6 | KEEP | each pins a real 400 from a provider |
| plugins/agent/worker/toolOutput.test.ts | 5 | 5 | KEEP | the 2 `normalizeServiceResult` cases are the only tests of `worker/shared/serviceResult.ts` (misplaced, not redundant) |
| plugins/agent/worker/tools/index.test.ts | 7 | 7 | KEEP | strict-schema invariants over the whole catalogue, MCP parity, toolsets, cheat sheet |
| plugins/agent/worker/tools/propTools.test.ts | 2 | 2 | KEEP | scene-id substitution + no silent fallback, undo label |
| plugins/agent/worker/tools/schemaPin.test.ts | 1 | 1 | KEEP | snapshot of the tool list as sent (cached prompt prefix) |
| plugins/agent/worker/turnLoop.test.ts | 5 | 5 | KEEP | undo txn granularity of a turn; model example of the policy |
| **agent total** | **39** | **38** | | |
| plugins/mdtools/renderer/OpenMdTrajDialog.test.tsx | 4 | 2 | FOLD + TRIM | Cancel is forwarding; the disabled-gate walks the same path as the confirm test |
| plugins/mdtools/renderer/track/trackGeometry.test.ts | 7 | 3 | FOLD + TRIM | one-line helpers tested one by one |
| plugins/mdtools/renderer/useTrajPlayback.test.tsx | 5 | 3 | TRIM | skip = commit of a boundary (same path); canControl is a derived flag |
| plugins/mdtools/worker/attachTrajectory.test.ts | 6 | 6 | KEEP | call order inside one txn, frame-0 block choice, rollback, target filter, replace, load selection |
| plugins/mdtools/worker/loadTrajectory.test.ts | 10 | 7 | TRIM | 3 same-path-repeat (reader map value, nevery set/not set) |
| plugins/mdtools/worker/recordTraj.test.ts | 2 | 2 | KEEP | recordOp names + args, qax round trip |
| plugins/mdtools/worker/trajOps.test.ts | 2 | 2 | KEEP | late registration reaches every caller |
| plugins/mdtools/worker/trajectory.test.ts | 14 | 8 | FOLD + TRIM | clamp/miss variants, forwarding inside a txn, shared-helper repeats |
| **mdtools total** | **50** | **33** | | |
| plugins/sequence/renderer/seqCanvas.test.ts | 6 | 3 | FOLD | three "returns null" cases and two "maps a click" cases |
| plugins/sequence/renderer/SequencePanel.test.tsx | 8 | 4 | TRIM | 2 visual, 2 menu-item forwarding |
| plugins/sequence/renderer/useMolSequenceData.test.ts | 4 | 2 | TRIM | 2 cannot-fail (assert the initial `[]`) |
| plugins/sequence/worker/getSeqPanelData.test.ts | 5 | 4 | FOLD | two "nothing to list" cases |
| plugins/sequence/worker/seqPanelOps.test.ts | 13 | 7 | FOLD | failure guards repeated per service |
| **sequence total** | **36** | **20** | | |
| plugins/getpdb/renderer/GetPdbDialog.test.tsx | 5 | 5 | KEEP | each pins a payload or a named past bug (datalist, EMDB level race, stale lookup) |
| plugins/getpdb/renderer/pdbIdHistory.test.ts | 11 | 4 | FOLD | one-liners for one tolerant read and one push rule |
| plugins/mcp/renderer/McpConnectDialog.test.tsx | 2 | 2 | KEEP | copied text = shown text with real token (past issue); regenerate only on confirm |
| plugins/mcp/worker/mcp.service.test.ts | 4 | 4 | KEEP | one call = one undo step, outside-txn op, busy refusal, no-scene path |

## 2. What goes / what stays (files with action != KEEP)

**main/helpers/inferContentFirst.test.ts -> delete file; +1 test in shared/openFileKind.test.ts**
- `main/helpers/inferContentFirst.ts` is `export { inferContentFirst } from '@shared/openFileKind'`.
- Drop the 5-row `it.each`: "a multi-extension row counts as one reader" / "a multi-dot extension resolves to
  the row declaring it" / "two reader rows share the extension" / "only the All Files row matches" are
  covered-by shared/openFileKind.test.ts "lets one claiming reader decide, and sniffs when several or none do"
  (`.pdb.gz` on a 2-extension PDB row -> contentFirst false; `.map` on two rows -> true; `.txt` -> unsupported);
  "the extension is matched in either case" is covered-by shared/fileExt.test.ts `hasExt` row "either case, and
  a glob pattern".
- Move, folded into one test in openFileKind.test.ts ("the aggregate row and a wildcard row never count as a
  reader"): "skips the 'All Supported' aggregate by name even when its extensions claim the ext" and "skips the
  wildcard row by extension regardless of name". Keep the regression comment about the PDB row.

**main/helpers/parseFileArgs.test.ts (10 -> 8)**
- Delete "treats a directory as not openable": same path as "separates files that do not exist..." (`isFile`
  false -> `missing`); the directory is only a comment.
- Fold "drops '.' and '..' even when the slice already removed the entry" into "opens nothing when a dev run
  gets no file argument" (one rule: `.` / `..` are never paths).
- Keep the other 8 (dev vs packaged slice, switches, cwd resolve, dedup, missing, Windows drive letter, file: URL).

**main/installMainCrashHandlers.test.ts (6 -> 5)**
- Fold "still writes the stderr copy alongside the dialog" into "shows the error box Electron would have shown"
  (add the stderr assertion there); the stderr line itself is already "reports an uncaught exception to stderr".

**main/ipc/windowRelay.test.ts (6 -> 5)**
- Fold "carries the request payload out to the window" into "resolves with the answer the window replies with"
  (use `viewCamera` with `{ viewId: 7 }` there, assert `req`).

**main/menuBlock.test.ts (9 -> 8)**
- Fold "(c) updateMenuState does not touch the live menu while blocked" into "(c2) state pushed while blocked
  is applied on unblock without a re-emit" (assert `enabled === false` before the unblock).
- Side note: the `FakeMenu` / `FakeMenuItem` pair is declared twice (top level and inside the hoisted
  `vi.mock` factory); `vi.hoisted` removes ~25 lines.

**main/quitFunnel.test.ts (13 -> 12)**
- Fold "schedules no timer when the close request goes out" into "never closes the window on its own, however
  long the renderer takes".

**main/quitState.test.ts (5 -> 1)**
- Keep one test: per-window isolation of `confirmed` and `inFlight` (fold "keeps `confirmed` isolated per
  window" + "keeps `inFlight` isolated per window"). No other test uses two windows.
- Delete "defaults to false for a window that was never touched" (covered-by quitFunnel "proceed:true marks the
  window confirmed and re-issues close()", which asserts the initial `false` on the real module), "tracks
  `confirmed` and `inFlight` independently for the same window" (getter/setter), "defaults to false and toggles"
  (getter/setter; covered-by quitFunnel "proceed:false clears in-flight, aborts the quit").
- The surviving test may move into quitFunnel.test.ts (then the file goes).

**main/renderHistory.test.ts (12, fix 1)**
- "ignores a directory outside the temp dir" cannot fail: it registers `<root>/definitely-not-temp` and then
  asserts that a different, never-registered directory (`srcDir/not-temp`) still exists. The guard is a real
  safety contract (the cleanup must never `rm -rf` a user folder), so rewrite rather than delete: register a
  path outside `os.tmpdir()` and assert it is absent from `run-<pid>/workdirs.json` (or spy on `fs.rmSync`).
- The header comment block above `describe('per-run isolation')` is pasted three times (cosmetic).

**main/shellOpenLifecycle.test.ts (10 -> 9)**
- Delete "does not ping when no window exists yet": cannot-fail. The `win` whose `send` is asserted is never
  handed to the code (`getMainWindow` returns null), so the assertion holds whatever the handler does.

**main/stateStore.test.ts (3 -> 2)**
- Delete "does not throw when the store file is unparseable": covered-by "moves the damaged file aside and
  re-creates the store" (same setup, calls `loadUi()` unguarded, then asserts the rename and the second ctor).

**main/textContextMenu.test.ts (10 -> 7)**
- Delete describe "text context menu Select All (macOS native path)" / "selects in the window that showed the
  menu": identical to "Select All uses the scoped callback, not a native role" in the same file.
- Delete describe "APP_MENU Edit clipboard items" (the `it.each` cut/copy/paste and "select-all is a scoped
  ipcChannel item, not a native role"): it tests `shared/menuTemplate` data, covered-by shared/menuAccel.test.ts
  "every TEXT_EDIT_MENU_IDS item declares an accelerator and a channel" (same six ids, same two fields). Add
  `expect(item.role).toBeUndefined()` to that loop so the "not a native role" half survives. The literal channel
  names are held by shared/menuPipelineExhaustiveness "every template ipcChannel is a key in MENU_ACTION_MAP".
- Fix the stale header: it says the Edit items are "pure role items (no ipcChannel)", the opposite of the code.

**main/windows/reveal.test.ts (6 -> 5)**
- Delete "does not reveal on ready-to-show, which fires before the page has content": covered-by "falls back to
  revealing a while after ready-to-show when no signal comes" (asserts no reveal at `REVEAL_FALLBACK_MS - 1`
  after `ready-to-show`).

**main/windows/windowVisibility.test.ts (4 -> 3)**
- Delete "dresses every window to start hidden": covered-by the two creation tests, which assert
  `win.options['show'] === false` on windows built from `chromeWindowOptions({ worker: true })` (mainWindow.ts)
  and `chromeWindowOptions()` (renderWindow.ts).

**shared/cuemolClipboard.test.ts (19 -> 17)**
- Delete "defaults form to single and name to empty": covered-by "emits the exact wire text the CueMol2 side
  also produces" (its last assertion decodes an envelope without `name` to `{ form: 'single', name: '' }`).
- Delete "round-trips through the wire spelling" (paint): covered-by "writes UXP key names, not the internal DTO
  spelling" (write side, literal) + "drops malformed rows but keeps the rest" (read side, literal).
- Keep the rest; every other case is a distinct byte-level rule of a two-implementation format.

**shared/menuPipelineExhaustiveness.test.ts (8 -> 4)**
- Delete "every template ipcChannel is dispatch-handled or explicitly unimplemented": compares the template
  with a 52-entry list written in the test (`DISPATCH_HANDLED`), not with the dispatcher. Since
  `MENU_ACTION_MAP` exists the real guard is "every template ipcChannel is a key in MENU_ACTION_MAP" (kept) plus
  renderer/commands/menuActionMap.pureCmdIds.test.ts (map value -> registered command). Remove the list.
- Delete "MENU_PASS_THROUGH_CHANNELS equals the dedicated-direct set": cannot-fail,
  `MENU_PASS_THROUGH_CHANNELS = DEDICATED_DIRECT_CHANNELS` is the same array object as the one the previous
  test checks.
- Delete "the unimplemented entries in the map match the allowlist exactly": the allowlist is an empty set in
  the test and no map entry can carry the marker (the source comment says a direct comparison is a type error).
- Fold "menuActionMap derives DEDICATED_DIRECT byte-identical to the snapshot" + "...GENERIC_RELAY..." into one
  routing-snapshot test.
- Keep "every state-applied id exists as a menu item id in the template", "every template ipcChannel is a key
  in MENU_ACTION_MAP", "the map adds exactly one non-template channel: MENU_NEW_SCENE".

**shared/menuStateApply.test.ts (8 -> 5)**
- Delete "no cache yet (null) leaves the fresh menu at template defaults": cannot-fail; the `if (cache)` it
  exercises is written inside the test, no production code runs.
- Delete "treats null current as empty": covered-by "guiGate: re-decides every gated item on each apply..."
  (starts from `mergeMenuState(null, ...)` and depends on the result).
- Delete "applying merged cache to a brand-new menu restores every slice": same path as "replaces a sent slice
  atomically..." + "checks only the item matching each slice value..." run on a second fake. The regression it
  names (state lost on an MRU rebuild) lives in `main/menu.ts` `buildAndSetMenu`, which this test never runs --
  see Gaps 1; add the real test in main/menuBlock.test.ts before removing this one.
- Keep: merge atomicity, apply check/enable, disabled slice, guiGate, unset slices untouched.

**shared/sceneCtxMenu/sceneCtxTemplates.test.ts (16 -> 8)**
- Keep both multi-select tests, "unknown node type: single disabled header item", "Reload follows
  cameraInfo.src; Clear vis flags follows visSize".
- Fold "scene: header + paste + property", "object: show/hide + rename + delete + property", "cameraRoot: only
  New Camera + Camera-file Load" into one table "each node type carries its action kinds".
- Fold "renderer: offers Paste Renderer so a copy lands beside it" + "renderer: hides Paste when the clipboard
  holds something else" into one (one gate on `clipboardKind`; keep the comment about the past gap).
- Fold the four "regenerate surface gate" tests into one `it.each` (absent / enabled / disabled / not on
  renderer rows -- four distinct rules, one test).
- Fold "global style row (scopeId 0) disables Copy / Delete" + "scene-local style row enables Copy / Delete
  and shows the Read-only checkbox" into one.
- Delete "renderer: change-type/style entries present": label presence only (visual).

**preload/electronApi.test.ts (4 -> 3)**
- Delete "exposes platform from process.platform" (getter).

**plugins/index.test.ts (5 -> 4)**
- Delete "let the user switch only what is optional": restates `alwaysEnabled` / `defaultEnabled` literals of
  six manifests; no logic runs, and a change there is always deliberate. (UNSURE -- see section 7.)

**plugins/agent/renderer/agentSessionStore.test.ts (2 -> 1)**
- Fold "is switching the plugin off that drops the runner, not clearing" into "drops the transcript and the
  history, and keeps the panel working" (one trailing `reset()` assertion).

**plugins/mdtools/renderer/OpenMdTrajDialog.test.tsx (4 -> 2)**
- Delete "Cancel resolves via onCancel" (forwarding).
- Fold "disables Open until a topology and at least one trajectory are chosen" into "Open resolves with the
  collected topology, ordered trajectories and stride" (same Browse -> Add -> Open walk; assert `disabled`
  after each step).
- Keep "Add opens a multi-select picker with the trajectory filters and appends every path" (IPC payload).

**plugins/mdtools/renderer/track/trackGeometry.test.ts (7 -> 3)**
- Fold "frameToPx / pxToFrame round-trip to the nearest frame" + "pxToFrame clamps to [0, nframe-1]" -> 1.
- Fold "clampPxPerFrame keeps the scale in range" + "trackWidthPx honors the minimum and grows with frames" +
  "fitPxPerFrame fits frames into the available width" -> 1 (the scale rules).
- Keep "basename extracts the final path segment" (both separators).
- Delete "blockColorIndex cycles within the palette" (a modulo that picks a colour: visual).

**plugins/mdtools/renderer/useTrajPlayback.test.tsx (5 -> 3)**
- Delete "skipToStart / skipToEnd commit the boundary frames": same path as "commit clamps to the last frame
  and seeks".
- Delete "canControl is false without frames": derived flag (`nframe > 0`), nothing else asserted.
- Keep commit+seek payload, preview without seek, playback tick.

**plugins/mdtools/worker/loadTrajectory.test.ts (10 -> 7)**
- Delete "maps .trr to the trrtraj reader": same path as the first test with another row of
  `TRAJ_READER_BY_EXT` (dcd and xtc are already walked).
- Delete "applies nevery>1 as a stride on each trajectory reader": covered-by "picks the topology reader by
  extension; a one-frame block takes no stride" (asserts `dcdtraj.nevery=5`).
- Delete "does not set nevery when stride is 1 (default)": covered-by "reads the topology, appends each
  trajectory block in order..." (exact call list with `nevery: 1`, no `nevery=` entry).
- Keep order, progress steps, topology reader + one-frame stride, rollback, unsupported extension, empty list,
  `getTrajectoryRendererInfo`.

**plugins/mdtools/worker/trajectory.test.ts (14 -> 8)**
- getTrajectoryState (3 -> 2): keep "maps nframe/frame and each block..."; fold "returns an empty state for a
  non-trajectory object" + "...when the object is missing".
- setTrajectoryFrame (4 -> 2): fold "clamps above the last frame and writes traj.frame" + "clamps below zero" +
  "truncates a fractional frame to an integer"; keep "fails for a zero-frame / non-trajectory object without
  writing".
- appendTrajectoryBlock (4 -> 3): delete "applies nevery>1 as a stride" (covered-by loadTrajectory.test.ts
  "picks the topology reader by extension; a one-frame block takes no stride" -- both go through
  `trajBlocks.appendTrajFile`); keep the call-order test, "reports an unsupported extension without starting a
  txn", "rolls back and reports the error when append fails".
- remove / move (3 -> 1): fold "removes the block inside an undo txn" + "moves the block inside an undo txn"
  into one (txn label + argument each); delete "rolls back and reports when removeBlock throws (bad index)":
  the `withUndoTxn` rollback is held by renderer/worker/server/services/withUndoTxn.test.ts and, for this
  module, by the append rollback test above.

**plugins/sequence/renderer/seqCanvas.test.ts (6 -> 3)**
- Fold "maps a click to the cell under it" + "maps the second row by its height".
- Fold "returns null below the last row" + "...above the first row" + "...past the last residue of a row".
- Keep "picks an insertion-coded residue by its leading integer".

**plugins/sequence/renderer/SequencePanel.test.tsx (8 -> 4)**
- Delete "shows the empty-state placeholder when rows is empty" and "renders one chain-name row per (mol,
  chain) tuple from rows" (visual: text and DOM).
- Delete "Phase 3: Toggle sel menu item dispatches toggleResidueSelection" (forwarding; the payload is pinned by
  the plain-click test) and the `it.each` "Phase 3: %s dispatches selectObjectMol(kind=%s)" (menu item ->
  service forwarding).
- Keep the three pointer-gesture tests (plain click / drag / shift+click: the TS-owned state machine) and
  "Copy sequence writes the chain letters to the clipboard" (TS-owned shaping, `*` for an empty letter).
- The three gesture tests repeat the same 30-line rows + mount + pointer block; a local
  `mountWithRows(residues)` + `click(x, { shift })` helper removes ~80 more lines.

**plugins/sequence/renderer/useMolSequenceData.test.ts (4 -> 2)**
- Delete "returns empty rows when worker returns no rows" and "skips fetch when cm is null": both assert
  `rows` equals `[]`, the hook's initial value (cannot-fail; the second does not check that no call was made).
- Keep "issues exactly one getSeqPanelData call per refresh (no fan-out)" and "refetch() re-issues a single
  bulk call".

**plugins/sequence/worker/getSeqPanelData.test.ts (5 -> 4)**
- Fold "skips objects that are not MolCoord-like" + "returns empty rows when scene lookup misses".

**plugins/sequence/worker/seqPanelOps.test.ts (13 -> 7)**
- toggleResidueSelection (6 -> 3): keep "appends the residue to mol.sel when not currently contained"; keep
  "removes the residue from mol.sel when already contained" and add `createRenderer` not called there
  (absorbs "skips auto-create when *selection renderer already exists"); fold the three `ok:false` tests
  (residue unresolved / makeSel fails / scene miss) into one.
- rangeSelectResidues (3 -> 2): keep "appends a range selection by default" (selstr `'<chain>'.<to>:<from>.*`)
  and "removes the range when toggle=true and fromResidue already contained"; delete "returns ok:false when
  from-residue cannot be resolved" (same guard as the toggle failure test).
- centerOnResidue (4 -> 2): keep "sets the view center to residue.getPivotPos()"; fold the three `ok:false`
  tests (lookup miss / getPivotPos throws / cross-scene mismatch) into one.

**plugins/getpdb/renderer/pdbIdHistory.test.ts (11 -> 4)**
- Tolerant read, one test: "returns [] when storage is empty" + "...holds invalid JSON" + "...payload is not
  an array" + "filters out malformed entries when reading".
- Push rule, one test: "round-trips a pushed value (lowercased)" + "most recent push appears first (LRU)" +
  "deduplicates: re-pushing an existing value moves it to the front" + "case-insensitive dedup" +
  "clearHistory removes the storage entry".
- Keep "keeps searched keywords alongside IDs; skips blank and over-long input" and "caps at MAX_ENTRIES".

## 3. Cross-file duplicates

| contract | files | owner |
|---|---|---|
| which reader rows count for a path (aggregate / wildcard exclusion, multi-dot ext, one vs several claims) | main/helpers/inferContentFirst.test.ts, shared/openFileKind.test.ts, shared/fileExt.test.ts (`hasExt`) | shared/openFileKind.test.ts (rule) and shared/fileExt.test.ts (suffix match); delete the main file |
| Edit menu text items are ipcChannel items with a declared accelerator | main/textContextMenu.test.ts "APP_MENU Edit clipboard items", shared/menuAccel.test.ts "every TEXT_EDIT_MENU_IDS item declares an accelerator and a channel" | shared/menuAccel.test.ts (add the `role` assertion) |
| every template channel has a dispatcher entry | shared/menuPipelineExhaustiveness "dispatch-handled or explicitly unimplemented" (test-local list) and "is a key in MENU_ACTION_MAP" | the MENU_ACTION_MAP test + renderer/commands/menuActionMap.pureCmdIds.test.ts |
| Select All in the native text menu calls the scoped callback | main/textContextMenu.test.ts twice | "Select All uses the scoped callback, not a native role" |
| quitState flag defaults / toggling | main/quitState.test.ts, main/quitFunnel.test.ts (real quitState) | quitFunnel.test.ts |
| menu state survives a rebuild | shared/menuStateApply.test.ts "retention across rebuild" (helpers on a fake) | main/menuBlock.test.ts on the real `main/menu.ts` (to be written, Gaps 1) |
| stride (`nevery`) reaches the reader / is skipped for one-frame readers | plugins/mdtools/worker/loadTrajectory.test.ts (3 tests), trajectory.test.ts (1) | loadTrajectory.test.ts "picks the topology reader by extension; a one-frame block takes no stride" |
| window is created hidden | main/windows/windowVisibility.test.ts 3 times | the two creation tests |

`tritium/updater` was checked: its tests (release, download, controller, version, diagnostics, mac/win
swapScript) do not pin the app GUID, the staged installer name or the `--updated` flag, so
main/updaterLauncher.test.ts duplicates nothing there.

## 4. Gaps (real contracts no test pins)

1. `main/menu.ts` `buildAndSetMenu` re-applies `lastMenuState` to the rebuilt menu. This is the regression the
   "retention across rebuild" test names, but that test only runs the pure helpers; removing the re-apply line
   in `menu.ts` fails nothing. One test in main/menuBlock.test.ts (`updateMenuState` -> `rebuildApplicationMenu`
   -> item state on the new menu).
2. `main/appQuit.ts` `quitApp` + `quitState.waitQuitOutcome` / `settleQuitOutcome`: the outcome `tritium_cli
   quit` reports (`'cancelled'` when WINDOW_CLOSE_PROCEED says `proceed: false`, `'quit'` otherwise, forced
   quit always `'quit'` and through `app.quit()` so `will-quit` cleanup runs). consoleEndpoint.test.ts only
   checks that the endpoint passes a stub's answer through; quitFunnel's proceed tests do not look at the
   outcome.
3. `main/windows/windowState.ts` `isVisibleOnAnyDisplay`: tolerant read of persisted window bounds (a window
   saved on a display that is gone must not be restored off screen). No test; windowVisibility.test.ts stubs
   one display that always contains the bounds.
4. `main/handlers/fileSystem.ts` `handleBackupRename` (the `.bak` step before a save overwrites a file: missing
   target, existing backup replaced, failure reported as `{ ok: false }`). Data-safety path, no test.
5. `main/cuemolClipboard.ts` `readEntry`: legacy flavours are probed before the text envelope, and an empty or
   unreadable flavour falls through. The codec is well pinned in shared/, the precedence in main is not.
6. `main/recentFiles.ts` `refreshRecentsExistence`: `onChange` fires only when the missing set changed. It is
   what stops a menu rebuild from re-triggering itself; no test.
7. `plugins/sequence/worker/getSeqPanelData` and `plugins/mdtools/worker/trajectory.getTrajectoryState` read
   C++ JSON / properties (`getSceneDataJSON` `ID` / `type`, `getChainsJSON`, `getResidsJSON`, block
   `start_index` / `src`) only through hand-written fakes. No `*.itest.ts` touches either plugin, so a key
   rename on the C++ side passes every test (the case the policy names).
8. `plugins/sequence/renderer/useMolSequenceData`: the `SEM_PROPCHG sel` surgical refetch (`molIds: [uid]`,
   rows spliced in place) and the full refetch on object add/remove. The test file mocks the event hook away
   and its header says this is "covered elsewhere when wired"; it is not.
9. `main/renderHistory.ts`: the outside-temp-dir guard of `registerRenderWorkDir` is effectively untested (the
   existing test cannot fail, see section 2).

## 5. Shared boilerplate

Nothing here would shrink the suite noticeably; noted for completeness.
- `topLevelSection()` / `readText()` for electron-builder.yml are copied in main/artifactNaming.test.ts and
  main/fileAssociationSync.test.ts (a third variant in shared/appInfo.test.ts, a fourth read in
  main/updaterLauncher.test.ts). A small `main/__test__/builderYml.ts` saves ~25 lines.
- `freePort()` + temp-dir setup are copied in main/localApi/consoleEndpoint.test.ts and server.test.ts (2
  files, ~20 lines).
- The electron `app` / `BrowserWindow` capture mocks of main/quitFunnel.test.ts and
  main/shellOpenLifecycle.test.ts overlap (~60 lines each) but differ in what they stub; extracting is
  possible, not clearly worth it for two files.
- plugins/mdtools/worker: `makeReader` + call-log fixtures are written three times (attachTrajectory,
  loadTrajectory, trajectory `makeAppendFixture`), ~40 lines each, on hand-rolled `ctx` objects instead of
  `renderer/worker/testing` (`makeWorkerCtx` / `fakeScene`, whose `scene.undo.committed` / `rolledBack` would
  replace the `startUndoTxn` / `commitUndoTxn` spies). Same for plugins/sequence/worker (`makeUndoScene`,
  `makeCtx`). One shared `fakeTrajReader(calls, nick)` saves roughly 80 lines.
- `vi.mock('@cuemol/core/src/wrappers/wrapper-loader')` + `BaseWrapper` appears in 9 files of this area
  (2 lines each); a setup-file mock would remove it suite-wide.

## 6. Totals

| | files now | files after | tests now | tests after | lines now | lines after (rough) |
|---|---|---|---|---|---|---|
| main/ | 27 | 26 | 157 | 137 | 3,776 | ~3,500 |
| shared/ | 12 | 12 | 76 | 60 | 1,275 | ~1,080 |
| preload/ | 1 | 1 | 4 | 3 | 106 | ~100 |
| plugins/agent | 11 | 11 | 39 | 38 | 972 | ~970 |
| plugins/mdtools | 8 | 8 | 50 | 33 | 1,184 | ~1,000 |
| plugins/sequence | 5 | 5 | 36 | 20 | 1,152 | ~880 |
| plugins/getpdb | 2 | 2 | 16 | 9 | 301 | ~265 |
| plugins/mcp | 2 | 2 | 6 | 6 | 195 | 195 |
| plugins/index.test.ts | 1 | 1 | 5 | 4 | 114 | ~90 |
| **total** | **69** | **68** | **389** | **310** | **9,075** | **~8,050** |

About 20% of the tests and 11% of the lines. The reduction is modest because most of this area is already
one-contract-per-test. The gaps in section 4 would add roughly 8 tests back.

## 7. Unsure

- plugins/index.test.ts "let the user switch only what is optional": judged a restatement of manifest
  constants. If `alwaysEnabled` on getpdb / sequence is considered a product decision that must not flip
  silently, keep it.
- shared/menuPipelineExhaustiveness "the unimplemented entries in the map match the allowlist exactly": empty
  on both sides today. It only matters when a placeholder is added again; keep it if that is expected.
- shared/menuStateApply "retention across rebuild": names a real past regression, but does not run the code
  that regressed. Recommended order: write the real test (Gaps 1) first, then delete.
- shared/sceneCtxMenu/sceneCtxTemplates: item labels are used as lookup keys throughout. The action kinds and
  enabled gates were treated as contract and the labels as incidental; if the labels are meant to be pinned for
  UXP parity, the folds still hold and only "renderer: change-type/style entries present" should stay.
- plugins/sequence/renderer/SequencePanel context-menu forwarding (Toggle sel, Unselect all, Invert sel):
  removed as menu -> service forwarding. `selectObjectMol` `kind` values are type-checked by the ServiceMap; if
  no other test pins that this menu sends them, one `it.each` row could stay.
- main/quitState.test.ts could disappear completely if the per-window isolation case moves into
  quitFunnel.test.ts; left as a 1-test file.
