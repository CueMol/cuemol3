# G: renderer/worker/ -- second-pass Vitest audit

Read-only audit; nothing in the repo was changed and no test was run. Scope: every `*.test.ts` under
`tritium/react-gui/src/renderer/worker/` (184 files). Paths are relative to `tritium/react-gui/src/`;
`S/` abbreviates `renderer/worker/server/services/`.

How it was done: the integration tests (`worker/integration/engine.itest.ts`, `joins.itest.ts`,
`ops.itest.ts` + `opMatrix.ts`, `wrapperCast.itest.ts`) and the three first-pass commits were read first.
The area was then split in six parts (M, A-E below), each read by one auditor with the same brief
(`G-brief.md` next to this file). Files with 6 or more tests were read in full, with the module under
test opened wherever a removal is proposed; rows marked "(skim)" are files under 6 tests that were read
only far enough to classify. Counts are by reading (`it.each` = 1).

## 6. Totals

| | now | after |
|---|---|---|
| files | 184 | 182 |
| tests | 1295 | 1079 |
| lines | about 29,370 | about 27,160 |

That is -216 tests (17%) and about -2,200 lines (7.5%). It is deliberately not more: after the first
pass this area is mostly contracts. 103 of the 184 files are KEEP. Two files go: `S/file/editServiceTxnWrap.test.ts`
(DELETE, covered by the two per-service files) and `server/catalog/argValues.test.ts` (MERGE into
`server/catalog/toolSchema.test.ts`). The two reserved files (`server/gfxManagerContract.test.ts`,
`server/gfxManagerDrawState.test.ts`) are KEEP (reserved) and were not planned.

Per part (tests now -> after):

| part | scope | files | tests | lines |
|---|---|---|---|---|
| M | S/coloring, S/anim (animDetailService, animationService) | 6 -> 6 | 189 -> 164 | 4,254 -> ~3,960 |
| A | S/clipboard, props, renderjob, renderSettings, camera, apbs, anim (rest) | 22 -> 22 | 195 -> 177 | 4,615 -> ~4,470 |
| B | S/file, map, molops, morph | 32 -> 31 | 236 -> 192 | 6,015 -> ~5,430 |
| C | S/rend, sceneTree, scene, select, style | 40 -> 40 | 272 -> 221 | ~6,010 -> ~5,450 |
| D | S/navi, helpers, view, undo, app, actions, S/*.test.ts | 32 -> 32 | 180 -> 139 | 3,536 -> ~3,200 |
| E | server/*.test.ts, server/actions, catalog, gfx, client, shared, testing | 52 -> 51 | 223 -> 186 | 4,942 -> ~4,650 |

Not counted above (optional, no test-count change): moving hand-rolled fixtures to `renderer/worker/testing`
(section 5) would remove a further 700-1,000 lines, but it is a fixture rewrite of about 40 files.

## What the first pass left (dominant patterns)

1. **Guard owned by a shared helper, still repeated per service** (about 25 tests). "scene not found ->
   ok:false" where the source calls `getSceneOrNull` / `getViewSceneOrNull` (owner
   `S/helpers/sceneResolver.test.ts`). Example: `S/scene/sceneBgColorService.test.ts` "every entry returns
   ok:false (not-found) when the scene lookup fails". Hand-written guards keep one case per service.
2. **A case already held by a broader case in the same file** (about 45 tests). Example:
   `S/anim/animationService.test.ts` "animRemoveElement calls removeAt in an undo txn" is contained in
   "animRemoveElement cuts loose the elements that chained to it"; `S/molops/makeMolSurfService.test.ts`
   "clamps density ..." is in the recorded args of its recordOp test.
3. **One condition / one switch, one test per side or value** (about 60 folds). Example:
   `S/molops/cutSurfByPlaneService.test.ts` sect / body mode; `S/navi/naviToolServices.test.ts` null vs ''
   hit (18 -> 10); `S/helpers/pickReaderName.test.ts` sniff ceiling x4.
4. **Mocked parse of a well-formed hand-written sample that `joins.itest.ts` now reads from the real
   engine** (about 10 tests). Example: `S/select/getMolStructureService.test.ts` "parses { name, id, elem }
   entries (UXP shape)". One tolerant-parse case per reader stays.
5. **Forwarding** (about 12 tests). Example: `S/scene/saveSceneService.test.ts` "getSceneSaveInfo returns the
   scene src/name/srctype"; `S/anim/animationService.test.ts` "animPause / animStop call the matching AnimMgr
   method".
6. **Cannot fail / constant against itself / type-guaranteed** (about 15 tests). Example:
   `shared/result.test.ts` (11 -> 4: `Math.random() < 2` narrowing, structuredClone of a literal);
   `server/workerServiceDispatch.test.ts` "exposes the full built-in _methods dispatch table" (a mapped
   type already requires every key); `S/scene/createNewSceneAndViewService.test.ts` "resets every property
   ..." compares calls with the constant the code iterates.
7. **Older one-assert-per-`it` transport files** (client/): `client/transportPending.test.ts` 7 -> 3,
   `client/AsyncCueMolBusy.test.ts` 10 -> 5, `client/workerTransportStreamProgress.test.ts` 4 -> 1.
8. **Whole-file cross duplicate**: `S/file/editServiceTxnWrap.test.ts` (its own header says the per-service
   tests cover the shapes).

## Strongest gaps (full list in section 4)

- A worker crash rejecting the calls already in flight, and the busy counter returning to false
  (`WorkerTransport._handleWorkerCrash`); only the `terminate()` path is tested.
- `S/sceneTree`: `recordDeleteNode` is mocked in `sceneOpsService.test.ts` and `bulkSceneNodeOpsService.test.ts`
  but never asserted; `S/map/props.ts` `recordPropWrite` likewise ("preview / abort record nothing").
- `S/navi/naviTool.ts` `naviResidSel` extend (range string) and toggle-off paths; `naviCtxtMenu.ts`
  `buildSelStr` for atom / chain / mol. These strings are what is selected and what is logged.
- `S/scene/saveScene.ts`: the `compat = '3.0'` default written into every .qsc, and `detach()` when
  `write()` throws.
- `S/molops/superposeMol.ts` `readStats` and `symmetryPanelOps.ts` `getSpaceGroupNames`: C++ JSON read in
  TS with neither a mocked test nor a join in `joins.itest.ts`.
- `S/clipboard/copy.ts` de-dup of a group and its own member; `S/apbs/grid.ts` restoring `mol.sel`
  (both name a past bug in the source comment).
- `S/coloring`: `pastePaintEntries` N rows in one undo txn is not asserted.
- `S/sceneTree/reorderSceneNode.ts`: refusal to nest a renderer group in a group.

## Caveats for whoever implements this

- Pattern 4 moves the happy path of three readers (mol chains / residues / atoms, scene tree, style set
  contents) to the integration suite, which `npm test` does not run. The details say where to add one
  well-formed entry to the surviving tolerant test so the unit suite still passes through the reader.
- The "hides legacy renderer types (gpu_mapmesh)" cases in `S/rend` must be folded, not deleted
  (`S/helpers/rendererFilter.test.ts` pins the set, not its use).
- Lower-confidence removals, flagged in the details: `S/file/objectSaveService.test.ts` lookup-failure cases of
  `getObjectSaveInfo` / `listSavableObjects`; `S/sceneTree/sceneTreeService.test.ts` "setNodeUiCollapsed rejects
  unsupported node types" (type-guaranteed, but a hand-written runtime guard); `S/scene/getSceneCloseInfoService.test.ts`
  "reports the modified flag, view count, name and uid ..." (forwarding, but the only unit check of the
  `name -> sceneName` mapping).
- Left as KEEP although suspicious (see "Unsure items"): three per-service recordOp cases in
  `server/actions/actionLog.test.ts` (about 70 lines) whose op name/args are now also pinned in the service
  tests; the cancel / HTTP-error pair in `S/map/streamLoadDensityMapService.test.ts` that mirrors
  `S/file/streamLoadFromUrlService.test.ts` (needs a test of `helpers/streamFetchToReader.ts` first);
  four fixture-option cases in `testing/fakes.test.ts`.
- Two misplaced tests, no count change: `shouldRefetchMultiGrad` (a renderer hook's filter) is tested in
  `S/coloring/multiGradService.test.ts`; three cases of `@shared/menuStateApply` live in
  `S/scene/sceneExportCaps.test.ts` and are the only cover of that gate.
- One test title says the opposite of what it asserts: `S/style/styleOpsService.test.ts` "rolls back when
  createStyleSet returns a negative uid" (rename only). `S/navi/naviToolServices.test.ts` "calls withUndoTxn
  even when already selected (toggle path)" never reaches the already-selected path.

## 1. Table (184 files)

| file (relative to src/) | tests now | tests after | action | reason |
|---|---|---|---|---|
| renderer/worker/server/services/coloring/rendererColoringService.test.ts | 61 | 51 | TRIM + FOLD | 2 covered cases, 1 forwarding, paint-CRUD forwarding cases folded (11 -> 6), 2 two-case folds; the rest are TS gates (colormode/target/elepot), JSON shaping and recorded ops |
| renderer/worker/server/services/coloring/multiGradService.test.ts | 24 | 21 | TRIM + FOLD | 1 same-path-repeat (percentile arithmetic pinned twice), 2 folds; the drag protocol, histogram grid and seed tests are contracts |
| renderer/worker/server/services/coloring/paintClipboardService.test.ts | 16 | 14 | TRIM | 1 duplicate of another case in the file, 1 repeat of the shared materialize helper |
| renderer/worker/server/services/coloring/rendererPaintService.test.ts | 5 | 5 | KEEP | already folded in pass 1; each case is a gate or the recorded op |
| renderer/worker/server/services/anim/animDetailService.test.ts | 49 | 45 | TRIM + FOLD | 2 covered-by a later case, 1 forwarding folded, 1 scenario pinned twice; the other 45 are distinct guards / txn-order / re-base rules owned by TS |
| renderer/worker/server/services/anim/animationService.test.ts | 34 | 28 | TRIM + FOLD | 3 covered-by a neighbouring case, 1 forwarding, 3 "does not adopt __current" guards folded to 1 table |
| renderer/worker/server/services/clipboard/sceneClipboardService.test.ts | 30 | 27 | TRIM + FOLD | 1 covered-by (foreign-copy camera paste is the same path as the camera paste test); 3 per-kind "uniquifies" tests fold into one `it.each` (3 rows, each a distinct uniqueness scope). Counts: 3 `it.each` already present (2, 3, 2 rows). |
| renderer/worker/server/services/props/genericPropsService.test.ts | 27 | 25 | FOLD | selection-context block: two `MOL_NAME_PROPS` rows fold into one `it.each` (2 rows); the Scene-node case folds into the "no molecule" test. Everything in `setGenericProp` / non-resettable is a distinct branch, txn rule or recordOp contract. |
| renderer/worker/server/services/props/groupVisibility.test.ts | 3 | 3 | KEEP | (skim) three conjuncts of the cascade predicate in `write.ts`, each a distinct rule. |
| renderer/worker/server/services/props/propSetterReason.test.ts | 2 | 2 | KEEP | (skim) parses the binding's error format; TS-owned tolerant parse. |
| renderer/worker/server/services/renderjob/renderJobAnimation.test.ts | 26 | 22 | FOLD | same-path repeats: "does not encode when makeMovie is off", the two cancel tests, and the three ffmpeg-preflight tests. The rest are distinct state-machine transitions or named regressions. |
| renderer/worker/server/services/renderjob/renderJobInProcess.test.ts | 5 | 5 | KEEP | (skim) jobId-race rule, cancelled completion, start failure, shutdown cancel (regression in the comment). |
| renderer/worker/server/services/renderjob/hatchStyleSpecService.test.ts | 3 | 3 | KEEP | (skim) three degrade paths to `ok:false`; small. |
| renderer/worker/server/services/renderjob/ffmpegEncode.test.ts | 6 | 5 | TRIM | "maps the output file name to the format extension" is covered by the output paths asserted in three other tests of the file. |
| renderer/worker/server/services/renderjob/backends/procArgs.test.ts | 1 | 1 | KEEP | (skim) wire format shared with the C++ splitter test. |
| renderer/worker/server/services/renderjob/backends/umbreonBackend.test.ts | 10 | 10 | KEEP | call order and resource release (detach / endFrame on every failure path); all TS orchestration. |
| renderer/worker/server/services/renderSettings/renderSettingsService.test.ts | 1 | 1 | KEEP | (skim) one scenario pinning diff-only writes, reset-at-default, no empty txn, recordOp text. |
| renderer/worker/server/services/camera/cameraOpsService.test.ts | 13 | 13 | KEEP | already folded (1 `it.each`, 2 rows); txn labels, reserved-name guard, recordOp table. Guards are hand-written per service, one test each. |
| renderer/worker/server/services/camera/cameraFileService.test.ts | 10 | 10 | KEEP | txn labels, `saved:false` contract, uniquify, recordOp table. |
| renderer/worker/server/services/camera/cameraOrderService.test.ts | 5 | 5 | KEEP | (skim) pinned `__current`, minimal slot writes, no empty txn, tolerant name list. |
| renderer/worker/server/services/camera/cameraVisFlagsService.test.ts | 4 | 4 | KEEP | (skim) merge shaping, rebuild order, recordOp text. JSON key join is in `joins.itest.ts` "lists its cameras in order..."; this file holds the TS merge only. |
| renderer/worker/server/services/apbs/jobs.test.ts | 1 | 1 | KEEP | (skim) |
| renderer/worker/server/services/apbs/calcApbsPotService.test.ts | 8 | 6 | TRIM | "names the new object pot_<mol>" is covered by the recordOp test (same `entry.elepotName`); "pushes an apbs-progress channel update on start" compares the channel constant with itself. |
| renderer/worker/server/services/anim/timeRefGraph.test.ts | 20 | 17 | FOLD | 1 covered-by (absolute elements), self-reference folds into the loop test, the two accepting `checkTimeRef` cases fold. The rest are TS-only rules that `joins.itest.ts` does not reach (see Details). |
| renderer/worker/server/services/anim/animResolveHelper.test.ts | 8 | 6 | TRIM + FOLD | "visits every live object with its index" is covered by two neighbours; the two `makeTimeValue` tests fold. |
| renderer/worker/server/services/anim/progress.test.ts | 7 | 7 | KEEP | each test is one rule of the push state machine; one names a past bug. |
| renderer/worker/server/services/anim/pauseInactive.test.ts | 4 | 3 | TRIM | "pauses everything playing when no view is active" is the same branch as the first test. |
| renderer/worker/server/services/anim/targets.test.ts | 1 | 1 | KEEP | (skim) one table-style test. |
| renderer/worker/server/services/file/objectSaveService.test.ts | 20 | 15 | TRIM+FOLD | 1 covered-by sibling test in the file, 2 same-path-repeat folds, 2 lookup-guard repeats (scene half owned by sceneResolver.test) |
| renderer/worker/server/services/file/loadSceneService.test.ts | 15 | 11 | FOLD | 3 tests of the one read-throws path fold to 1; "clearAllData before read" and "never calls getCmd" are already held by the full call-order test |
| renderer/worker/server/services/file/getCompatibleRendererNamesService.test.ts | 13 | 9 | TRIM+FOLD | 3 renderer-type-filter cases fold to 1; explicit-readerName case appears twice; content-first case is forwarding to pickReaderName (owner: pickReaderName.test) |
| renderer/worker/server/services/file/loadObjectService.test.ts | 10 | 8 | TRIM | "non-.gz" is held by the exact call list of the happy path; "contentFirst forwarded" is forwarding |
| renderer/worker/server/services/file/streamLoadFromUrlService.test.ts | 7 | 7 | KEEP | chunk feed / progress wire / drain on every exit / recordOp fetch_pdb, fetch_entry, renderer name / pLDDT gate: all contracts; sole owner of the streamFetchToReader contract (no helper test) |
| renderer/worker/server/services/file/getReaderDefaultOptions.service.test.ts | 5 | 3 | FOLD | 3 per-nickname cases -> one `it.each` (3 rows, each row a distinct property set); see Gaps (ccp4 row does not pin `subsample`) |
| renderer/worker/server/services/file/editServiceTxnWrap.test.ts | 3 | 0 | DELETE | every case covered-by loadObjectService.test / loadSceneService.test (titles in Details) |
| renderer/worker/server/services/file/headlessOpen.test.ts | 2 | 2 | KEEP | (skim) TS-owned default-renderer rule, table-style |
| renderer/worker/server/services/file/getOpenFiltersService.test.ts | 1 | 1 | KEEP | (skim) exclusion contract with a regression story |
| renderer/worker/server/services/file/searchPdbEntriesService.test.ts | 1 | 1 | KEEP | (skim) 204 fallback + rank order: tolerant read + JSON shaping |
| renderer/worker/server/services/map/densityMapPanelOpsService.test.ts | 18 | 15 | TRIM+FOLD | 2 shared-helper guard repeats, 2 safeRead fallback cases fold to 1 |
| renderer/worker/server/services/map/streamLoadDensityMapService.test.ts | 8 | 7 | FOLD | mtzmap 2fofc / fofc column cases -> one `it.each` (2 rows). cancel / HTTP-error kept (UNSURE, see Cross-file duplicates) |
| renderer/worker/server/services/map/emMapDefaults.test.ts | 8 | 7 | TRIM | "calls fitView for every view" is passed through by "auto fits the view to a cryo-EM map" (asserts 2 fitView calls over the same 2-view scene) |
| renderer/worker/server/services/map/getMtzColumnInfoService.test.ts | 3 | 3 | KEEP | (skim) F/P/W filter + failure-side payload (documented exception shape) |
| renderer/worker/server/services/map/probeMapHeaderService.test.ts | 3 | 3 | KEEP | (skim) JSON shaping (snake -> camel), soft fail, threshold rule |
| renderer/worker/server/services/map/resolveEmdbId.test.ts | 1 | 1 | KEEP | (skim) one table-style test of 3 rules |
| renderer/worker/server/services/map/setupEmMapRenderer.test.ts | 1 | 1 | KEEP | (skim) `level` not `siglevel` contract; already uses the harness |
| renderer/worker/server/services/molops/makeMolSurfService.test.ts | 13 | 8 | TRIM+FOLD | clamp and name-fallback cases are held by the recordOp test (same variables); 2nd hand-written guard; 3 proposeMolSurfName cases fold to 1 |
| renderer/worker/server/services/molops/symmetryPanelOpsService.test.ts | 11 | 11 | KEEP | each case a distinct rule (EMPTY shape, hasInfo, cellOk threshold, isMol, txn + recordOp, short-circuit, extent branches); one hand-written guard only |
| renderer/worker/server/services/molops/superposeMolService.test.ts | 10 | 8 | FOLD | SSM-only / LSQ-only -> one `it.each` (2 rows); autoRecenter true/false -> one test |
| renderer/worker/server/services/molops/analyzeInteractionsService.test.ts | 9 | 8 | FOLD | "rejects min >= max" + "rejects maxLabels <= 0" -> one `it.each` (2 rows, distinct validation rules) |
| renderer/worker/server/services/molops/cutSurfByPlaneService.test.ts | 9 | 7 | TRIM+FOLD | sect / body mode -> one `it.each` (2 rows); "view is missing" owned by sceneResolver.test |
| renderer/worker/server/services/molops/reassignProt2ndryService.test.ts | 8 | 6 | TRIM | three hand-written guard cases -> keep one |
| renderer/worker/server/services/molops/regenMolSurfService.test.ts | 8 | 7 | FOLD | two `origMolFound=false` inputs of one expression -> one test |
| renderer/worker/server/services/molops/clipRendererByPlaneService.test.ts | 8 | 8 | KEEP | plane math, wire format of clip_planes, one undo step, recordOp x2, listing rule; already on the harness |
| renderer/worker/server/services/molops/createSymmMolService.test.ts | 7 | 6 | TRIM | "view/object cannot be resolved" is `getViewSceneObjOrNull` (sceneResolver.test) |
| renderer/worker/server/services/molops/mergeMolService.test.ts | 7 | 6 | TRIM | two hand-written guard cases -> keep one |
| renderer/worker/server/services/molops/molAnlTool.test.ts | 5 | 2 | FOLD | four failure steps -> one `it.each` (4 rows, each its own error text / code) |
| renderer/worker/server/services/molops/changeResidueIndexService.test.ts | 4 | 4 | KEEP | (skim) dispatch, recordOp, false -> Fail + rollback (service-owned conversion) |
| renderer/worker/server/services/molops/deleteMolAtomsService.test.ts | 4 | 4 | KEEP | (skim) txn + recordOp, blank selection not recorded, Trajectory refusal, false -> Fail |
| renderer/worker/server/services/molops/changeChainNameService.test.ts | 1 | 1 | KEEP | (skim) one test: txn name + recordOp |
| renderer/worker/server/services/morph/morphMolService.test.ts | 13 | 12 | FOLD | two removeMorphFrame refusals -> one `it.each` (2 rows) |
| renderer/worker/server/services/rend/setupRendererService.test.ts | 19 | 16 | FOLD | tripwire "never getCmd" goes into the order test (same call); selection gate 3 its -> one it.each of 3 rows (distinct rules). Rest are separate branches / regressions |
| renderer/worker/server/services/rend/rendererStyleService.test.ts | 15 | 11 | TRIM | 1 fold (label fallback into the first test), 3 same-path-repeat / cannot-fail |
| renderer/worker/server/services/rend/getNewRendererOptionsService.test.ts | 14 | 8 | TRIM | 4 folds (legacy type, non-mol pair, 2x presets-hidden-in-group), 1 covered-by styleEntriesHelper, 1 forwarding (getRendPresetTypes) |
| renderer/worker/server/services/rend/createStyleFromRendererService.test.ts | 8 | 6 | FOLD | getter forwarding (name/type_name) and trim case fold into neighbours |
| renderer/worker/server/services/rend/setRendererSelectionService.test.ts | 7 | 7 | KEEP | kinds table, txn, recordOp, two distinct hand-written guards |
| renderer/worker/server/services/rend/createRendererOnObjectService.test.ts | 6 | 6 | KEEP | txn labels, newObj=false, map policy gate, group vs preset |
| renderer/worker/server/services/rend/changeRendererTypeService.test.ts | 6 | 6 | KEEP | orchestration order, ui_order regression, 4 distinct guards |
| renderer/worker/server/services/rend/createRendererGroupService.test.ts | 5 | 4 | FOLD | "verbatim name" + "trims" are one path |
| renderer/worker/server/services/rend/generateRendererSurfObjService.test.ts | 4 | 4 | KEEP | (skim) two colour branches, uniq names, recordOp, type guard |
| renderer/worker/server/services/rend/getRendererChangeTypesService.test.ts | 4 | 3 | FOLD | legacy-type case is one more value through the same filter |
| renderer/worker/server/services/rend/atomIntrEditService.test.ts | 3 | 3 | KEEP | (skim) angle/torsion atoms not in joins.itest (distance only); recordOp numbering |
| renderer/worker/server/services/rend/getSiblingRendererNamesService.test.ts | 2 | 1 | TRIM | (skim) "empty when no sibling matches" = same-path-repeat |
| renderer/worker/server/services/sceneTree/sceneOpsService.test.ts | 16 | 16 | KEEP | already folded; each test is a TS branch, txn label or recordOp |
| renderer/worker/server/services/sceneTree/sceneTreeService.test.ts | 14 | 7 | TRIM | 3 well-formed parses covered-by joins.itest, 1 fold (two null cases), 1 helper guard, 1 forwarding, 1 type-guaranteed |
| renderer/worker/server/services/sceneTree/reorderSceneNodeService.test.ts | 13 | 10 | TRIM | 2 same-path-repeat, 1 helper guard |
| renderer/worker/server/services/sceneTree/bulkSceneNodeOpsService.test.ts | 8 | 6 | TRIM | "Hide multiple" label folds into the cascade test; 1 helper guard |
| renderer/worker/server/services/scene/createNewSceneAndViewService.test.ts | 8 | 7 | TRIM | 1 test compares the call list with the constant the code iterates |
| renderer/worker/server/services/scene/sceneBgColorService.test.ts | 7 | 6 | TRIM | "every entry not-found" = helper guard x4 |
| renderer/worker/server/services/scene/saveSceneService.test.ts | 6 | 3 | TRIM | 1 forwarding (getSceneSaveInfo), 2 helper guards |
| renderer/worker/server/services/scene/sceneExportCaps.test.ts | 6 | 4 | TRIM | 2 same-path-repeat / cannot-fail |
| renderer/worker/server/services/scene/proposeUniqNameService.test.ts | 4 | 4 | KEEP | (skim) already a table + tryBare/parens rules |
| renderer/worker/server/services/scene/listSceneObjectsService.test.ts | 4 | 2 | TRIM | (skim) 1 helper guard, 1 covered-by parseSceneTreeJSON test |
| renderer/worker/server/services/scene/proposeNewTabNamesService.test.ts | 3 | 3 | KEEP | (skim) only what the service adds |
| renderer/worker/server/services/scene/createViewInSceneService.test.ts | 3 | 3 | KEEP | (skim) hand-written guard, cam save/create/load order |
| renderer/worker/server/services/scene/sceneLook.test.ts | 2 | 2 | KEEP | (skim) one undo step, no-op when same |
| renderer/worker/server/services/scene/getSceneCloseInfoService.test.ts | 2 | 1 | TRIM | (skim) second test is getter forwarding; guard is hand-written, keep it |
| renderer/worker/server/services/scene/getViewTabLabelService.test.ts | 2 | 2 | KEEP | (skim) label composition + hand-written guard |
| renderer/worker/server/services/select/selectObjectMolService.test.ts | 11 | 7 | TRIM | 3 folds, 1 helper guard |
| renderer/worker/server/services/select/getMolStructureService.test.ts | 10 | 7 | TRIM | 3 well-formed parses covered-by joins.itest; tolerant ones stay, one per reader |
| renderer/worker/server/services/select/selectionServices.test.ts | 9 | 8 | TRIM | 1 helper guard |
| renderer/worker/server/services/select/applyMolSelStringService.test.ts | 6 | 5 | TRIM | 1 helper guard |
| renderer/worker/server/services/select/rectSelectService.test.ts | 4 | 4 | KEEP | (skim) owner of the shared selection tail |
| renderer/worker/server/services/select/lassoSelectService.test.ts | 4 | 4 | KEEP | (skim) only what the lasso adds |
| renderer/worker/server/services/select/getSelDefsService.test.ts | 4 | 4 | KEEP | (skim) scope mapping, tolerant parse, currentSel rules |
| renderer/worker/server/services/select/validateSelectionService.test.ts | 4 | 4 | KEEP | (skim) runs the real `makeSel`, which has no test of its own: de facto its owner |
| renderer/worker/server/services/select/focusMolSelection.test.ts | 1 | 1 | KEEP | (skim) recordOp contract |
| renderer/worker/server/services/style/styleOpsService.test.ts | 11 | 10 | TRIM | 1 helper guard |
| renderer/worker/server/services/style/styleFileService.test.ts | 9 | 9 | KEEP | each is a guard, txn label, save-in-place rule or recordOp |
| renderer/worker/server/services/style/styleSetEditService.test.ts | 7 | 6 | TRIM | well-formed parse covered-by joins.itest |
| renderer/worker/server/services/style/styleSetListService.test.ts | 1 | 1 | KEEP | (skim) scene-before-global order is TS-owned; joins.itest looks sets up by name, not by order |
| renderer/worker/server/services/navi/naviToolServices.test.ts | 18 | 10 | TRIM + FOLD | One literal duplicate test (same setup, same assertion), null/'' and no-hit/non-MolCoord repeats of one guard line, two tests whose only assertion is covered by a neighbour, one result assertion that belongs in the recordOp test |
| renderer/worker/server/services/navi/measureService.test.ts | 11 | 9 | FOLD | "default name" and "crosshair on each pick" re-run the path of the first test with one extra `expect` each |
| renderer/worker/server/services/navi/bondEditService.test.ts | 11 | 10 | TRIM | "parses getNostdBondsJSON" is a `JSON.parse` passthrough; covered-by joins.itest "lists its non-standard bonds: the disulfides of the file and one added" |
| renderer/worker/server/services/navi/naviHoverService.test.ts | 3 | 3 | KEEP | (skim, but read fully) label wire shape, highlight state, stale-answer guard: three distinct contracts |
| renderer/worker/server/services/navi/atomLabels.test.ts | 1 | 1 | KEEP | (skim) recordOp contract |
| renderer/worker/server/services/helpers/genericProps.test.ts | 15 | 12 | TRIM + FOLD | Three `getGenericProps` label tests walk one `typeLabelOf` switch -> 1 table test; "parses the emitted default value" is covered by two neighbours; the set-in-txn test duplicates the service test and is reduced to its one unique assertion |
| renderer/worker/server/services/helpers/pickReaderName.test.ts | 13 | 8 | FOLD | 3 ceiling tests + the constant test are one rule (`cap > 0 ? cap : DEFAULT`); `.cif.gz` and plain `.pdb` repeat paths already taken |
| renderer/worker/server/services/helpers/applyReaderOptions.test.ts | 12 | 7 | FOLD | Mapping table is a wire contract (reader property names) and stays; pairs that take the same `case` with other values fold (mtz x2, msms x2, psf/amberprm x3, no-op x2) |
| renderer/worker/server/services/helpers/rendGroup.test.ts | 9 | 6 | TRIM | "group naming itself" takes the same early return as "nesting"; `isRendGroup` is exercised by three surviving tests; "no snapshot" is `?? []` |
| renderer/worker/server/services/helpers/selName.test.ts | 7 | 3 | FOLD | `quoteSelName` has two branches (3 tests on the template branch); `isValidUid` is one predicate (3 tests) |
| renderer/worker/server/services/helpers/styleEntriesHelper.test.ts | 6 | 3 | FOLD | Four "unreadable -> []" tests are one tolerant-read contract |
| renderer/worker/server/services/helpers/defPaintColoring.test.ts | 5 | 5 | KEEP | (skim) each test a distinct rule (theme cycling, copy-once, legacy look, menu choice, theme list) |
| renderer/worker/server/services/helpers/mapRendererStyles.test.ts | 3 | 3 | KEEP | (skim) TS-owned style-name logic |
| renderer/worker/server/services/helpers/sceneResolver.test.ts | 3 | 3 | KEEP | (skim) owner of the scene/view guard that service tests rely on |
| renderer/worker/server/services/helpers/wrapperCast.test.ts | 3 | 3 | KEEP | (skim) owner of the cast guard |
| renderer/worker/server/services/helpers/atomintr.test.ts | 2 | 2 | KEEP | (skim) recordOp contracts |
| renderer/worker/server/services/helpers/safeReadHelper.test.ts | 1 | 1 | KEEP | (skim) owner of safeRead |
| renderer/worker/server/services/helpers/rendererFilter.test.ts | 1 | 1 | KEEP | (skim) low value (pins a one-entry constant set) but 16 lines; see Unsure |
| renderer/worker/server/services/helpers/traceStickStyles.test.ts | 1 | 1 | KEEP | (skim) joins TS default style names with the shipped `data/default_style.xml` |
| renderer/worker/server/services/view/viewXformService.test.ts | 9 | 8 | TRIM | "reads zoom/slab/distance and center components" is a getter forward |
| renderer/worker/server/services/view/viewInputParamsService.test.ts | 7 | 5 | FOLD + TRIM | tbrad / hitprec are the same `valid()` + persist path; the "unavailable" guard is asserted three times |
| renderer/worker/server/services/view/labelDefaultsService.test.ts | 5 | 5 | KEEP | (skim) style-key names and bold/italic mapping are the wire contract to the user style set |
| renderer/worker/server/services/view/framing.test.ts | 2 | 2 | KEEP | (skim) TS-owned numerics |
| renderer/worker/server/services/view/viewAnim.test.ts | 2 | 2 | KEEP | (skim) call-order contract |
| renderer/worker/server/services/undo/undoRedoServices.test.ts | 3 | 2 | TRIM | "collects descriptions in index order" is covered twice (actionLog.test + joins.itest) |
| renderer/worker/server/services/undo/undoStepHistory.test.ts | 2 | 2 | KEEP | (skim) failure message state machine |
| renderer/worker/server/services/app/shutdown.test.ts | 3 | 1 | FOLD | `cancelAllJobs` is two calls and a literal; tests 2 and 3 re-run it with other counts |
| renderer/worker/server/services/app/drainLogMessages.test.ts | 3 | 3 | KEEP | (skim) read-then-clear order, missing MsgLog, and a source-grep regression pin (see Unsure) |
| renderer/worker/server/services/actions/actionLibrary.test.ts | 3 | 3 | KEEP | (skim) macro round trip, refusals, one-undo-step multi-target run |
| renderer/worker/server/services/colorPickerService.test.ts | 7 | 7 | KEEP | Read fully. Each test is a distinct branch of `compileColor` / `getNamedColors` (throw vs null are separate code paths; null has a crash-regression comment) |
| renderer/worker/server/services/withUndoTxn.test.ts | 6 | 5 | TRIM | "never commits an empty transaction" asserts a subset of "rolls back on a fail result" |
| renderer/worker/server/services/index.test.ts | 3 | 3 | KEEP | (skim) registry contracts |
| renderer/worker/server/workerServiceDispatch.test.ts | 18 | 11 | TRIM+FOLD | 2 same-path-repeats in the `_methods` reply branch; 5 no-reply cases go through one `reply` closure -> 1 `it.each` (4 rows); built-in `_methods` key list is type-guaranteed |
| renderer/worker/server/inputEvents.test.ts | 9 | 6 | FOLD | mouseDown/mouseMove are the same `makeModif` path; 3 gesture cases -> 1 `it.each` (3 rows: pinch / rotate / other) |
| renderer/worker/server/saveUserStyleService.test.ts | 8 | 6 | TRIM | "propagates the saveStyleSetToFile result" = forwarding; "StyleManager unavailable" = second hand-written guard of the same function (keep one: the uid < 0 one) |
| renderer/worker/server/removeView.test.ts | 4 | 4 | KEEP | teardown order, regression (skim: read fully) |
| renderer/worker/server/workerLauncherCrash.test.ts | 3 | 2 | TRIM | "registers error and unhandledrejection listeners" is covered by the two tests that dispatch those events and require the post |
| renderer/worker/server/workerTeardown.test.ts | 3 | 3 | KEEP | listener unsubscribe regression; 3 distinct rules |
| renderer/worker/server/textRender.test.ts | 2 | 2 | KEEP | write-back contract with C++ |
| renderer/worker/server/activateView.test.ts | 2 | 2 | KEEP | orchestration + guard |
| renderer/worker/server/engineWithoutHost.test.ts | 1 | 1 | KEEP | load-time browser-global check for every service module |
| renderer/worker/server/gfxManagerContract.test.ts | 1 | 1 | KEEP (reserved) | owned by the gfx refactoring |
| renderer/worker/server/gfxManagerDrawState.test.ts | 3 | 3 | KEEP (reserved) | owned by the gfx refactoring |
| renderer/worker/server/actions/actionLog.test.ts | 14 | 14 | KEEP | rows vs undo stack, recordOp once, qax export; see Unsure for 3 per-service cases |
| renderer/worker/server/actions/actionLogCoalesce.test.ts | 4 | 4 | KEEP | run merging rules, each distinct |
| renderer/worker/server/actions/defaultActions.test.ts | 1 | 1 | KEEP | shipped data file vs catalogue |
| renderer/worker/server/actions/qax/qaxCodec.test.ts | 3 | 3 | KEEP | golden file round trip, typed args, refusals |
| renderer/worker/server/catalog/refs.test.ts | 6 | 6 | KEEP | name / path resolution rules, each `it` a rule table |
| renderer/worker/server/catalog/newName.test.ts | 2 | 2 | KEEP | (skim: read fully) name rule + where it is checked |
| renderer/worker/server/catalog/outputFile.test.ts | 2 | 2 | KEEP | file-access confinement |
| renderer/worker/server/catalog/toolSchema.test.ts | 1 | 2 | KEEP (receives argValues) | "null" string rule |
| renderer/worker/server/catalog/argValues.test.ts | 1 | 0 | MERGE into catalog/toolSchema.test.ts | same function (`readToolArgs`), same `defineOp` fixture; test kept, file and its boilerplate go |
| renderer/worker/server/catalog/fileLoad.test.ts | 1 | 1 | KEEP | renderer naming rule |
| renderer/worker/server/catalog/windowHost.test.ts | 1 | 1 | KEEP | push channel + reply by id |
| renderer/worker/server/catalog/ops/animOps.test.ts | 2 | 2 | KEEP | element naming parsed in TS; listed props vs writable set |
| renderer/worker/server/catalog/ops/editOps.test.ts | 1 | 1 | KEEP | `node.*` filter done by the op |
| renderer/worker/server/catalog/ops/geometry.test.ts | 3 | 3 | KEEP | only TS geometry; torsion sign regression |
| renderer/worker/server/catalog/ops/loadFormatOps.test.ts | 2 | 2 | KEEP | reader pinned (regression) + option shaping |
| renderer/worker/server/catalog/ops/molOps.test.ts | 1 | 1 | KEEP | result formatting + failure stays failure |
| renderer/worker/server/catalog/ops/moreOps.test.ts | 1 | 1 | KEEP | QDF version rule owned by the op |
| renderer/worker/server/catalog/ops/rendererOps.test.ts | 3 | 3 | KEEP | paintColor -> coloring id map; add_paint regression |
| renderer/worker/server/catalog/ops/viewOps.test.ts | 3 | 3 | KEEP | no selection write, no undo txn, rotation order |
| renderer/worker/server/gfx/bufferUpload.test.ts | 12 | 10 | FOLD | the three plain "upload gate" cases are one rule (upload iff updated, draw either way) |
| renderer/worker/server/gfx/fboStore.test.ts | 7 | 6 | FOLD | depth format + attachment point are two asserts on the same `createFramebuffer` call |
| renderer/worker/server/gfx/shaderStore.test.ts | 3 | 3 | KEEP | UBO lifetime rules |
| renderer/worker/server/gfx/viewLoopController.test.ts | 2 | 2 | KEEP | frame-rate regression |
| renderer/worker/client/AsyncCueMolBusy.test.ts | 10 | 5 | TRIM+FOLD | 3 isBusy cases contained in the concurrent-requests test; 3 subscribeBusy edge cases -> 1 |
| renderer/worker/client/workerTransportOnerror.test.ts | 7 | 7 | KEEP | 4 crash signals map to 3 sources (distinct rows) + terminate / reject / report-once; dead helper `afterAllRestoreWorker` can go |
| renderer/worker/client/transportPending.test.ts | 7 | 3 | FOLD | reply-routing / orphan trio is one `_pending` lookup; terminate pair is one contract; forwarder pair is one call |
| renderer/worker/client/asyncCueMolInvoke.test.ts | 7 | 7 | KEEP | wire shapes of the call / reply / transfer |
| renderer/worker/client/eventSlots.test.ts | 7 | 7 | KEEP | lazy-parse rules, each a distinct branch of `EventSlots.notify` |
| renderer/worker/client/workerTransportStreamProgress.test.ts | 4 | 1 | FOLD+TRIM | 3 listener cases are one Set fan-out; "does not interfere with regular RPC replies" covered by asyncCueMolInvoke |
| renderer/worker/shared/result.test.ts | 11 | 4 | FOLD+TRIM | one-assert-per-`it` on 3 four-line functions; 2 cannot-fail cases |
| renderer/worker/shared/longTaskProgress.test.ts | 5 | 5 | KEEP | (skim: read fully) seq tagging across await, tracked-only, op suppression |
| renderer/worker/shared/multiGradPresets.test.ts | 4 | 4 | KEEP | each preset is its own switch branch; UXP parity data |
| renderer/worker/shared/inDevModif.test.ts | 4 | 4 | KEEP | TS mirror vs C++ header; decodeClick missing-vs-zero |
| renderer/worker/shared/calls/index.test.ts | 3 | 2 | TRIM | "cover ALL_SERVICE_KEYS exactly" compares the test's own slice list with a constant built from the same slices |
| renderer/worker/shared/pdbEntryInfo.test.ts | 3 | 3 | KEEP | tolerant parsing of remote JSON |
| renderer/worker/shared/dbSources.test.ts | 3 | 3 | KEEP | URL / reader / gzip table |
| renderer/worker/shared/presetUtils.test.ts | 3 | 3 | KEEP | (skim) 17 lines, 3 rules of one function; folding would save ~5 lines |
| renderer/worker/shared/sceneTabOps.test.ts | 2 | 2 | KEEP | (skim: read fully) |
| renderer/worker/shared/pdbUrls.test.ts | 1 | 1 | KEEP | (skim: read fully) |
| renderer/worker/shared/fileOpenDefaults.test.ts | 1 | 1 | KEEP | (skim: read fully) regression |
| renderer/worker/testing/fakes.test.ts | 11 | 10 | FOLD | "is accepted by the production parser" joins the JSON-shape test above it |

## 2. Details (files with action != KEEP)

### Part M: coloring/ + anim/animDetailService, anim/animationService

**coloring/rendererColoringService.test.ts** (61 -> 51, about -110 lines)
- Remove `paint-type-bfac creates BfacColoring and assigns to rend.coloring` -- forwarding (id -> createObj -> setter); covered by engine.itest.ts "a coloring mode replaces the coloring object of a renderer" on the real engine, and the id still runs in `setRendererColoring(%s) records the op that applies the same choice` and `%s: every coloring choice leaves the special mode`.
- Remove `queries global (id=0) and scene-local entries` -- covered-by `lists the merged /Paint$/ presets by hue, without molcol / Woody, user ones last` (its expected list can only be produced by reading both id 0 and id 7).
- Fold `excludes the "*selection" renderer (UXP paint_coloring_filter)` into `lists objects with a coloring property + their paint-capable child renderers`: add the `*selection` renderer to that fixture (2 -> 1).
- Paint entry CRUD (11 -> 6):
  - fold `addPaintEntry uses append when idx === size`, `addPaintEntry uses insertBefore for mid-list inserts`, `removePaintEntry calls removeAt and wraps in undo`, `updatePaintEntry calls changeAt with compiled sel + color` into one case "each edit lands on the list under its own undo step": assert `getEntries()` after each and the four txn labels (`Add paint entry`, `Delete paint entry`, `Change paint entry`; the last one and `Move paint entry` are not pinned today). The append-vs-insertBefore split stays as two rows of it.
  - fold `movePaintEntry remove-then-insert (move down)` + `(move up)` into one case (two rows: the index arithmetic differs by direction).
  - fold `skips materialize when coloring is already non-default` into `materializes default coloring before mutating (UXP isPropDefault guard)`.
  - keep `movePaintEntry rejects out-of-range fromIdx`, `paint CRUD short-circuits when coloring is not PaintColoring`, `records each edit as its paint op, rows numbered from 1`.
- Remove `setRendererColoring "paint-type-paint" on object` -- asserts only `ok` and `getObject(10)`; the object route is one helper (`resolveColoringTarget`, colorTargets.ts) already pinned by `getRendererColoringState resolves via scene.getObject`, and the write path on an object by `records the other coloring writes with their target, and values as text`. Keep `setRendererColoring rejects style-* on object (no applyStyles)`.
- Fold `accepts dsurface as an Elepot-capable surface` into `returns elepotParams when surface + colormode == "potential"` as a second surface type (3 -> 2 in that describe).
- Everything else stays: undo label table, getPaintColoringStyles (hue order, label fallback, malformed JSON), Default/Solid regressions, MOLFANC target seeding (isosurf / molsurf / dsurface / existing target), getRendererColoringState gates (7), setRendererDefaultColor `$molcol` rule, cpk table (3 rows), per-class params (3 mappers; engine.itest only reads `rainbowParams.mode`), setColoringProp (3), setRendererElepotProp (2), paint-type-elepot (4, incl. the reported no-ElePotMap bug), "leaving a special colormode" (4), recorded ops (3).

**coloring/multiGradService.test.ts** (24 -> 21, about -40 lines)
- Remove `histogramPercentileRange > interpolates inside the boundary bins` -- same-path-repeat: `getMultiGradState > computes the central-95% percentile range from the map histogram` runs the same interpolation with known numbers and also pins the rebin call. Keep `returns null for empty or zero-mass histograms`.
- Fold `abort without originalNodes fails` into `abort restores originalNodes txn-free` (one abort case, two rows).
- Fold `setMultiGradColorMap > writes color_mapname inside one undo txn` into `records a committed write as set_multigrad_nodes ..., and a map change as set_node_prop` (it already makes that call; add the `color_mapname` and `startUndoTxn('Change color map')` assertions there).
- Note, not a count change: `shouldRefetchMultiGrad` is a renderer hook's filter (`features/coloring/useMultiGradState.ts`) tested from a worker service test; move it next to that hook when the file is touched.

**coloring/paintClipboardService.test.ts** (16 -> 14, about -25 lines)
- Remove `statelessness > a copy leaves nothing behind for a paste to find` -- the assertion is `pastePaintEntries(entries: [])` fails with no append and no txn, which is exactly `pastePaintEntries > is a no-op when handed no rows`; the preceding copy cannot change it (there is no module state to leak), so the case cannot fail on its own.
- Remove `removePaintEntries > materializes a style-default coloring before deleting` -- same helper call (`materializeColoringIfDefault`) as `cutPaintEntries > materializes a style-default coloring before deleting`; keep one per module (paintClipboard: the cut case; paintCrud: the move case; applyColoring: the setColoringProp case).
- Keep the rest. `cutPaintEntries` and `removePaintEntries` "descending under a single undo txn" are two functions with their own bodies and labels: both stay.

**anim/animDetailService.test.ts** (49 -> 45, about -55 lines)
- Remove `getAnimElementGenericProps parses the AnimObj getPropsJSON into entries` -- covered-by `reports start / end read-only and refuses to write them` (same parse, asserts keys and flags) and on the real engine by joins.itest.ts "animation times" (reads `getAnimElementGenericProps` entries).
- Remove `setAnimElementGenericProp writes via setProp inside an undo txn` -- covered-by `commit with originalValue restores it first, then writes in one transaction` (log `startTxn, set angle=45, commitTxn`); move the label assertion `Change property: angle` into that case.
- Fold `setAnimElementGenericProp op:reset calls resetProp` into `resetAnimElementGenericProps resets every key in one txn` (forwarding of one branch; the recorded form of both is in `the Generic tab records ...`).
- Remove `re-bases absolute -> relative against the new reference's absEnd` -- same scenario and numbers as `writes the name first, then start, then end, inside one transaction` (B 4000-5000 made relative to A), which also pins the order.
- Keep all preview/commit/abort cases, time-reference guards, name guards, rename cascade, siblings, recorded ops.

**anim/animationService.test.ts** (34 -> 28, about -60 lines)
- Remove `derives the element type from getClassName()` -- covered-by `maps each AnimObj to a strip element (ms), resolving relative times first` (asserts `type: "CamMotion"` / `"SimpleSpin"`).
- Remove `swallows a resolveRelTime() throw and still lists elements` -- covered-by `marks an unresolved chain per element, resolving the rest in TS, and names the cause` (same `resolveThrows`, asserts all three elements).
- Remove `animPause / animStop call the matching AnimMgr method` -- forwarding; the `animate` op row in opMatrix.ts runs stop on the real engine.
- Remove `animRemoveElement calls removeAt in an undo txn` -- covered-by `animRemoveElement cuts loose the elements that chained to it` (same label and `removeAt(0)` assertions).
- Fold `animAddElement keeps an existing __current and never overwrites a set startcam`, `animAddElement leaves the start camera alone without an active view`, `animAddElement does not point startcam at a camera the save failed to create` into one table "does not adopt __current when ..." (3 rows -> 1 case).

### Part A: services: clipboard, props, renderjob, renderSettings, camera, apbs, anim (rest)

**clipboard/sceneClipboardService.test.ts (30 -> 27, about -35 lines)**
- Remove `pastes a payload that carries no source name (a foreign copy)` (camera describe). Category: covered-by `camera paste calls scene.setCamera + notifyLoaded under "Paste camera" txn`. The `copyPaste` helper already passes only `kind` / `form` / `bytes`, and `form` defaults to `'single'` in `paste.ts`, so both tests run the identical call and assert the same `newName` and `setCamera('cam0', ...)`. The past bug the comment refers to (fixed fallback name) is held for object and renderer by the `it.each` `$nodeType paste names the copy after the restored XML, not a fixed default`.
- Fold into one `it.each` (3 rows): `object paste uniquifies the name on conflict (mol1 -> mol1_1)`, `renderer paste uniquifies the name against existing renderers`, `style paste uniquifies the name when it collides with an existing one`. Rows are distinct rules in `names.ts` (scene-wide, per-object, per-scope). Keep `camera paste uniquifies on name collision via copy{i}_<orig>` separate (different fixture and a different candidate format). This fold is optional; it saves about 20 lines.
- Everything else survives: wire shape `it.each`, rendGroup copy, the three `copyNodes` refusals, group-as-renderer type check, txn labels, group clear / join, the three rendArray cases, both recordOp tests, style scope guard, register failure, both statelessness tests.

**props/genericPropsService.test.ts (27 -> 25, about -15 lines)**
- Fold `falls back to the molecule a surface renderer names in \`target\`` and `falls back to the boundary molecule of a map renderer` into one `it.each` (2 rows: `target` / `MolSurfObj`, `bndry_molname` / `DensityMap`). Same loop over `MOL_NAME_PROPS` in `selContext.ts`; the rows are the two entries of that table.
- Fold `has no molecule for a Scene node` into `reports no molecule when the named one is gone, rather than a wrong uid` (one extra `expect`). The Scene case is a one-line early return.
- Survive unchanged: all 16 `setGenericProp` tests, `answers with the client object of a molecular renderer`, `an Object node answers for itself, and only when it is a molecule` (holds the `typeLabel` regression), all 5 non-resettable tests.

**renderjob/renderJobAnimation.test.ts (26 -> 22, about -35 lines)**
- Remove `does not encode when makeMovie is off (no ffmpeg task)`. Same-path-repeat of `renders every frame, writes them to the output folder and stops the animation` (default `makeMovie: false`). Add `expect(queueTask).toHaveBeenCalledTimes(FRAME_COUNT)` to that test.
- Merge `restores the start camera when the job is cancelled` (start camera describe) into `stops the animation when the job is cancelled`: same cancel path; add `expect(animMgr.startcam).toBe('')` to the surviving test.
- Fold `fails before rendering a frame when ffmpeg is missing`, `fails before rendering a frame when no ffmpeg is configured` and `renders the frames without ffmpeg when makeMovie is off` into one test "checks ffmpeg before the first frame, only when a movie is asked for": the two branches of `resolveFfmpeg` (`encodeSpec.ts`) with their messages, plus the `if (movie.makeMovie)` gate in `startAnimJob`. Keep the `writeFrame` / `queueTask` not-called assertions.
- Survive: first-frame setup, the other 4 start-camera tests, encode after frames, whole-job progress, preview rate limit, dupLastFrame, both start guards, purge of an earlier render (regression), missing movie file (regression), both re-encode tests, all 4 in-process tests. The in-process `encodes the frames with ffmpeg once they are all rendered` is not a repeat of the external one: it pins the hand-over from the in-process branch of `pollJob` to `pollEncode`.

**renderjob/ffmpegEncode.test.ts (6 -> 5, about -6 lines)**
- Remove `maps the output file name to the format extension`. Covered-by `builds the h264 command with the frame pattern, count, bitrate and yuv420p` (`movie.mp4`), `omits the bit rate for the raw codec` (`movie.mov`) and `emits no codec option for animated GIF` (`movie.gif`), which assert the same `movieOutputPath`.

**apbs/calcApbsPotService.test.ts (8 -> 6, about -14 lines)**
- Remove `names the new object pot_<mol> when no name is given`. Covered-by `records calc_elepot with the resolved job arguments when the map is loaded`, which runs with `elepotName: ''` and expects `name: 'pot_1crn'`; `run.ts` uses the one `entry.elepotName` for the object and the record. Optionally add `expect(rw.potObj.name).toBe('pot_1crn')` there.
- Remove `pushes an apbs-progress channel update on start`. Category: cannot-fail / constant compared with itself (`emit` in `jobs.ts` passes `APBS_PROGRESS_CHANNEL`, the test compares with the same import). That a push happens is held by `apbs/jobs.test.ts` and by the `complete` push in the poll test.

**anim/timeRefGraph.test.ts (20 -> 17, about -15 lines)**
What `joins.itest.ts` "animation times" already compares with C++: chain offsets from the END of the reference, list-order independence, a duplicate name binding to the first carrier, and cycle states plus the loop text. Those unit rows stay anyway, one each, because `npm test` does not run the itest and TS implements the rule itself. Not reached by the itest, so TS-only: `missing` / `upstream` states and their messages, upstream of a cycle, the `duplicateNames` list, empty name never binding, all of `checkTimeRef`, `checkName`, `describeResolveFailure`.
- Remove `resolves absolute elements to their own offsets`. Covered-by `offsets a chained element from the END of its reference, whatever the list order` (row A is an absolute element).
- Fold `treats a self-reference as a cycle of one` into `marks every element on a loop as cycle and the ones feeding it as upstream`: same `onPath` branch with a loop of length 1; keep the `'Cyclic reference: A -> A'` assertion as a second graph in that test.
- Fold `accepts the empty name as absolute with base 0` and `resolves a legal reference to its absolute end` into one test (the two accepting results).
- Survive: missing + upstream, loop + upstream, duplicate name, empty name, the 6 rejecting `checkTimeRef` cases (each its own check and message), 3 `checkName`, 2 `describeResolveFailure`.

**anim/animResolveHelper.test.ts (8 -> 6, about -22 lines)**
- Remove `visits every live object with its index`. Covered-by `stops and returns the first non-undefined callback result` (visit order and index) and `skips an entry whose getAt(i) throws (continue) and a null entry`.
- Fold `returns null when the TimeValue cannot be created` into `rounds to whole milliseconds`.
- Survive: skip, early stop, size-read fallback, `tryResolveRel`, `readTimeRefInputs`.

**anim/pauseInactive.test.ts (4 -> 3, about -5 lines)**
- Remove `pauses everything playing when no view is active`. Same-path-repeat of `pauses the playing scenes that are not the active one`: with `activeSceneUid === undefined` the `uid === activeSceneUid` test is simply never true.

### Part B: services: file, map, molops, morph

**file/objectSaveService.test.ts** (20 -> 15, about -45 lines). Source: `S/file/objectSave.ts`.
- DELETE "filters out writers not in the compatibility CSV": covered-by "returns compatible writers in the order they were listed" in the same file (default fixture has `mmcif` in the catalogue but not in the CSV, and that test asserts `['pdb','xyz']`).
- FOLD "handles Windows-style backslashes in obj.src" into "uses copy_of_<leaf> + parent dir when obj.src is non-empty" (same-path-repeat: `basenameOf`/`dirnameOf`; make it two rows posix / windows).
- FOLD "returns ok:false when there are no compatible writers" into "returns ok:false when qdf was the object's only writer" (same branch `candidates.length === 0`; keep the qdf one, it carries the design reason).
- DELETE "returns ok:false on scene / object lookup failure" (the one under `getObjectSaveInfo`) and "returns ok:false when the scene is missing" (`listSavableObjects`): guard repeat. Scene half is `getSceneOrNull` (sceneResolver.test: "getSceneOrNull / getViewOrNull return the handle, or null for an unknown id"); the hand-written object half keeps its one case in "returns ok:false on scene / object lookup failure" under `saveObjectToFile`, which also asserts `createHandler` is not reached. Lower confidence than the other items: these are three functions, I keep one case for the file.
- SURVIVE (15): order+shape of filters, default name without src, copy_of (2 rows), preferredWriter to head, unknown/already-first preferred, hides qdf, qdf-only fails, saveObjectToFile x7 (call chain, partial selection without link, msg log, empty args, createHandler throws, detach on write throw, lookup failure), listSavableObjects "keeps only objects that have at least one compatible writer".

**file/loadSceneService.test.ts** (15 -> 11, about -42 lines). Source: `S/file/loadScene.ts`.
- DELETE "replaces the scene: clearAllData runs before the read (UXP onReloadScene parity)": covered-by "runs clearAllData -> setPath -> attach -> read -> detach -> setName -> loadViewFromCam, with NO undo txn" (exact ordered list starting with `clearAllData`). Move its regression comment ("Reload used to merge the file into the live scene") onto the surviving test.
- FOLD "never calls ctx.cmdMgr.getCmd(\"load_scene\") (no LoadSceneCommand path)" into the same call-order test (one extra `expect(getCmd).not.toHaveBeenCalled()`; the fixture's `getCmd` already throws, so every passing test holds it).
- FOLD three tests of the single read-throws path into one: "clears again when the read fails, so no half-read scene survives", "does NOT set the scene name when read throws (name stays the placeholder)", "still calls detach when read throws, and returns the failure (no undo txn)". One test with `viewUids: '10'` asserting: result `{ok:false, code:'io', error:'parse fail'}`, `clearAllData` twice, `detach` called, `setName` not called, `saveViewToCam(10,'__current')`, no undo txn calls.
- SURVIVE (11): call-order test, scene name leaf (posix + windows), read-throws (folded), no SCEREADER match, createHandler null, skips loadViewFromCam with empty view_uids, and all 5 `openSceneFile` tests.

**file/getCompatibleRendererNamesService.test.ts** (13 -> 9, about -70 lines). Source: `S/file/getCompatibleRendererNames.ts` (reader choice is `pickReaderName`, type filter is `initialRendererTypes` -> `isInitialRendererType`).
- FOLD into one test (same path through `isInitialRendererType`, one combined list `'simple,*selection,ms2test,symm,gpu_mapmesh,disorder,atomintr,cartoon'` -> `['simple','cartoon']`): "hides legacy renderer types (gpu_mapmesh) from the density-map type list", "filters out test-renderers and *-prefixed special entries", "does not offer a renderer that would come up empty on a new object". Keep the comment about disorder/atomintr. (No other test pins `EMPTY_AT_LOAD_RENDERER_TYPES` or `RENDERER_TEST_TYPES`, so one must stay here.)
- DELETE "with readerName=\"mmcif\": explicit override skips the lookup entirely": same contract as "uses createHandler(readerName, 0) directly without consulting getInfoJSON2"; add `expect(env.searchReaderByContent).not.toHaveBeenCalled()` to the survivor.
- DELETE "content-first mode: sniff over all user-facing readers drives the choice": forwarding of `contentFirst` to `pickReaderName`; the behaviour is owned by pickReaderName.test "content-first never sniffs qdf* readers (csv excludes them)".
- SURVIVE (9): explicit readerName, type filter (folded), empty objType fallback, ext lookup, no reader -> EMPTY_RESULT, category filter (no pickReaderName test has a non-zero category row, so this is its only owner), "ext-first mode: sniff verdict overrides JSON-order first hit" (the named .cif regression at service level), "ext-first mode: sniff empty -> falls back to first candidate" (only owner of the `hit || candidates[0]` fallback), TrajBlock case.

**file/loadObjectService.test.ts** (10 -> 8, about -22 lines). Source: `S/file/loadObject.ts`.
- DELETE "non-.gz path: does NOT set compress": covered-by the happy-path test's exact `calls` list (no `compress=` entry).
- DELETE "contentFirst flag is forwarded to pickReaderName": forwarding.
- SURVIVE: happy path, no-coordinates, ".gz path", objectName override, explicit readerName, no reader matched, read() throws -> rollback + io, requireRenderer refusal.

**file/getReaderDefaultOptions.service.test.ts** (5 -> 3, about -15 lines). Source: `S/file/getReaderDefaultOptions.ts` (`PROPS_BY_NICKNAME`).
- FOLD "reads PDB reader props (incl. autoTopoGen) off the handler", "reads mmCIF reader props (loadsecstr instead of build2ndry/loadsegid)", "reads CCP4 map reader props" into one `it.each` of 3 rows (nickname, sentinel bag incl. foreign props, expected values). Assert with exact key lists (`Object.keys(res.values).sort()`), which also closes the `subsample` hole noted under Gaps.
- SURVIVE: the it.each, "returns empty values without creating a handler for option-less readers", "reports failure when the handler cannot be created".

**file/editServiceTxnWrap.test.ts** (3 -> 0, DELETE file, -157 lines).
- "wraps body with startUndoTxn(\"Open file\") and commitUndoTxn": covered-by loadObjectService.test "happy path: setPath -> applyReaderOptions -> createDefaultObj/attach/read/detach -> name -> addObject -> setupRenderer (in txn)" (exact list with `start:Open file` ... `commit`).
- "calls rollbackUndoTxn and returns the failure on error": covered-by loadObjectService.test "read() throwing rolls back the undo txn and comes back as an io failure".
- "runs reader.read without any startUndoTxn / commit / rollback": covered-by loadSceneService.test "runs clearAllData -> setPath -> attach -> read -> detach -> setName -> loadViewFromCam, with NO undo txn".
- The file's own header says the shapes are "covered in detail by the per-service tests".

**map/densityMapPanelOpsService.test.ts** (18 -> 15, about -30 lines). Sources: `S/map/renderers.ts`, `state.ts`, `props.ts`.
- DELETE "returns empty when scene missing" (listMapRenderers): shared-helper guard, owner sceneResolver.test "getSceneOrNull / getViewOrNull return the handle, or null for an unknown id"; the `{ items: [] }` return is forced by the `Scene | null` type.
- DELETE "returns ok=false when view is not found" (redrawMapCenter): `getViewSceneOrNull`, owner sceneResolver.test "getViewSceneOrNull needs both the view and its scene".
- FOLD "falls back to denSigma=1 when getClientObj() throws" + "falls back to color=\"\" when accessing rend.color throws" into one test (same `safeRead` pattern; one renderer whose `getClientObj` and `color` both throw -> `denSigma: 1`, `color: ''`).
- SURVIVE (15): listMapRenderers x2 (type filter + parent ids; group recursion), getMapRendererState x4 (null state, full state incl. defaults flags, resolved region/kind, fallbacks folded), setMapRendererProp x7 (all distinct branches: plain txn, color via makeColor, preview, commit+restore, commit with default restore, abort, `level` -> `siglevel`), redrawMapCenter x2.

**map/streamLoadDensityMapService.test.ts** (8 -> 7, about -20 lines). Source: `S/map/streamLoad.ts`.
- FOLD "mtzmap + 2fofc: sets clmn_F=FWT, clmn_PHI=PHWT, gridsize=0.25; does NOT set compress" + "mtzmap + fofc: sets clmn_F=DELFWT, clmn_PHI=PHDELWT" into one `it.each` (2 rows: mapType, F, PHI); keep the gridsize / no-compress assertions in the body.
- Optional non-count trim: in "success (2fofc): ..." drop the `supplyDataAsync` count and the two `stream-progress` assertions (owned by streamLoadFromUrlService.test "feeds chunks via supplyDataAsync, posts stream-progress, ..."); a single chunk then suffices.
- SURVIVE: mmcifmap+gzip, mtzmap columns (it.each), ccp4map+em (kind before renderer, fitView, fetch_emdb record), auto (fetch_map_url record), success 2fofc (centre to view, no fit), cancel, HTTP error.

**map/emMapDefaults.test.ts** (8 -> 7, about -13 lines). Source: `S/map/emDefaults.ts`.
- DELETE "calls fitView for every view listed by the scene": covered-by "auto fits the view to a cryo-EM map" (`applyMapCenterPolicy` -> `fitViewsToMap` on a 2-view scene, asserts `fitView` called 2 times).
- SURVIVE: applyMapTypeChoice x2, "is a no-op without fitView or views", applyMapCenterPolicy x4.

**molops/makeMolSurfService.test.ts** (13 -> 8, about -55 lines). Source: `S/molops/makeMolSurf.ts`.
- DELETE "clamps density (>=1) and probe radius (>=0.1) like UXP": covered-by "records create_surface with the resolved name and the clamped numbers; blank selection and auto backend as null" (records `density: 1, probeRadius: 1.4` for inputs 0 / 0; the same two locals are passed to `createSESFromMol`). To keep the link explicit, add one `expect(surf.createSESFromMol).toHaveBeenCalledWith(mol, SEL, 1, 1.4)` to that test.
- DELETE "falls back to a unique sf_<molname> when the name is blank": covered-by the same recordOp test (blank name + existing `sf_1crn` -> recorded `name: 'sf_1crn(1)'`).
- DELETE "returns ok=false when the molecule is missing": second hand-written guard; keep "returns ok=false without building when the selection fails to compile" (it also asserts nothing was created).
- FOLD the three `proposeMolSurfName` tests into one ("suggests sf_<molname> ...", "appends a (N) suffix when the bare name is taken", "returns an empty name when the molecule is missing"): same path with other values (uniqName with / without collision) plus the null-guard; one test with three expects.
- SURVIVE (8): build in txn, recordOp, renderer selection only when given, rollback on throw (service-owned `failFrom` conversion), invalid selection, explicit backend set before generation, `it.each` auto/undefined, proposeMolSurfName (folded).

**molops/superposeMolService.test.ts** (10 -> 8, about -17 lines). Source: `S/molops/superposeMol.ts`.
- FOLD "algo='SSM' calls superposeSSM1 only" + "algo='LSQ' calls superposeLSQ1 only" into one `it.each` (2 rows: algo, called fn, not-called fn); keep the argument-order assertion in the body.
- FOLD "autoRecenter=true fits the view onto the MOVING selection" + "autoRecenter=false leaves the view untouched" into one test (one gate, both sides).
- SURVIVE: dispatch it.each, USalign pivot, recordOp, Trajectory refusal, invalid reference selection, autoRecenter gate, "skipped silently when the moving mol lacks fitView2", rollback on throw.

**molops/analyzeInteractionsService.test.ts** (9 -> 8, about -8 lines). Source: `S/molops/analyzeInteractions.ts`.
- FOLD "rejects min >= max distance" + "rejects maxLabels <= 0" into one `it.each` (2 rows: args override, error pattern), asserting the manager is not called.
- SURVIVE: single-molecule path, recordOp, 2nd selection, 2nd molecule (labels on mol2 uid), reuse of an existing renderer, zero-result without txn, validation it.each, identical second molecule.

**molops/cutSurfByPlaneService.test.ts** (9 -> 7, about -18 lines). Source: `S/molops/cutSurfByPlane.ts`.
- FOLD "sect mode -> (body=false, sect=true)" + "body mode -> (body=true, sect=false)" into one `it.each` (2 rows of the `modeFlags` table).
- DELETE "returns ok=false when the view is missing": `getViewOrNull`, owner sceneResolver.test "getSceneOrNull / getViewOrNull return the handle, or null for an unknown id". Keep "returns ok=false when the surface object is missing" as the one hand-written guard.
- SURVIVE: full mode (plane math + txn), mode it.each, separate mode, numeric suffix, density coercion + recordOp, rollback on throw, surface missing.

**molops/reassignProt2ndryService.test.ts** (8 -> 6, about -16 lines). Source: `S/molops/reassignProt2ndry.ts`.
- DELETE "ok=false when the molecule is missing" and "ok=false when MolAnlManager is unavailable": hand-written guard repeats; keep "assign: ok=false when the selection fails to compile" (also asserts `setProt2ndry` not called).
- SURVIVE: recalc txn, recalc defaults (TS-owned `?? false` / `?? 0`), assign txn, recordOp (type by name), invalid selection, rollback on throw.

**molops/regenMolSurfService.test.ts** (8 -> 7, about -8 lines). Source: `S/molops/regenMolSurf.ts`.
- FOLD "reports canRegen=false when the surface has no origin molecule" + "reports canRegen=false when the origin molecule left the scene" into one test (both sides of `origMol !== '' && !!scene.getObjectByName(origMol)`).
- SURVIVE: stored parameters, non-MolSurfObj row, origin missing (folded), object not resolved (failure-side payload shape), regen txn + recordOp, density coercion, refuses without txn.

**molops/createSymmMolService.test.ts** (7 -> 6, about -7 lines). Source: `S/molops/createSymmMol.ts`.
- DELETE "returns ok=false when the view/object cannot be resolved": `getViewSceneObjOrNull`, owner sceneResolver.test "getViewSceneObjOrNull adds the object looked up on the view's scene, or is null without it".
- SURVIVE: unique name suggestion, copy/transform/add/renderer order in one txn, recordOp (matrix text), copyAtoms false -> rollback, setupRenderer fails after addObject -> rollback, symm renderer missing without txn.

**molops/mergeMolService.test.ts** (7 -> 6, about -11 lines). Source: `S/molops/mergeMol.ts`.
- DELETE "returns ok=false when a molecule is missing": hand-written guard repeat; keep "returns ok=false without touching the manager when the selection fails to compile".
- SURVIVE: copy + recordOp, move, Trajectory refusal, self-merge refusal, deleteAtoms false -> rollback, invalid selection.

**molops/molAnlTool.test.ts** (5 -> 2, about -12 lines). Source: `S/molops/molAnlTool.ts`.
- FOLD the four failure cases into one `it.each` (4 rows: what is missing, expected `{ok:false, error, code}`): "fails with \"scene not found\" for an unknown scene", "fails with \"molecule not found\" when the scene has no such object", "fails with \"invalid selection\" when the selection does not compile", "fails with \"MolAnlManager unavailable\" when the manager service is missing". Each row is a distinct step with its own error.
- SURVIVE: "returns the scene, the molecule, the selection compiled against the scene, and the manager", the it.each.

**morph/morphMolService.test.ts** (13 -> 12, about -14 lines). Source: `S/morph/morphMol.ts`.
- FOLD "refuses the \"(this)\" frame without opening a txn" + "refuses an out-of-range index without opening a txn" into one `it.each` (2 rows: frameIndex 0 / 9).
- SURVIVE: everything else. "parses frames and flags the \"<this>\" entry" stays although `joins.itest.ts` "lists the frames of a morph, the base structure first" joins the same JSON on the real engine: the itest is not part of `npm test`, and the `srctype === '<this>'` mapping is TS shaping.

### Part C: services: rend, sceneTree, scene, select, style

**rend/setupRendererService.test.ts** (19 -> 16, about -25 lines)
- Fold "uses mol.createRenderer(type), never asks cmdMgr for new_renderer" into "sets renderer name, applies default style, then runs molPostProc (in that order)": that test already asserts `mol.createRenderer(simple)` in the log; add `expect(getCmd).not.toHaveBeenCalled()` there (the regression tripwire must survive).
- Fold the three selection-gate tests ("selectionEnabled=false skips sel even when selection is non-default", "selectionEnabled=true with concrete selection assigns sel via makeSel", "selectionEnabled=true with selection=\"*\" still skips sel (full-molecule shorthand)") into one `it.each` of 3 rows (enabled flag / concrete / `*` shorthand are three distinct rules of one condition).
- Survive unchanged: returns-null + post-processing, map kind, centerView true / false, volume object regression, NON_MOL skip, all 5 preset tests (the preset branch has its own molPostProc / fit / failure code), all 3 disorder tests.

**rend/rendererStyleService.test.ts** (15 -> 11, about -50 lines)
- Fold "uses desc as label when present, falls back to name" into "filters type styles by case-insensitive <type_name>$ and includes edges": its fixture already has entries with and without `desc`; add one `label` assertion.
- Remove "edge style pattern leaves type styles intact and stacks the edge" (same-path-repeat: same strip + push with another regex; survivor "strips entries matching pattern and pushes the new style under \"Change style\" txn").
- Remove "handles empty rend.style without breaking" (cannot-fail: `''.split` is filtered to `[]` with or without the early return).
- Remove "empty list applies an empty style string (clears all)" (same-path-repeat of "filters whitespace / empty entries from the input list").
- Survive: blocklist and regex-escape tests, both guards of applyRendererStyle (empty name, invalid regex), EditInfo main / no-coloring / blocklist, both applyRendererStyleList tests (txn, recordOp).

**rend/getNewRendererOptionsService.test.ts** (14 -> 8, about -58 lines)
- Fold "hides legacy renderer types (gpu_mapmesh) from the type list": add `gpu_mapmesh` to the default `compatible` list of the fixture so "object source: returns target obj + empty group + filtered types" covers it. Do not just delete: `helpers/rendererFilter.test.ts` pins `isLegacyRendererType` only, not that `isSelectableRendererType` applies it.
- Fold "non-mol object (MolSurfObj) reports isMol=false" and "currentSel is empty for a non-mol object even if it exposes sel" into one test (same fixture, same `isMol` branch).
- Fold "hides presets when the flow targets a group (renderer row with group)" into "renderer source: resolves parent obj via getClientObj + inherits rend.group", and "hides presets when launched from a rendGroup row" into "rendGroup source: resolves parent obj + groupName from rend.name" (pass `styleEntries` and add `presetTypes` equals `[]`; both go through the single `groupName ? [] : ...`).
- Remove "reports empty presets when styleMgr is unavailable": covered-by `helpers/styleEntriesHelper.test.ts` "returns [] when getStyleNamesJSON throws" (same try/catch in `fetchStyleEntries`; this service adds nothing).
- Remove "getRendPresetTypes.service > returns presets for the given class name" (forwarding to `collectRendPresetTypes`; survivor "collects global then scene-local presets filtered to <objClass>-rendpreset").
- Survive: object source, renderer source, rendGroup source, non-mol (merged), currentSel, default-name skip, collects presets, "returns [] for an empty class name without touching the style manager".

**rend/createStyleFromRendererService.test.ts** (8 -> 6, about -18 lines)
- Fold "surfaces renderer name + type_name for the dialog header" (getter forwarding) into the first getCreateRendStyleInfo test as two assertions.
- Fold "trims whitespace from baseName before appending" into "appends type_name to baseName and calls StyleManager.createStyleFromObj" (pass `' My '`).
- Survive: filter + scene-local default, first-entry fallback, -1 when none, empty-name guard, exception -> ok:false.

**rend/createRendererGroupService.test.ts** (5 -> 4, about -11 lines)
- Fold "trims whitespace from a user-supplied name before checking uniqueness" into "accepts a user-supplied name and uses it verbatim" (pass `'  myGroup  '`).

**rend/getRendererChangeTypesService.test.ts** (4 -> 3, about -10 lines)
- Fold "hides legacy renderer types (gpu_mapmesh) from the conversion targets" into the first test (add `gpu_mapmesh` to its `compatList`). This filter is hand-written here, so the value must stay in a test.

**rend/getSiblingRendererNamesService.test.ts** (2 -> 1, about -10 lines)
- Remove "returns an empty list when no sibling type matches" (same-path-repeat; the first test already drops non-matching siblings).

**sceneTree/sceneTreeService.test.ts** (14 -> 7, about -90 lines). This file is the only test of `parseSceneTreeJSON` (there is no `shared/sceneTreeTypes.test.ts`), so the tolerant and TS-derived cases stay.
- Fold "returns null for malformed JSON" and "returns null for empty array" into one tolerant-parse test.
- Remove "parses a minimal scene with no objects", "parses scene with objects and flat renderers", "distinguishes rendGroup from renderer by childNodes presence": covered-by joins.itest "has a tree with the grouped renderers under their group" (real JSON: type, className, visible, rendGroup via childNodes, uiOrder).
- Keep "propagates effectiveVisible from invisible ancestor object" (computed in TS, not checked by the itest).
- Remove "getSceneTree > returns ok:false and tree:null when scene lookup fails" (covered-by sceneResolver).
- Remove "getSceneTree > returns parsed tree with a synthesized styleRoot when scene exists" (forwarding of parse result; title is stale, there is no styleRoot; covered-by joins.itest).
- Keep "getSceneTree > returns ok:false when JSON parse fails".
- Remove "setNodeUiCollapsed > rejects unsupported node types" (type-guaranteed: the test has to cast `'renderer' as unknown as 'rendGroup'`).
- Survive: 3 setNodeVisible tests, "writes ui_collapsed ... with NO undo txn".

**sceneTree/reorderSceneNodeService.test.ts** (13 -> 10, about -45 lines)
- Remove "moving onto own slot (ori=0, same uid) is a no-op": covered-by "drop INTO empty rendGroup (sourceId === targetId) updates group only, no slot swap" (same `sourceId === targetId` early return, which also asserts ui_order unchanged).
- Remove "moving out of a group clears rend.group (\"\")" (same-path-repeat of "moving into a group sets rend.group BEFORE the bubble-sort": one `destGroupName !== currentGroup` branch with another value).
- Remove "scene lookup failure > returns ok:false when scene cannot be resolved" (covered-by sceneResolver).
- Survive: down by one, up across two, middle-row regression, move_node, into group, drop into empty group, object down, source == target, missing source object (hand-written), recorded ops.

**sceneTree/bulkSceneNodeOpsService.test.ts** (8 -> 6, about -28 lines)
- Remove "hides multiple under \"Hide multiple\" txn" (other value of one label ternary); add `expect(f.startUndoTxn).toHaveBeenCalledWith('Hide multiple')` to "cascades rendGroup visibility to its member renderers within the single txn", which already runs with `visible: false`.
- Remove "returns ok:false when scene cannot be resolved" (covered-by sceneResolver).

**scene/createNewSceneAndViewService.test.ts** (8 -> 7, about -7 lines)
- Remove "resetInitialSceneProps > resets every property applyInitialSceneProps can write": it compares the calls with `INITIAL_SCENE_PROP_KEYS`, the same constant the function iterates (constant vs itself). Survivor "keeps going when one property cannot be reset" asserts `KEYS.length` calls.

**scene/sceneBgColorService.test.ts** (7 -> 6, about -9 lines)
- Remove "every entry returns ok:false (not-found) when the scene lookup fails" (all four entries call `getSceneOrNull`; covered-by sceneResolver).

**scene/saveSceneService.test.ts** (6 -> 3, about -27 lines)
- Remove "getSceneSaveInfo > returns the scene src/name/srctype when the scene resolves" (forwarding of three getters).
- Remove "getSceneSaveInfo > returns ok:false when the scene id is not registered" and "saveScene > returns ok:false when the scene id is not registered" (covered-by sceneResolver).
- Survive: writer call order + rename, option setters between setDefaultOpts and attach, saveViewToCam failure tolerated.

**scene/sceneExportCaps.test.ts** (6 -> 4, about -21 lines)
- Remove "omits umbreon on a build without HAVE_UMBREON" (cannot-fail: the input has no umbreon, the output has none).
- Remove "shows every export item when all exporters are available" (same-path-repeat: "hides export items whose exporter is not in the available set" already asserts the visible side for png / pov).
- Survive: category-2 filter, fails closed on bad JSON, hides missing exporter, fails open on empty set.

**scene/listSceneObjectsService.test.ts** (4 -> 2, about -15 lines)
- Remove "returns empty when the scene lookup misses" (covered-by sceneResolver).
- Remove "tolerates malformed JSON (returns empty list)": covered-by sceneTreeService.test.ts "returns null for malformed JSON" (`parseSceneTreeJSON` does the tolerating; the service only maps null to `[]`).
- Survive: "emits every top-level object node with className intact", "tolerates getSceneDataJSON throwing" (own try/catch).

**scene/getSceneCloseInfoService.test.ts** (2 -> 1, about -8 lines)
- Remove "reports the modified flag, view count, name and uid of the scene that owns the view" (forwarding of four getters into a typed result). Keep the guard test (hand-written `getView` / `getScene` checks).

**select/selectObjectMolService.test.ts** (11 -> 7, about -31 lines)
- Fold "unselect sends empty selStr" into the kinds `it.each` as a 7th row (`['unselect', '', 'Unselect molecule']`).
- Fold "sidechain toggle is a no-op when selection is empty" and the `it.each(['around5'], ['aroundByres5'])` "%s is a no-op when selection is empty" into one `it.each(['sidechain', 'around5'])` (two case branches; `aroundByres5` shares the around branch).
- Fold "auto-creates *selection renderer when missing" and "skips renderer creation when *selection already exists" into one test (both sides of one condition).
- Remove "returns ok:false when scene missing" (covered-by sceneResolver).
- Survive: kinds table, C++ edit kinds, recordOp, invert-from-empty, refused expression.

**select/getMolStructureService.test.ts** (10 -> 7, about -54 lines)
- Remove "parses a JSON array of chain-name strings (UXP shape)", "parses { name, single, sel, index } entries and preserves string index", "parses { name, id, elem } entries (UXP shape)": covered-by joins.itest "lists its chains, residues and atoms" (real JSON, same keys, string index, sel flag).
- Keep one tolerant test per reader: "also accepts { name } object entries for forward compat", "drops entries missing an index", "drops entries missing a numeric id". When implementing, add one well-formed entry next to the bad one in the latter two, so `npm test` (which does not run the itests) still passes through the happy path.
- Survive: the three guard tests, getMolStructInfo.

**select/selectionServices.test.ts** (9 -> 8, about -8 lines)
- Remove "getSelHitCount > returns count:null when the scene lookup misses" (covered-by sceneResolver). The empty-string and compile-failure guards are hand-written and stay.

**select/applyMolSelStringService.test.ts** (6 -> 5, about -7 lines)
- Remove "returns ok:false when the scene lookup misses" (covered-by sceneResolver).

**style/styleOpsService.test.ts** (11 -> 10, about -9 lines)
- Remove "destroyStyleSet > returns ok:false when scene lookup fails" (covered-by sceneResolver).
- Not a removal: "rolls back when createStyleSet returns a negative uid" asserts the opposite of its title (no rollback, ok:false). Rename it when the file is touched.

**style/styleSetEditService.test.ts** (7 -> 6, about -13 lines)
- Remove "getStyleSetContents > parses colors / selections / styles": covered-by joins.itest "lists the definitions of a style set, and offers them to a renderer" (colour hex, selection value, style name/type on the real engine). The "set is missing" test stays.

### Part D: services: navi, helpers, view, undo, app, actions, services/*.test.ts

**navi/naviToolServices.test.ts (18 -> 10, about -70 lines)**
Source: `navi/naviTool.ts`, `navi/naviCtxtMenu.ts`, `helpers/pickAt.ts`.
- `naviHitTest`: fold "returns { hit: false } when hitTest returns null" and "returns { hit: false } when hitTest returns empty string" into one test (same-path-repeat: both hit `if (!sres) return null` in `pickAt`). Keep "returns { hit: true, raw } when hitTest returns valid JSON". (3 -> 2)
- `naviClickAtom`:
  - Delete "calls MsgLog.writeln with the status message" (covered-by "handles LWObject (non-MolCoord) with statusMessage", which already asserts `writeln` with a stricter matcher; this one only asserts `expect.any(String)`).
  - Fold "calls withUndoTxn for atom label toggle" into "handles MolCoord with statusMessage including occ/bfac/pos" as one extra `expect(scene.startUndoTxn).toHaveBeenCalledWith('Add atom label')` (same call, same fixture).
  - Keep "returns { handled: false } when no hit", "handles LWObject ...", "handles MolCoord ...", "includes symop in statusMessage for symm renderer". (6 -> 4)
- `naviResidSel`:
  - Fold "returns { handled: false } when no hit" and "returns { handled: false } for non-MolCoord hit" into one (one line: `if (!raw || raw.objtype !== 'MolCoord')`).
  - Fold "calls withUndoTxn with correct label" into "returns { handled: true, objId, atomId, selStr } on toggle for MolCoord" (same call).
  - Delete "calls withUndoTxn even when already selected (toggle path)" (same-path-repeat: identical setup to the test above it; `rrs.contains` still returns false, so it is not the already-selected path its title claims).
  - Delete "skip extend when prevObjId does not match" (covered-by "records the label state a click leaves and the whole selection a residue click leaves", which makes the same call and asserts that nothing is recorded; add `handled: true` there if wanted). (6 -> 2)
- `naviCtxSelect`: fold "applies the residue expression and returns it as selStr" into "records set_mol_selection with the expression applied, and an empty one for unselect" by asserting the return value of the `naviCtxSelect` call that test already makes. (1 -> 0)
- Survive untouched: both action-log record tests.

**navi/measureService.test.ts (11 -> 9, about -15 lines)**
Source: `navi/measure.ts`, `helpers/atomintr.ts` (`appendMeasureLabel`).
- Fold "uses \"measure\" as the default name when target is empty" into "creates a named atomintr renderer and appends in undo txn after 2 picks": that test already picks with `target = ''` and asserts `setName('measure')`; add `expect(h.mol.getRendererByNameType).toHaveBeenCalledWith('measure', 'atomintr')`. The blank-name default is also held by helpers/atomintr.test.ts "appendMeasureLabel records measure_geometry with the atoms by name, and nothing when one cannot be named" (label `'measure'` for `'  '`).
- Fold "enables the draw object and appends a crosshair on each pick" into the same first test: it already asserts `dappend(10, 1)` after pick 1 and `enabled` last `false`; add `getDrawObj('DistPickDrawObj')` and `enabled(true)` after the first pick.
- Survive: reuse-existing, same-atom cancel, angle, torsion, non-hit, reset, both `measureListTargets` tests.

**navi/bondEditService.test.ts (11 -> 10, about -13 lines)**
- Delete "parses getNostdBondsJSON into atom pairs" (forwarding: `JSON.parse` + `Array.isArray`; the C++ JSON vs TS shape join is owned by integration/joins.itest.ts "lists its non-standard bonds: the disulfides of the file and one added").
- Keep "returns an empty list on malformed JSON" (tolerant read) and everything else. "rolls back and reports failure when makeBond throws" stays: the rollback itself is owned by withUndoTxn.test.ts, but the message translation (no C++ text leaking) and buffer reset are this service's.

**helpers/genericProps.test.ts (15 -> 12, about -35 lines)**
Source: `helpers/parseGenericProps.ts`, `props/read.ts`, `props/write.ts`, `props/target.ts`.
- Delete "parses the emitted default value into defaultValue" (covered-by "recurses into multi-level nesting, preserving enumdef on nested children" (`defaultValue: 0.35`) and "reports a top-level name / sel as having no default, whatever the dump says" (`defaultValue: 1` kept, `undefined` when no default)).
- Fold "getGenericProps dumps and parses the wrapper property list", "getGenericProps reports the scene props verbatim (Name stays readonly)" and "getGenericProps resolves a view and labels it View" into one test "labels each node kind" (renderer -> `type_name` + name, scene -> `Scene`, view -> `View`/`View`), keeping one `entries` key assertion. The `readonly` passthrough of the scene test is already pinned by "keeps each row typed ..." (`center` readonly true). The object -> class-name row is in props/genericPropsService.test.ts "an Object node answers for itself, and only when it is a molecule".
- Reduce "setGenericProp (set) writes via setProp inside an undo transaction" to its unique assertion (the result carries the re-dumped `entries`) and retitle accordingly; the `setProp` + one-txn assertions are owned by props/genericPropsService.test.ts "writes a scalar value as it is, once, in one \"Change property\" txn" and by integration/engine.itest.ts "a property write is one undo step, and undo restores it". The service test mocks `parseGenericProps`, so it cannot hold the `entries` assertion; that is why this one is reduced, not deleted. (count unchanged, about -5 lines)
- Survive: 4 `parseGenericProps` tests + the 2 non-resettable ones, `resolvePropTarget`, both `resetGenericProps` tests (the empty-list guard is a different line from the "nothing but name / sel" guard in the service test), "reports failure when the node cannot be resolved".

**helpers/pickReaderName.test.ts (13 -> 8, about -40 lines)**
- Fold "passes DEFAULT_SNIFF_CAP when maxSniffBytes is omitted", "maps 0 to DEFAULT_SNIFF_CAP instead of the C++ \"no ceiling\" mode", "forwards an explicit positive ceiling unchanged (content-first and ext-first)" and "DEFAULT_SNIFF_CAP is large enough for a marker several hundred KB in" into one test "always passes a finite ceiling" (rows: omitted, 0, 4096; plus the `>= 1 << 20` expect). One expression in the source.
- Delete "resolves a .cif.gz to the mmCIF reader" (same-path-repeat of "resolves a .pdb.gz to the PDB reader without sniffing").
- Delete "still resolves a plain .pdb" (covered-by "ext-first drops qdf* candidates: a lone non-qdf reader wins without sniff").
- Survive: the 4 qdf-exclusion tests, ".pdb.gz" (regression), "prefers the most specific extension when two readers overlap", "returns \"\" for an extension no reader claims".

**helpers/applyReaderOptions.test.ts (12 -> 7, about -40 lines)**
- Fold the two `mtzmap` tests into one (two fixtures: phase on / weight off, phase off / weight on).
- Fold "msms: sets vertex_file when present" + "msms: skips vertex_file when empty" into one.
- Fold "psf: wires the .coor via setSubPath(\"coord\", path)", "amberprm: wires coord via setSubPath(\"coord\", path)" and "amberprm: skips setSubPath when coord path empty (topology-only)" into one (identical code in both `case`s).
- Fold "unknown format: no-op" + "nickname / format.kind mismatch: no-op (safe)" into one.
- Survive: pdb, mmcif, ccp4map as they are.

**helpers/rendGroup.test.ts (9 -> 6, about -22 lines)**
- Delete "recognises a renderer group by its C++ type name" (covered-by "rejects nesting one group inside another" (true) and "rejects a name that matches a non-group renderer" (false)).
- Delete "rejects a group naming itself" (same-path-repeat: returns at `isRendGroup(target)` exactly like "rejects nesting ..."; it never reaches the `uid !== targetUid` filter).
- Delete "works with no snapshot at all" (`snapshotIds ?? []`; nice-to-have next to "unions live members with the caller snapshot and drops the group itself").

**helpers/selName.test.ts (7 -> 3, about -22 lines)**
- Fold "quotes a plain name", "quotes a name with a space (mmCIF auth_asym_id can have one)", "quotes an empty name" into one; keep "refuses a name containing a single quote".
- Fold the three `isValidUid` tests into one ("only a positive finite number is a uid: 0 is the C++ sentinel"); keep the regression comment.

**helpers/styleEntriesHelper.test.ts (6 -> 3, about -15 lines)**
- Fold "returns [] for null/empty JSON from the style manager", "returns [] on malformed JSON", "returns [] when the parsed payload is not an array", "returns [] when getStyleNamesJSON throws" into one tolerant-read test.
- Survive: "parses a JSON array of style entries, preserving fields", "keeps only the last entry of a style redefined by a newer style set".

**view/viewXformService.test.ts (9 -> 8, about -14 lines)**
- Delete "reads zoom/slab/distance and center components" (forwarding/getter; the `centerX/Y/Z` flattening is asserted again by "pans with the drag variant unless dragging is false, returns the resulting center and records pan_view").

**view/viewInputParamsService.test.ts (7 -> 5, about -12 lines)**
- Fold "sets vic.hitprec live AND persists UserViewConf.hitprec" into "sets vic.tbrad live AND persists UserViewConf.tbrad; leaves hitprec untouched" (same `valid()` + two-step write; keep both style keys asserted).
- Delete `setViewInputParams` "returns ok:false when ViewInputConfig is unavailable" (same-path-repeat of the `getVic` null guard already asserted in "flips ViewInputConfig.gpu_pick without touching the style set" and in the `getViewInputParams` test of the same title, which should stay because that failure also carries the fallback `params`).

**undo/undoRedoServices.test.ts (3 -> 2, about -17 lines)**
- Delete "collects descriptions in index order (0 = most recent)" (covered-by renderer/worker/server/actions/actionLog.test.ts "words each undo step from its ops, and falls back to the undo description", which asserts `undoDescs`, `undoTexts`, `redoTexts` through `getUndoState`, and integration/joins.itest.ts "names its undo and redo steps, the next one first" for `canUndo`/`canRedo` and the order on the real engine).
- Survive: "returns the empty state for an empty stack and for a missing scene", the `clearUndoData` test (hand-written guard, one test).

**app/shutdown.test.ts (3 -> 1, about -14 lines)**
- Keep "cancels both job kinds and reports the counts" (the regression: nothing cancelled them on quit).
- Delete "is a no-op when nothing is running" and "cancels APBS even when there is no render job, and vice versa" (same-path-repeat: `cancelAllJobs` has no branch).

**withUndoTxn.test.ts (6 -> 5, about -6 lines)**
- Delete "never commits an empty transaction (which would clear the redo stack)" (covered-by "rolls back on a fail result and passes it through": `calls` equals `['start:Edit', 'rollback']`, so no commit). Move its comment onto the surviving test.

### Part E: outside services: server/*.test.ts, server/actions, server/catalog, server/gfx, client, shared, testing

**renderer/worker/server/workerServiceDispatch.test.ts** (18 -> 11, about -60 lines)
- Remove `_methods scalar return posts [method, seqno, true, result]`: same-path-repeat, covered-by same file `"_methods receives the full args array as positional params"` (it asserts `[['testArgs', 1, true, 30]]`, a scalar reply).
- Remove `_methods throw posts [method, seqno, false, String(error)]`: same-path-repeat of `"_methods throw of a non-cloneable value still posts a plain string"` (same `catch` -> `reply([.., false, String(e)])` line; the `Error: ...` formatting of `String(e)` stays pinned by `"rejected service posts [method, seqno, false, String(error)]"`). Move the long comment about DataCloneError onto the surviving test.
- Fold the 5 tests of `describe('WorkerService.invoke no-reply contract')` into one `it.each` "says nothing back with NO_REPLY_SEQ" with 4 rows: method returns / method throws / unknown method / registered service (await `flush()` in every row). In `invoke` the silence is one `reply` closure chosen once at the top; the rows only guard against a branch calling `_postMessage` directly. Drop `still replies to the same method when given a real sequence number`: covered-by every test of the first describe (all post with a real seqno).
- Remove `exposes the full built-in _methods dispatch table`: type-guaranteed. The field is declared `private _methods: { [K in MethodKey | RpcKey]: AnyMethodFn }` and filled by one object literal, so a missing key and an extra key are both compile errors; the test's `expected` array is a hand copy of the map.
- Survive unchanged: `_methods array return spreads...`, `_methods receives the full args...`, `_methods throw of a non-cloneable value...`, `registered service runs async as fn(ctx, args[0])...`, `rejected service posts...`, `unknown method posts [method, seqno, false]...`, `_methods takes precedence...`, both `bindCanvas sizing` tests, `holds the calls for the canvas and runs them in order...`.

**renderer/worker/server/inputEvents.test.ts** (9 -> 6, about -14 lines)
- Fold `handleMouseDown drives onMouseDown with coords + modifier` and `handleMouseMove drives onMouseMove with the modifier` into one test (both are `makeModif(event)` + five positional args; keep both calls in one `it`, they pin the two entry-point names and the arg order).
- Fold `pinch (axisID 6) scales delta by 3.2`, `rotate (axisID 7) scales delta by -16`, `other axes pass delta through unscaled` into one `it.each` (3 rows, each a distinct constant).
- Survive: both `makeModif` tests, `handleMouseUp uses event.button (not buttons)...`, `handleWheel` (alt bit).

**renderer/worker/server/saveUserStyleService.test.ts** (8 -> 6, about -11 lines)
- Remove `propagates the saveStyleSetToFile result`: forwarding (returns what the fake returned).
- Remove `returns false when StyleManager is unavailable`: second hand-written guard of the same function, "nice to have"; the kept guard is `does not write and returns false when no "user" set exists (uid < 0)`. `makeCm`'s `noStyleMgr` / `saveResult` options go with them.
- Survive: `resolves the user set uid and writes it to the given path`, the uid < 0 guard, both `loadDotStyles / loadUserStyle` tests, `markBundledStylesReadOnly`, `loadDotToppar`.

**renderer/worker/server/workerLauncherCrash.test.ts** (3 -> 2, about -7 lines)
- Remove `registers error and unhandledrejection listeners on self`: covered-by `"posts a __worker_crash__ message when an error event fires"` and `"...when an unhandledrejection fires"` (neither can pass without the listener). `addEventListenerSpy` goes too.

**renderer/worker/server/catalog/argValues.test.ts** (MERGE, file -1, about -12 lines of header/imports)
- Move its single test `refuses what the console refuses, and reads a number or a switch sent as text` (with its `set_count` op fixture and the header comment about the past bug) into `catalog/toolSchema.test.ts` as a second `it` under `describe('readToolArgs')`.

**renderer/worker/server/gfx/bufferUpload.test.ts** (12 -> 10, about -10 lines)
- Fold `uploads when the data changed`, `does NOT upload when the data is unchanged`, `still draws the buffer it did not re-upload` into one test "uploads only when the data changed, and draws either way".
- Everything else survives (indexed buffer, ring, partial updates, usage hint: each a distinct rule).

**renderer/worker/server/gfx/fboStore.test.ts** (7 -> 6, about -6 lines)
- Fold `attaches the depth texture at DEPTH_STENCIL_ATTACHMENT` into `allocates the depth texture as packed DEPTH24_STENCIL8` (same call, the format and the attachment point are one rule: packed depth-stencil).

**renderer/worker/client/AsyncCueMolBusy.test.ts** (10 -> 5, about -45 lines)
- Remove `isBusy() returns false initially`: getter of an initial value; also the first assertion state of the quiet test.
- Remove `isBusy() returns true while invokeWorker is pending` and `isBusy() returns false after worker responds with success`: covered-by same file `"stays busy until the last of multiple concurrent requests completes"` (asserts true while pending, false after the last success).
- Fold `subscribeBusy callback is called with true when first request starts`, `...called with false when last pending request completes`, `subscribeBusy fires true only once for multiple concurrent requests` into one test "subscribeBusy fires true on the rising edge only and false when the last call ends" (two concurrent calls, `listener.mock.calls` equals `[[true], [false]]`).
- Survive: `invokeService with { quiet: true } is not counted as busy and still resolves`, `isBusy() returns false after worker responds with failure` (the reject branch of the `finally`), the concurrent test, the folded subscribe test, `unsubscribe stops the callback from being called`.

**renderer/worker/client/transportPending.test.ts** (7 -> 3, about -30 lines)
- Fold `routes a reply to the call that is waiting for it`, `delivers a reply once, then treats a repeat as an orphan`, `counts a reply nobody asked for rather than throwing on it` into one test "delivers a reply once; a repeat or an unknown reply is counted as an orphan" (handler called once with `(true, 'v')`, `replies` 1, `orphanReplies` 2 after a repeat and a ghost). All three are the single `_pending.get` if/else in `onmessage`.
- Fold `does not settle the same call twice after a terminate` into `settles every in-flight call when the worker is terminated` (append the late reply and the `orphanReplies` assertion).
- Fold `leaves the sequence counter alone, so real calls keep counting from 1` into `post with NO_REPLY_SEQ, so the worker never answers them` (one extra `expect(tr.getSeqNo()).toBe(1)`).

**renderer/worker/client/workerTransportStreamProgress.test.ts** (4 -> 1, about -50 lines)
- Fold `forwards (reqId, bytes) to subscribed listeners`, `unsubscribed listener stops receiving events`, `multiple listeners all receive events` into one test: two listeners subscribed, one message reaches both with `('req-A', 1024)`, one unsubscribes, the next message reaches only the other.
- Remove `does not interfere with regular RPC replies`: the reply half is covered-by `client/asyncCueMolInvoke.test.ts: "successful response resolves with the full result tail array"`; "the listener is not called for another method name" is the `if (method === 'stream-progress')` test read backwards (nice-to-have).

**renderer/worker/shared/result.test.ts** (11 -> 4, about -25 lines)
- `ok`: fold `is a bare success with no data` + `spreads data beside the flag` into one; keep `does not let data override the flag` (the spread order is the rule).
- `fail`: fold `always carries a reason`, `carries a code when given one`, `omits the code key entirely when not given` into one (keep the `'code' in fail('x')` assertion: `toEqual` does not see an undefined key).
- `failFrom`: fold `uses the Error message...`, `stringifies a non-Error throw`, `takes an explicit code` into one.
- Remove `isOk > narrows the union`: type-guaranteed / cannot-fail (`Math.random() < 2`).
- Remove `isOk > is structurally cloneable (crosses postMessage)`: cannot-fail (an object literal of primitives always clones).
- Not pinned today and worth one extra assertion in the folded `failFrom` test: an empty message becomes `'the operation failed'`.

**renderer/worker/shared/calls/index.test.ts** (3 -> 2, about -10 lines; -30 if the slice imports go)
- Remove `cover ALL_SERVICE_KEYS exactly`: test-constant-vs-constant. `ALL_SERVICE_KEYS` is the spread of the same 22 `*_KEYS` arrays the test lists again in `SLICES`; it can only fail when the test's own list is stale. Key coverage against `ServiceMap` is the compile-time `KeysAreCovered` check in `calls/index.ts`.
- `assign every key to exactly one slice` survives. It can be reduced to a duplicate check over `ALL_SERVICE_KEYS` alone (drops the 22 imports and `SLICES`; the failure message then names the key but not the two slices).
- `match the services the worker registers, one for one` survives (the real contract of the file).

**renderer/worker/testing/fakes.test.ts** (11 -> 10, about -5 lines)
- Fold `is accepted by the production parser` into `produce the documented C++ shapes, groups via childNodes` (run `parseSceneTreeJSON` on the same scene and assert the grouped renderer).
- Judgement of the rest: `record the assignment, store the value and log it in order`, `tracks started / committed / rolled-back labels` and `resolves scenes, views, objects and renderers from the fakes` protect many undo / order assertions from a fake that answers wrongly without failing (keep). `createView ... clearAllData spares it` mirrors a C++ rule (keep). `setProp / resetProp drive the generic-prop store`, `rendererDefaults shape the renderers an object creates`, `a mol-like class gets fitView, a map does not`, `serves readers, reader info, commands, styles and services from the tables` are fixture options whose breakage would most likely fail their consumers loudly; kept because that could not be shown per consumer (see Unsure).

## 3. Cross-file duplicates

### Part M: coloring/ + anim/animDetailService, anim/animationService

- "start <= end swapped, whole ms, one txn, no explicit resolveRelTime" is pinned for the strip (`animationService.test.ts: animSetElementTime sets relative start<=end by uid ...`) and for the inspector (`animDetailService.test.ts: timing writes relative start/end (min<=max) in an undo txn; C++ update() resolves`). Both entry points call one writer (`applyTiming` in `anim/elementWrites.ts`), so the min/max swap is pinned twice; each case is also the only owner of its own txn label (`Move animation element` / `Change animation: timing`) and of "no explicit resolveRelTime" on its route. Both kept; the inspector case could drop its swap assertions (no count change).
- The recorded `set_anim_time { element, startMs: 500, endMs: 2000 }` appears in both anim files' recorded-ops cases (one per entry point): keep.
- `makeObj` / `makeCtx` of the two anim test files are near copies (see Shared boilerplate).

### Part A: services: clipboard, props, renderjob, renderSettings, camera, apbs, anim (rest)

- None that needs a change of owner. Notes:
  - `copy{i}_<orig>` camera naming is pinned in `clipboard/sceneClipboardService.test.ts` ("camera paste uniquifies...") and `camera/cameraFileService.test.ts` ("uniquifies the name via copy{i}_<orig> on collision"). The source has two separate implementations (`clipboard/names.ts` `uniqueCameraNameViaScene`, `camera/cameraFile.ts` `uniqueCameraName`), so both tests are needed until the source is unified.
  - Group-visibility cascade: behaviour in `props/groupVisibility.test.ts`, recorded op in `props/genericPropsService.test.ts` ("records a cascaded group visibility as set_visible..."). Different contracts, no overlap.
  - `anim/timeRefGraph.test.ts` vs `integration/joins.itest.ts` "animation times": intended mirror, see Details.

### Part B: services: file, map, molops, morph

1. Undo wrapping of loadObject / loadScene: `file/editServiceTxnWrap.test.ts` vs `file/loadObjectService.test.ts` + `file/loadSceneService.test.ts`. Owners: the two per-service files. (Deletion proposed above.)
2. Explicit-readerName / ext-first sniff / content-first reader choice: `file/getCompatibleRendererNamesService.test.ts` vs `S/helpers/pickReaderName.test.ts`. Owner of the choice rules: pickReaderName.test. The service file keeps one ext lookup, the category row, the sniff-empty fallback and the named `.cif` regression.
3. Chunk feed + cumulative `stream-progress` + "waitLoadAsync on every exit" + cancel + HTTP error: `file/streamLoadFromUrlService.test.ts` vs `map/streamLoadDensityMapService.test.ts` ("cancel: drains IOThread, ...", "HTTP error: drains IOThread, ..."; about 90 lines in the map file). The shared part lives in `S/helpers/streamFetchToReader.ts`, which has no test of its own. UNSURE, kept: each service hand-writes its own `catch -> failFrom(e,'io')` and `if (canceled) return fail(..., 'canceled')`, and the `'canceled'` code is what keeps the renderer silent, so the map service's two tests have no other owner today. A clean reduction needs a move, not a delete: give `streamFetchToReader` its own test (feed, progress, drain on success / cancel / HTTP error), then shrink both services to one "canceled -> code 'canceled', nothing added" and one "HTTP error -> io Fail" case with a mocked helper. Net about -120 lines across the two files, test count unchanged.
4. `.gz -> reader.compress = 'gzip'`: `file/loadObjectService.test.ts` ".gz path", `morph/morphMolService.test.ts` "sets gzip compression for a .pdb.gz path", `file/streamLoadFromUrlService.test.ts` (inside the fetch_entry test). Three separate hand-written lines in three services, so each test is the only owner of its line. No action.
5. "false from MolAnlManager -> Fail + rollback": changeResidueIndex "fails and rolls back without committing when the underlying call returns false", deleteMolAtoms "fails and rolls back without committing when deleteAtoms returns false", mergeMol "rolls back the whole txn when deleteAtoms fails during a move", createSymmMol "rolls back and reports the error when copyAtoms fails". The rollback half is withUndoTxn.test's; the `false -> fail/throw` conversion is one line per service. Kept; they could each drop the `rollbackUndoTxn` assertions and assert only `res.ok === false` + no commit, but that saves a line each.

### Part C: services: rend, sceneTree, scene, select, style

- `*selection` renderer auto-create is pinned three times: selectObjectMolService.test.ts (2 tests), applyMolSelStringService.test.ts "auto-creates the *selection renderer when missing", rectSelectService.test.ts "auto-creates the *selection renderer only when missing". The source has three hand-written copies (`autoCreateSelRend` in selectObjectMol.ts, `assignMolSel` in applyMolSelString.ts, `applySelectionHits`), so one test per copy is right; only the pair inside selectObjectMol folds. If the source is ever unified, rectSelect should own it.
- ICC profile seeding when proofing is switched on: createNewSceneAndViewService.test.ts ("seeds an ICC profile when proofing is enabled with none set", "leaves a configured ICC profile alone") and sceneBgColorService.test.ts ("turn-on: sets use_colproof=true and assigns default ICC profile when empty", "turn-on: preserves a previously configured ICC profile"). Two code sites (`applyInitialSceneProps`, `toggleSceneColorProofing`) sharing only the constant; keep both pairs.
- Legacy renderer type `gpu_mapmesh`: `helpers/rendererFilter.test.ts` (the set), getNewRendererOptionsService.test.ts and getRendererChangeTypesService.test.ts (each a dedicated test). Helper test owns the set; the two services keep the value as one more entry in their main filter test (folds above).
- Malformed scene JSON: sceneTreeService.test.ts (parser), listSceneObjectsService.test.ts (consumer). Parser test owns it.
- `sceneExportCaps.test.ts` holds three tests of `@shared/menuStateApply` (`applyMenuStateTo` exportCaps gate), outside the worker. No other test covers that gate; the two survivors would sit better in the `shared/` test of menuStateApply (whoever audits `shared/` should not count them as missing).

### Part D: services: navi, helpers, view, undo, app, actions, services/*.test.ts

- One-txn scalar write: helpers/genericProps.test.ts "setGenericProp (set) writes via setProp inside an undo transaction" vs props/genericPropsService.test.ts "writes a scalar value as it is, once, in one \"Change property\" txn" (and engine.itest "a property write is one undo step, and undo restores it"). Owner: props/genericPropsService.test.ts. The helpers test keeps only "result carries the re-dumped entries".
- Undo description list: undo/undoRedoServices.test.ts "collects descriptions in index order (0 = most recent)" vs actions/actionLog.test.ts "words each undo step from its ops, and falls back to the undo description" vs joins.itest "names its undo and redo steps, the next one first". Owner: actionLog.test.ts (TS wording) + joins.itest (engine order).
- Default measure label name: navi/measureService.test.ts "uses \"measure\" as the default name when target is empty" vs helpers/atomintr.test.ts "appendMeasureLabel records measure_geometry ..." (blank target -> `label: 'measure'`). Owner: atomintr.test.ts (the helper owns the default).
- Non-standard bond list shape: navi/bondEditService.test.ts "parses getNostdBondsJSON into atom pairs" vs joins.itest "lists its non-standard bonds: the disulfides of the file and one added". Owner: joins.itest.
- Not a duplicate, checked: helpers/mapRendererStyles.test.ts "syncMapRendererStyles re-applies only the renderers carrying a mode style" (which renderers) vs props/genericPropsService.test.ts "re-derives the map renderers' mode style in the same txn as a map_type write" (txn placement). Also helpers/pickReaderName.test.ts "prefers the most specific extension when two readers overlap" vs shared/fileExt.test.ts "reports the longest matching extension so the most specific wins" (the candidate filter by best score lives in pickReaderName).

### Part E: outside services: server/*.test.ts, server/actions, server/catalog, server/gfx, client, shared, testing

- Reply routing: `client/transportPending.test.ts: "routes a reply to the call that is waiting for it"`, `client/workerTransportStreamProgress.test.ts: "does not interfere with regular RPC replies"` and `client/asyncCueMolInvoke.test.ts: "successful response resolves with the full result tail array"`. Owner: asyncCueMolInvoke (wire shape); transportPending keeps only the orphan / once bookkeeping.
- Busy counter after a reply: `client/AsyncCueMolBusy.test.ts` single-call cases vs its own concurrent test (in-file, handled above).
- `readToolArgs` value rules live in two one-test files, `catalog/toolSchema.test.ts` and `catalog/argValues.test.ts` (merge, above).
- recordOp name/args of four services are pinned twice: in `server/actions/actionLog.test.ts` (`"records the Interaction analysis dialog..."`, `"records the Edit Style dialog as the whole style list its op takes"`, `"records a paint edit on an object..."`, `"records a drag in the scene tree..."`) and in the service tests the first pass added (`services/molops/analyzeInteractionsService.test.ts: "records analyze_interactions with the second object and selection only when they are used"`, `services/rend/rendererStyleService.test.ts: "filters whitespace / empty entries from the input list"`, `services/coloring/paintClipboardService.test.ts: "records a cut as remove_paint per row..."`, `services/sceneTree/reorderSceneNodeService.test.ts` move_node rows). Owner of the args: the service tests. See Unsure for what the actionLog copies still add.
- Not duplicates (two halves of one wire, keep both): `server/workerLauncherCrash.test.ts` (worker posts `__worker_crash__`) vs `client/workerTransportOnerror.test.ts` (transport consumes it); `server/workerServiceDispatch.test.ts` no-reply vs `client/transportPending.test.ts` forwarders posting `NO_REPLY_SEQ`; `server/inputEvents.test.ts` (input bits 1/2/4/32/64/128) vs `shared/inDevModif.test.ts` (output bits of the C++ header).

## 4. Gaps

### Part M: coloring/ + anim/animDetailService, anim/animationService

- `pastePaintEntries` pastes N rows in ONE undo txn (`Paste paint entry`): no case asserts `startUndoTxn` there, although the file header names single-undo as the contract for cut. Add the assertion to `inserts before the selected row, keeping clipboard order`.
- `updatePaintEntry` / `movePaintEntry` undo labels and single-txn are not asserted (move = remove + insert in one txn is the granularity that matters). Covered by the folded CRUD case proposed above.

### Part A: services: clipboard, props, renderjob, renderSettings, camera, apbs, anim (rest)

1. `clipboard/copy.ts` `copyNodes`: de-duplication by uid when a group and one of its own members are both selected. The source comment names the past bug (member serialized twice, paste made two copies); no test pins it.
2. `camera/cameraFile.ts` `saveCameraToFile` for `__current`: refresh from the view, write the file, open no transaction, record no op, fail without `viewId`. No test reaches this branch (the reserved-name test in `cameraOpsService.test.ts` covers only the refusing services).
3. `apbs/grid.ts` `computeGrid`: `mol.sel` is put back after the selection-sized bounding box is read (source comment names the past bug: the user's selection stayed replaced, outside undo), and the grid arithmetic (`32 * ceil(fine / spacing / 32) + 1`) that goes into `apbs.in`. Neither is asserted anywhere.
4. `renderjob`: the still external-process path has no test: `renderStart` queueing render tasks, `pollJob` moving render -> finalize (blend) -> complete, and `PovrayBackend.buildTasks` (the command lines). Only the animation and in-process branches are tested.

### Part B: services: file, map, molops, morph

1. `superposeMol` statistics (`readStats` in `S/molops/superposeMol.ts`): parses `MolAnlManager.getLastSuperposeJSON()` and returns `stats` only when `rmsd` and `nalgn` are numbers. No Vitest case (the fake manager has no `getLastSuperposeJSON`, so every test takes the catch branch) and no join in `joins.itest.ts`. A renamed key in C++ would silently drop the RMSD line from the dialog. Wants one mock test (valid JSON -> stats, malformed -> no `stats` key) and one itest join.
2. `getSpaceGroupNames` (`S/molops/symmetryPanelOps.ts`): tolerant parse of `SymmOpManager.getSgNamesJSON` (non-array -> empty, non-numeric id skipped, cname coerced). No worker-side test (only `dialogs/symmetryChangeDialog.test.tsx` names it, through a mock) and no itest join.
3. `setMapRendererProp` action log (`S/map/props.ts`): `recordPropWrite(ctx, scene.uid, {nodeType:'renderer', nodeId, propName, op:'set', value})` is mocked in `densityMapPanelOpsService.test.ts` but never asserted, and the rule "preview / abort record nothing, a commit records once" is unpinned. The brief treats recordOp name/args as contracts; this is the one mutating service in the part without it.
4. `getReaderDefaultOptions` ccp4map row: source reads `subsample` (6 props) but the test's bag and expectation list 5; `toEqual` ignores the resulting `undefined`, so dropping or renaming `subsample` in `PROPS_BY_NICKNAME` is not detected. Fixed for free by the it.each fold if it asserts exact keys.

(Smaller, not counted: `recordFetch`'s `fetch_url` branch in `streamLoadFromUrl.ts` and `recordFetchMap`'s `fetch_map` branch in `streamLoad.ts` have no recorded-args test; `fetch_pdb`, `fetch_entry`, `fetch_emdb`, `fetch_map_url` do.)

### Part C: services: rend, sceneTree, scene, select, style

1. `rend/getNewRendererOptions.ts` `collectRendPresetTypes`: `sceneId > 0` guard so the global scope is not fetched twice (the comment describes the visible bug: every preset row duplicated in the file-open dialog). No test calls it with `sceneId: 0`.
2. `sceneTree/reorderSceneNode.ts`: refusing to move a renderer group into another group (`destGroupName` non-empty and `isRendGroup(src)` -> `unsupported`). No test; breaking it creates nested groups the tree cannot show.
3. `scene/saveScene.ts`: `if (!writer.compat) writer.compat = '3.0'` and `options.compat` (the compatibility version written into every saved .qsc) are not pinned; neither is `detach()` in `finally` when `write()` throws. The existing order test passes with the default removed.
4. `sceneTree/sceneOps.ts` `deleteNode` and `sceneTree/bulkSceneNodeOps.ts` `bulkDeleteNode`: `recordDeleteNode` is mocked in both test files but never asserted (kind, id, and one record per group rather than per child). engine.itest covers the export of `renameNode`, not of a delete.

### Part D: services: navi, helpers, view, undo, app, actions, services/*.test.ts

1. `naviResidSel` (navi/naviTool.ts): only the toggle-add path is tested. Not pinned: the extend path that builds the range `'<chain>'.<prev>:<cur>.*`, its bail-outs (previous atom on another chain, `prevAtomId` missing), and the toggle-off path (`rrs.contains` -> `remove`). The one test whose title claims "already selected" does not set `contains` to true. This is TS-owned selection logic behind shift/double click.
2. `naviCtxtMenu.ts` `buildSelStr` and `naviCtxAddSelect`: only `mode: 'residue'` is exercised. The `atom` (`aid N`), `chain` (`c;'A'`) and `mol` (`*`) strings and the `(prev) or (new)` merge through `simplifySel` have no test; a wrong string silently selects the wrong atoms and is what gets written to the action log.
3. `pickReaderName` ext-first fallback `hit || candidates[0]`: when several readers claim the extension and the content sniff answers `''`, the first candidate is used. No test (the existing disambiguation test always has the sniff answer). Tolerant fallback that decides which reader opens `.cif`.
4. `setViewInputParams` `viewAnimMsec`: accepted for `>= 0` (0 = no animation, unlike the `> 0` rule of the other two), written to `vic.view_anim_msec` and persisted as `UserViewConf.view_anim_msec`; `getViewInputParams` returns it and returns `FALLBACK` params with a failure. None of this is asserted (the read test passes only because `toEqual` ignores the `undefined` field).

### Part E: outside services: server/*.test.ts, server/actions, server/catalog, server/gfx, client, shared, testing

1. `WorkerTransport._handleWorkerCrash` rejects every in-flight call (`_settleAllPending(new Error('Worker crashed: ...'))`), and the handler's `finally` brings the busy counter back to false. Only the `terminate()` path is tested (`transportPending`); `workerTransportOnerror` tests calls made after the crash, never one pending at the crash. A regression leaves awaited calls hanging and the busy indicator stuck.
2. `WorkerService.invoke` with a method that returns a Promise (`bindCanvas`): the reply is posted on settle as `[method, seqno, true, r]` (not spread) and a rejection as `[.., false, String(e)]`. The bindCanvas tests call `svc.bindCanvas` directly, so this branch of the dispatcher is unpinned.
3. `EventSlots._parsePayload` tolerant read: a payload that is not JSON gives the observer `{}` instead of throwing (the comment says a throw would drop the notify). Only the empty-string case is tested.
4. Client side of `event-notify`: the transport hands `event.data.slice(1)` to `onEventNotify`, and `AsyncCueMol` feeds it to `EventSlots.notify(slot, method, srcCat, evtType, srcUID, payload)`. No client test sends an `['event-notify', ...]` message through the transport; the worker side shape is only pinned truncated in `engineWithoutHost.test.ts` (`['event-notify', 1, 'log', 2]`).

## 5. Shared boilerplate

### Part M: coloring/ + anim/animDetailService, anim/animationService

- `anim/animDetailService.test.ts` and `anim/animationService.test.ts` each define `tv`, `ObjSpec`, `makeObj`, `makeCtx` (about 80 + 130 lines) that differ only in optional fields; one `anim/animTestKit.ts` (or a `fakeAnimMgr` in `worker/testing/fakes.ts`) would remove about 90 lines. Only two files, so optional.
- The four coloring test files hand-roll five scene/renderer fixtures (about 450 lines in total: `makeFixture`, `makeRichFixture`, `makeElepotFixture`, `makeUndoScene`+`makeMultiGradRend`, clipboard `makeFixture`) with their own `startUndoTxn`/`commitUndoTxn` spies instead of `fakeScene` (`scene.undo.committed`) and `makeWorkerCtx`. Porting is a rewrite of 100+ cases for maybe 250 lines; not worth doing for size alone.

### Part A: services: clipboard, props, renderjob, renderSettings, camera, apbs, anim (rest)

- `camera/cameraOpsService.test.ts`, `camera/cameraFileService.test.ts`, `camera/cameraOrderService.test.ts` and the `buildCameraCtx` in `clipboard/sceneClipboardService.test.ts` each hand-roll a scene with `startUndoTxn` / `commitUndoTxn` / `rollbackUndoTxn`, `hasCamera`, `getCameraRef`, `setCamera`, `destroyCamera`, `saveViewToCam`. `fakeScene({ cameras: [fakeCamera(...)] })` + `makeWorkerCtx` in `renderer/worker/testing` already provide these, with `scene.undo.committed` for the labels. About 170 fixture lines across the four; the fakes would need `loadCamera` / `saveCameraTo` / `getCameraInfoJSON` ordering checked first. Worth doing only when these files are next touched (the project rule), not as part of the reduction.
- `renderJobAnimation.test.ts` and `renderJobInProcess.test.ts` repeat the `setInterval` capture and the in-process handle factory (the latter three times inside `renderJobInProcess.test.ts`). Only 2 files, so below the threshold; a local helper inside `renderJobInProcess.test.ts` would save about 30 lines.

### Part B: services: file, map, molops, morph

- Hand-rolled `makeUndoScene(uid)` (startUndoTxn / commitUndoTxn / rollbackUndoTxn / getObject as `vi.fn`) plus a `makeCtx({scene, sceneId, molAnlMgr})` building `sceMgr.getScene` / `svc.getService` by hand, repeated almost verbatim in 7 files: `molops/changeChainNameService.test.ts`, `molops/changeResidueIndexService.test.ts`, `molops/deleteMolAtomsService.test.ts`, `molops/mergeMolService.test.ts`, `molops/reassignProt2ndryService.test.ts`, `molops/symmetryPanelOpsService.test.ts`, `map/densityMapPanelOpsService.test.ts`; and as local variants in 6 more: `molops/makeMolSurfService.test.ts`, `molops/regenMolSurfService.test.ts`, `molops/cutSurfByPlaneService.test.ts`, `molops/analyzeInteractionsService.test.ts`, `molops/createSymmMolService.test.ts`, `morph/morphMolService.test.ts`. About 20-35 lines per file. Replace with `fakeScene` / `fakeObject` / `makeWorkerCtx({ scenes, getService })` from `renderer/worker/testing` and assert `scene.undo.committed` instead of `startUndoTxn` spies (as `molops/clipRendererByPlaneService.test.ts` and `map/setupEmMapRenderer.test.ts` already do). Estimated -250 to -300 lines over the 13 files, no test-count change.
- `fetchYieldingChunks` and the "one chunk then hang until abort" fetch stub are duplicated between `file/streamLoadFromUrlService.test.ts` and `map/streamLoadDensityMapService.test.ts` (about 45 lines each). Only 2 files; it disappears with the move described in Cross-file duplicates item 3.

### Part C: services: rend, sceneTree, scene, select, style

Most files here hand-roll `startUndoTxn / commitUndoTxn / rollbackUndoTxn` spies plus a `{ sceMgr: { getScene } }` ctx (about 20 of the 40; e.g. rendererStyleService, setRendererSelectionService, changeRendererTypeService, createRendererGroupService, generateRendererSurfObjService, sceneOpsService, sceneTreeService, reorderSceneNodeService, bulkSceneNodeOpsService, selectObjectMolService, applyMolSelStringService, styleOpsService, styleFileService). `fakeScene` / `fakeObject` / `fakeRenderer` / `makeWorkerCtx` from `renderer/worker/testing` (`scene.undo.committed`, `sets.<prop>`) replace them; only setupRendererService, createNewSceneAndViewService, sceneLook and focusMolSelection use the harness today. Rough saving 15-25 lines per file (about 300-400 lines), but it is a rewrite of fixtures, not a deletion; the project rule is to migrate when a file is next touched, so do it only for the files this plan already edits.

### Part D: services: navi, helpers, view, undo, app, actions, services/*.test.ts

- navi/measureService.test.ts, navi/bondEditService.test.ts and navi/naviToolServices.test.ts each hand-roll the same pick harness (view with `hitTestRequest`/`hitTestResult` queue, `getDrawObj` with an `enabled` setter spy, scene with undo spies, `svc.readbacksSettled`, MsgLog), about 60-70 lines each, plus an identical `makeHit`. navi/naviHoverService.test.ts already does this with `fakeView({ extra })` / `fakeScene` / `makeWorkerCtx` (`scene.undo.started`, `scene.undo.rolledBack`). Moving the three to the `renderer/worker/testing` fakes, with one small `fakePickView(hits)` helper added there, would remove roughly 120-150 lines. Not counted in the totals below.

### Part E: outside services: server/*.test.ts, server/actions, server/catalog, server/gfx, client, shared, testing

- `MockWorker` / `FakeWorker` (class with `onmessage`, `postMessage = vi.fn()`, `terminate`, captured instance) plus the two `vi.mock('@cuemol/core/src/wrappers/wrapper-loader')` / `BaseWrapper` lines and the `vi.stubGlobal('Worker', ...)` before/after pair are hand-rolled in 6 files: `client/AsyncCueMolBusy.test.ts`, `client/asyncCueMolInvoke.test.ts`, `client/transportPending.test.ts`, `client/workerTransportStreamProgress.test.ts`, `client/workerTransportOnerror.test.ts`, `shared/longTaskProgress.test.ts` (a 7th copy is in `renderer/plugin-host/pluginChannels.test.ts`). `renderer/worker/testing` has no worker stub today; one `stubWorker()` there (returning the captured worker with `respond()` / `lastSent()`) would remove about 15-20 lines per file. After the folds above, `AsyncCueMolBusy`, `asyncCueMolInvoke`, `workerTransportStreamProgress` and `transportPending` would also fit in one `client/workerTransport.test.ts` (about 16 tests), which removes three more copies of the setup; `vi.mock` cannot move into a helper, so merging the files is what removes those lines.
- `vi.mock('@cuemol/core', ...)` + `vi.mock('@cuemol/core/src/cuemol', () => ({ CueMol: class ... }))` + `new WorkerService(...)` + poking `_viewHost` / `_sceMgr` through a cast is repeated in `server/workerServiceDispatch.test.ts`, `server/removeView.test.ts`, `server/activateView.test.ts`, `server/workerTeardown.test.ts`, `server/engineWithoutHost.test.ts`, `shared/longTaskProgress.test.ts`. A `makeWorkerService({ viewHost, sceMgr })` helper in `renderer/worker/testing` would save about 8 lines per file; small gain, only worth doing together with the first item.

## Unsure items carried by the part reports

### Part E

- `server/actions/actionLog.test.ts`: `"records the Interaction analysis dialog with its own settings..."`, `"records the Edit Style dialog as the whole style list its op takes"`, `"records a drag in the scene tree by the places the node went..."` (about 70 lines). Their op name / args are now pinned by the service tests listed under Cross-file duplicates, and `recordOp` is typed by `OpArgsMap[K]`, so name and argument keys are compile-checked. What they still add: the un-mocked service records inside its undo transaction (so the entry lands in the row) and the real catalogue's `readToolArgs` accepts the values. That is checked for 4 services out of the many that call `recordOp`, so it is a sample rather than a system; removing 3 and keeping `"records a paint edit on an object..."` as the one end-to-end sample is defensible, but I could not name a surviving test for "recorded inside the txn" per service, so they stay.
- `testing/fakes.test.ts`: the four fixture-option tests named in Details. A broken option probably fails its consumers (`services/rend/setupRendererService.test.ts`, `services/navi/atomLabels.test.ts` for `rendererDefaults`), but I did not verify that every consumer would fail rather than pass on the other branch.
- `client/workerTransportOnerror.test.ts`: the four source-mapping tests could be one `it.each` (4 distinct rows); left as is because the payload assertions differ per row and the saving is about 15 lines.

### Part D (left as KEEP)

- app/drainLogMessages.test.ts "does not call cm.getService (the ADR-0033 leak callsite is removed)" reads `useLogEvent.ts` as text. It is a regression pin of a real leak, but a source grep; kept because the rubric keeps past breakages.
- helpers/rendererFilter.test.ts pins a one-entry constant set; kept (16 lines, the "and nothing else" half guards the creation menu).
- view/labelDefaultsService.test.ts: the three `setLabelDefaults` tests could fold into two; the gain is under 10 lines, so left alone.

## Appendix: owner tests the part reports refer to

### Part B preamble


Scope: 32 test files, 236 tests, 6,015 lines (counted by reading; an `it.each` counts 1).
Paths are relative to `tritium/react-gui/src/`. `S/` below abbreviates `renderer/worker/server/services/`.

Helper tests referred to as owners:
- `S/helpers/sceneResolver.test.ts`: "getSceneOrNull / getViewOrNull return the handle, or null for an unknown id", "getViewSceneOrNull needs both the view and its scene", "getViewSceneObjOrNull adds the object looked up on the view's scene, or is null without it"
- `S/withUndoTxn.test.ts`: "rolls back on a fail result and passes it through", "rolls back on a throw and converts it, never rethrowing", "still rethrows so existing callers can translate it themselves"
- `S/helpers/pickReaderName.test.ts`: "content-first never sniffs qdf* readers (csv excludes them)", "ext-first disambiguates among non-qdf candidates only", "returns \"\" for an extension no reader claims"
- `S/helpers/rendererFilter.test.ts`: "hides gpu_mapmesh (fixed line width, slow) and nothing else"
- `S/molops/molAnlTool.test.ts` (resolveMolTool)

Finding on the molops question (does each sibling still repeat guards that `resolveMolTool` owns?):
`resolveMolTool` is called by only three services (changeChainName, changeResidueIndex, deleteMolAtoms), and those three test files are already clean (no guard cases). The other molops services (makeMolSurf, regenMolSurf, cutSurfByPlane, superposeMol, mergeMol, reassignProt2ndry, analyzeInteractions, symmetryPanelOps, createSymmMol's inner part) do NOT call the helper: each hand-writes the same `getSceneOrNull -> scene.getObject -> makeSel -> getService('MolAnlManager')` sequence. So their guard tests are not covered by `molAnlTool.test.ts`; by the brief's rule I keep ONE hand-written guard case per service and trim the second/third. No service in this part still tests "scene not found" by itself in molops (the first pass removed those). If the source were changed to route mergeMol / reassignProt2ndry / makeMolSurf / analyzeInteractions through `resolveMolTool` (they resolve exactly the same four things), the remaining one-per-service guard tests (4 tests) could go too; that is a source change, outside this plan.

### Part C preamble


Read-only audit, second pass. 40 test files (g-counts lists 40 in these five directories, not 42). Paths are relative to `tritium/react-gui/src/`. Every file was read in full; the module under test was opened for every file with an action other than KEEP.

Shared owners referred to below:

- **sceneResolver**: `renderer/worker/server/services/helpers/sceneResolver.test.ts` -- "getSceneOrNull / getViewOrNull return the handle, or null for an unknown id". A per-service "scene not found -> ok:false" test is trimmed only where the source calls `getSceneOrNull` (checked per file). Services with a hand-written `ctx.sceMgr.getScene/getView` guard keep theirs (createViewInScene, getSceneCloseInfo, getViewTabLabel).
- **joins.itest**: `renderer/worker/integration/joins.itest.ts` -- "lists its chains, residues and atoms", "has a tree with the grouped renderers under their group", "lists the definitions of a style set, and offers them to a renderer".
