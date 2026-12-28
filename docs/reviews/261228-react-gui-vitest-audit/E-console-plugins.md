# E. Console plugins audit (`plugins/console`, `plugins/pymol-console`, `plugins/chimerax-console`)

Scope: 61 test files, 283 tests (`it(` count; `it.each` = 1), 7,088 lines. Every file was read in full.
Related code checked for duplicates: `tritium/console-kit/src/*.test.ts` (3 files), `tritium/cli/src/*.test.ts` (8 files),
`renderer/worker/integration/engine.itest.ts` (console / dialect blocks), `renderer/worker/server/catalog/*.test.ts`.

**Headline: this area is already close to the policy.** Almost every file states in its header which silent failure it pins,
uses one fake per boundary, and has 1-6 tests. There are no command-table forwarding tests, no getter/setter tests,
no dialect test that re-checks the shared comma parser, and no test that re-checks CueMol's own selection grammar
(the translators are tested on their *output text*; nothing evaluates CueMol syntax except the small evaluator in
`chimerax-console/worker/display.test.ts`, which exists to avoid pinning expression text). The reduction available is
small (283 -> 251 tests, about -11%) and is mostly folding single-assert `it`s of one translator into tables.
I did not inflate it.

## 1. Per-file table

### plugins/console (14 files, 102 tests)

| file | now | after | action | reason |
|---|---|---|---|---|
| plugins/console/renderer/ConsolePanel.test.tsx | 6 | 5 | TRIM | Tab-menu and Ctrl-R cases replay key rules owned by `consoleKeys.test.ts`; keep only the panel wiring. Fold "keeps Tab inside the prompt" into the Tab test. Drop class-name assertions (visual) |
| plugins/console/renderer/consoleHooks.test.tsx | 2 | 2 | KEEP | wire shape of `runCommand` args, `cancelRun` payload, endpoint answer shape, `[cli]` echo mark |
| plugins/console/renderer/consoleKeys.test.ts | 7 | 7 | KEEP | TS-owned state machine; each test a distinct mode (history edge, IME, search, menu, span) |
| plugins/console/renderer/startupScripts.test.ts | 2 | 2 | KEEP | extension -> dialect routing, stopped-state machine |
| plugins/console/renderer/useDialectMetas.test.ts | 1 | 1 | KEEP | tolerant read of plugin contributions |
| plugins/console/shared/runSubmission.test.ts | 3 | 3 | KEEP | script path sent once (past bug class), no scene resolve for tab commands, quit once |
| plugins/console/worker/runtime/dialectNeutral.test.ts | 2 | 2 | KEEP | boundary pin: runtime reads a line only through `DialectSyntax` |
| plugins/console/worker/runtime/runCommand.test.ts | 14 | 14 | KEEP | undo txn granularity, every test a distinct rule (see note in section 3 on the itest overlap) |
| plugins/console/worker/runtime/paths.test.ts | 2 | 2 | KEEP | word split / glob rules |
| plugins/console/worker/parser/parse.test.ts | 21 | 18 | FOLD | `lookupCommand` 3 -> 1 table; `bindArgs` two strict-mode rejections -> 1 |
| plugins/console/worker/parser/commaComplete.test.ts | 24 | 21 | FOLD + TRIM | three "falls back to files" cases -> 1; "accepts an underscore abbreviation" is covered elsewhere |
| plugins/console/worker/dialects/native/fromCatalog.test.ts | 13 | 13 | KEEP | the whole typed-text -> op-args contract of the native dialect; no repeats |
| plugins/console/worker/dialects/native/help.test.ts | 3 | 3 | KEEP | one source for console help and MCP text |
| plugins/console/worker/dialects/native/naming.test.ts | 2 | 2 | KEEP | catalogue-wide invariant, guards future ops |
| **subtotal** | **102** | **95** | | |

### plugins/pymol-console (23 files, 97 tests)

| file | now | after | action | reason |
|---|---|---|---|---|
| plugins/pymol-console/worker/callForm.test.ts | 1 | 1 | KEEP | |
| plugins/pymol-console/worker/pymolNames.test.ts | 2 | 2 | KEEP | skip-vs-stop rule for scripts |
| plugins/pymol-console/worker/sel/translate.test.ts | 29 | 16 | FOLD + TRIM | 20 single-assert `it`s over the same `translateSelection` entry -> tables per rule group; 1 case covered by another test in the file |
| plugins/pymol-console/worker/commands/fileCommands.test.ts | 9 | 5 | FOLD | `load` format 4 -> 2, `delete` 3 -> 1 (same function, rows are the precedence rule) |
| plugins/pymol-console/worker/commands/editCommands.test.ts | 4 | 4 | KEEP | op order and cut selections |
| plugins/pymol-console/worker/commands/viewCommands.test.ts | 5 | 5 | KEEP | |
| plugins/pymol-console/worker/commands/viewMatrix.test.ts | 2 | 2 | KEEP | round trip + one hand-computed PyMOL view |
| plugins/pymol-console/worker/commands/colorCommands.test.ts | 4 | 4 | KEEP | 2 tables (3 + 2 rows), each row a different palette form |
| plugins/pymol-console/worker/commands/repSettings.test.ts | 2 | 2 | KEEP | |
| plugins/pymol-console/worker/commands/motionCommands.test.ts | 2 | 2 | KEEP | (shared loop bookkeeping: see section 3) |
| plugins/pymol-console/worker/commands/repCommands.test.ts | 12 | 12 | KEEP | each a distinct widen/narrow/ownership rule; four name the bug they came from |
| plugins/pymol-console/worker/commands/saveCommands.test.ts | 1 | 1 | KEEP | borderline forwarding, but `link: false` and the translated selection are the stated contract |
| plugins/pymol-console/worker/commands/mapCommands.test.ts | 6 | 4 | FOLD | molecule choice 2 -> 1, buffer/carve precedence 2 -> 1 |
| plugins/pymol-console/worker/commands/pymolArgs.test.ts | 2 | 2 | KEEP | pins the dialect's parameter order (PyMOL positional compatibility), not the shared parser |
| plugins/pymol-console/worker/commands/modelStates.test.ts | 1 | 1 | KEEP | |
| plugins/pymol-console/worker/commands/pseudoatomCommands.test.ts | 1 | 1 | KEEP | fixed-column wire format |
| plugins/pymol-console/worker/commands/pymolName.test.ts | 2 | 2 | KEEP | |
| plugins/pymol-console/worker/commands/pymolModes.test.ts | 6 | 4 | FOLD | the two "refuses" cases become rows of the two tables |
| plugins/pymol-console/worker/commands/labelExpr.test.ts | 2 | 2 | KEEP | 10 + 4 rows, each a rewrite rule |
| plugins/pymol-console/worker/commands/measureCommands.test.ts | 5 | 3 | FOLD | three tests walk the same centroid path (`measure_selections`) for one assertion each |
| plugins/pymol-console/worker/commands/sideChainHelper.test.ts | 1 | 1 | KEEP | write/read-back loop |
| plugins/pymol-console/worker/commands/selectCommands.test.ts | 2 | 2 | KEEP | self-reference crash regression |
| plugins/pymol-console/worker/commands/trajCommands.test.ts | 2 | 2 | KEEP | |
| **subtotal** | **97** | **74** | | |

### plugins/chimerax-console (24 files, 84 tests)

| file | now | after | action | reason |
|---|---|---|---|---|
| plugins/chimerax-console/worker/atomDisplayState.test.ts | 1 | 1 | KEEP | encode/decode round trip |
| plugins/chimerax-console/worker/models.test.ts | 1 | 1 | KEEP | |
| plugins/chimerax-console/worker/autoStyle.test.ts | 2 | 2 | KEEP | |
| plugins/chimerax-console/worker/chimeraxCommands.test.ts | 1 | 1 | KEEP | |
| plugins/chimerax-console/worker/camera.test.ts | 2 | 2 | KEEP | |
| plugins/chimerax-console/worker/colorSchemes.test.ts | 5 | 5 | KEEP | |
| plugins/chimerax-console/worker/openTarget.test.ts | 2 | 2 | KEEP | |
| plugins/chimerax-console/worker/display.test.ts | 6 | 6 | KEEP | state bookkeeping, rollback, no-op writes nothing (redo kept) |
| plugins/chimerax-console/worker/colors.test.ts | 1 | 1 | KEEP | one table, 10 rows, each a scaling rule |
| plugins/chimerax-console/worker/spec/translate.test.ts | 6 | 6 | KEEP | already one 22-row table + 5 rule tests |
| plugins/chimerax-console/worker/cli/complete.test.ts | 1 | 1 | KEEP | |
| plugins/chimerax-console/worker/cli/syntax.test.ts | 6 | 6 | KEEP | the dialect's own space grammar (not the shared comma parser) |
| plugins/chimerax-console/worker/commands/fileCommands.test.ts | 2 | 2 | KEEP | |
| plugins/chimerax-console/worker/commands/viewCommands.test.ts | 5 | 5 | KEEP | signs, "no undefined arg reaches the op" regression |
| plugins/chimerax-console/worker/commands/lookCommands.test.ts | 3 | 3 | KEEP | |
| plugins/chimerax-console/worker/commands/colorCommands.test.ts | 5 | 5 | KEEP | |
| plugins/chimerax-console/worker/commands/motionCommands.test.ts | 2 | 2 | KEEP | |
| plugins/chimerax-console/worker/commands/silhouettes.test.ts | 1 | 1 | KEEP | |
| plugins/chimerax-console/worker/commands/displayCommands.test.ts | 6 | 5 | FOLD | "cartoon style" and "cartoon style details" are one mapping table of the same command |
| plugins/chimerax-console/worker/commands/aliasCommands.test.ts | 3 | 3 | KEEP | |
| plugins/chimerax-console/worker/commands/mapCommands.test.ts | 6 | 6 | KEEP | |
| plugins/chimerax-console/worker/commands/analysisCommands.test.ts | 2 | 2 | KEEP | |
| plugins/chimerax-console/worker/commands/reprCommands.test.ts | 9 | 8 | TRIM | "surface zone" only checks a call into a mocked `zoneMaps` (forwarding); fold its one assertion into the dust test that already runs `surfaceZone` |
| plugins/chimerax-console/worker/commands/selectCommands.test.ts | 6 | 6 | KEEP | |
| **subtotal** | **84** | **82** | | |

## 2. What goes and what stays (files with action != KEEP)

### plugins/console/renderer/ConsolePanel.test.tsx (6 -> 5)
- Keep unchanged: "sends a submitted line to the runner and shows what comes back", "keeps focus in the transcript on click, and sends typing to the prompt", "leaves the prompt usable while a command runs" (regression, comment says so).
- "lists several candidates, walks them on the next Tab, and Esc puts back what was typed": keep the panel-only part: `invokePluginService('console', 'complete', { line: 'bg' })` (wire), the replacement applied to the textarea, the second Tab not calling the worker again, the strip present and not in the transcript. Drop the Escape step and the "Enter in a menu takes the selection" step (covered-by `consoleKeys.test.ts`: "asks for a completion on Tab, then walks the candidates it listed") and the `.is-selected` assertion (visual).
- Merge "keeps Tab inside the prompt rather than letting it move focus" into the test above as one `expect(event.defaultPrevented).toBe(true)` on its first Tab; delete the standalone test.
- "searches the history on Ctrl-R, runs the match on Enter, and Esc puts back what was typed": keep the second half (Ctrl-R, type, Enter -> `runner('view', 'native')`, status gone). Drop the first half (match text, `bck-i-search: bg` status, Esc restores draft): covered-by `consoleKeys.test.ts`: "searches on Ctrl-R, and Esc puts back what was typed and remembers the pattern" and `console-kit/src/historySearch.test.ts`: "walks back through the matches, and Backspace undoes a step" (`searchPrompt`).

### plugins/console/worker/parser/parse.test.ts (21 -> 18)
- `lookupCommand`: fold "prefers an exact name over any abbreviation", "accepts a unique prefix and an underscore abbreviation", "lists the candidates when a prefix is ambiguous" into one table test (4 rows: exact, prefix, underscore, ambiguous). All four rows are distinct rules; nothing is lost.
- `bindArgs`: fold "rejects an unknown name in strict mode" into "rejects too many positional arguments and a missing required one" (three `toThrow(BindError)` rows).
- Everything else stays as is (quote escapes 3, splitCommands 3, parseArgs 4, scanArgs 1, bindArgs fills/legacy/usage 3, argument rules 1, commaSyntax exactNames 1).

### plugins/console/worker/parser/commaComplete.test.ts (24 -> 21)
- Delete "accepts an underscore abbreviation": the abbreviation rule is `parser/shortcut.ts` (`interpretShortcut`), which both `lookupCommand` and `commaComplete` call. Covered-by `parse.test.ts`: "accepts a unique prefix and an underscore abbreviation" (rule) + `commaComplete.test.ts`: "completes a unique command and adds the space after it" (completion path).
- Fold "falls back to files when the source declines", "falls back to files for a command with no entry at that position", "falls back to files when the command word is ambiguous" into one test "falls back to files when a source declines, a position has no entry, or the command word is ambiguous" (three branches, one observable result).
- Everything else stays.

### plugins/pymol-console/worker/sel/translate.test.ts (29 -> 16)
All of these go through `translateSelection` and compare one string; the folding is by rule group, each row stays.
- "the two meanings of -": 3 -> 1 table (`resi 1-10`, `chain A - resi 5`, `resi -5--1`).
- "the two meanings of +": 2 -> 1 table.
- "operator priorities": 3 -> 1 table (and/or, around over union, byres over the rest).
- "class macros": 3 -> 1 table, and move "splits the non-polymer residues by carbon, as organic and inorganic" (from "the shorthand PyMOL scripts write") into it as two rows.
- "what cannot be carried across": fold "names the property rather than reading it as an object" and "points at the word that failed" into one test (both are the `segi` error: message + caret). Keep "writes the comparisons CueMol lacks as negations, and atom numbers as aid" as is.
- "what passes through": keep "keeps a bare name as a name"; delete "renames the properties CueMol spells differently" (same-path-repeat; covered-by "writes the comparisons CueMol lacks as negations, and atom numbers as aid": `b<20 and q <0.5` -> `bfac`/`occ`, `id 10-20+25` -> `aid`).
- "PyMOL's two-set operators": the three translations (within / near_to / beyond) -> 1 table; the two errors (missing left side, missing `of`) -> 1 test.
- Keep unchanged: "reads rep from what the molecule shows...", "offers only keywords that translate" (list/translator drift guard), "reads slash notation...", "reads * as a whole-value, caseless wildcard", "reads &! as and not...", "measure from the reference atoms in the other molecules too", "follows the structure rather than which objects are mentioned".

### plugins/pymol-console/worker/commands/fileCommands.test.ts (9 -> 5)
- "load with an explicit format": fold "sniffs when no format is given", "passes a CueMol reader name straight through", "translates PyMOL's own format names" into one table on `askedReader()` (undefined / `mmcifmap` / `ccp4map`). Keep "refuses a format this build has no reader for, and lists what it has".
- "delete": fold "removes a renderer that isomesh named", "prefers an object over a renderer of the same name", "reports a name that matches neither" into one test (one scene, three names).
- Keep "puts the load preset's members under the console's names" and "reads a chain after the PDB id, as PyMOL does".

### plugins/pymol-console/worker/commands/mapCommands.test.ts (6 -> 4)
- Fold "carves against the molecule the selection names" and "falls back to the first molecule, and says so" into one test (named molecule wins and no warning; otherwise the first and a warning).
- Fold "takes the buffer as the range when no carve is given" and "prefers carve over buffer when both are given" into one.
- Keep "writes the molecule, the translated selection and the radius" and "leaves the boundary alone without a selection".

### plugins/pymol-console/worker/commands/pymolModes.test.ts (6 -> 4)
- Add `['cc', null]` as a row of the "fetch type" table and delete "refuses a type it has no source for".
- Fold "refuses modes CueMol has nothing for" into the "distance mode" table (row `['5', '', expect.objectContaining({ error: expect.any(String) })]`).
- In the fetch table, `2fofc` and `fofc` are the same production; one row is enough (optional).
- Keep "reads an EMD- / emd_ code as an EMDB entry" and "drops a compression suffix as PyMOL does".

### plugins/pymol-console/worker/commands/measureCommands.test.ts (5 -> 3)
- Fold "draws one label per command, whatever the selections match", "passes the translated expression, not what the user typed", "prints the value C++ measured" into one test: run `dihedral` (or `angle`) with one selection that needs translating (`resi 1-10`), assert one `measure_selections` call, the translated selection list, and the printed value. The three are consecutive facts of one path.
- Keep "reports a selection that matched nothing rather than printing a number" and "measures each atom pair, across objects too, whatever the atoms are".

### plugins/chimerax-console/worker/commands/displayCommands.test.ts (6 -> 5)
- Fold "writes arrows, sides and divisions as the renderers' head, section detail and axial detail" (describe "cartoon style details") into "writes the width along the wide axis, the thickness as the section width, and leaves the coil round". Same command, same `written()` helper; the rows are different keywords so all assertions stay. Low value, do it only if touching the file.

### plugins/chimerax-console/worker/commands/reprCommands.test.ts (9 -> 8)
- Delete "zones a map by its renderers' boundary, as volume zone" (forwarding into the mocked `zoneMaps`; the boundary writes themselves are pinned in `commands/mapCommands.test.ts`: "sets the boundary to one molecule, and unzone empties the molecule name"). Keep the routing fact by adding `expect(zoned).toEqual([['surface zone', [20], ':fpp', '']])` to the last step of "writes the dust of a surface and of a mesh by size...", which already runs `surfaceZone` on `#2`.
- UNSURE, left as KEEP: "writes the scene switch, as ChimeraX has one setting for every surface" (`surface cap`). It is one prop write, close to forwarding, but it pins that the write is scene-level (`nodeType: 'scene'`, `clip_cap`) rather than per renderer.

## 3. Cross-file duplicates

| contract | files | owner |
|---|---|---|
| Underscore abbreviation of a command word (`interpretShortcut`) | `console/worker/parser/parse.test.ts` "accepts a unique prefix and an underscore abbreviation"; `console/worker/parser/commaComplete.test.ts` "accepts an underscore abbreviation" | `parse.test.ts` (delete the completion one) |
| Tab menu walk / Esc / Enter-in-menu, Ctrl-R match and Esc | `console/renderer/consoleKeys.test.ts`; `console/renderer/ConsolePanel.test.tsx`; menu grid and search prompt also in `console-kit/src/completion.test.ts`, `console-kit/src/historySearch.test.ts` | rules: `consoleKeys.test.ts` (+ console-kit for the pure grid / search); panel keeps wiring only |
| One submission = one undo step, a failure stops and keeps what ran | `console/worker/runtime/runCommand.test.ts` "commits once for a whole submission that changed the scene", "stops at a failure but keeps what already changed", "runs a script, nested scripts included, as one transaction..."; `renderer/worker/integration/engine.itest.ts` "a console submission: is one undo step, script file included, and stops at the first failure" | Both stay. The itest proves it on the real engine; the Vitest owns the runner's bookkeeping the itest cannot see (read-only rollback, txn label, outside-txn, deferred, qax per-action). No deletion. |
| `quoteArg('null')` is quoted | `console/worker/parser/parse.test.ts` "writes any text so that it reads back as itself" (`'null'` is in its list); `console/worker/dialects/native/fromCatalog.test.ts` "keeps a quoted "null" as the name, and quotes it when writing a command back" (last line) | Not a real duplicate: parse checks the round trip, fromCatalog checks the spelling. Leave. Note `cmlFormat.ts` lives in `renderer/worker/server/catalog/` and has no test of its own there; these two files are its only tests. |
| Console loop bookkeeping (`startConsoleLoop` / `stopConsoleLoop` in `console/worker/runtime/motion.ts`: save loop, no second play, put loop back) | `pymol-console/.../motionCommands.test.ts` "rock 1 / rock 0 start and stop, resume after a GUI pause, and put loop back while paused"; `chimerax-console/.../motionCommands.test.ts` "stop after rock then wobble (both forever) puts loop back off" | The shared module has no test of its own; the two dialect tests reach it through different commands and check different facts (pause/resume vs two loops then stop). Keep both; if the suite is ever reorganised, the loop save/restore belongs in a `console/worker/runtime/motion.test.ts` and the dialect tests shrink to their conversions (frames, degrees). |
| Wildcard `C*` -> `/(?i)^C.*$/`, cross-object distance `around d ["mol"]` | `pymol-console/worker/sel/translate.test.ts`; `chimerax-console/worker/spec/translate.test.ts` | Two separate emitters (`sel/emit.ts`, `spec/emit.ts`), no shared helper: not a duplicate. |
| `resi 1-10` -> `resi 1:10` | `pymol sel/translate.test.ts`; also appears in `pymol mapCommands.test.ts`, `measureCommands.test.ts`, `saveCommands.test.ts`, `viewCommands.test.ts` | Not duplicates: in the command tests it is the proof that the command translates before it writes. No action beyond the measureCommands fold above. |

No duplicates were found against `tritium/cli/src/*.test.ts` (connection, args, session, MCP bridge: a different process) or against the C++ selection grammar tests.

## 4. Gaps (real contracts no test pins)

1. **`console/worker/runtime/qaxLog.ts` (`open_log` in the native dialect)**: nothing references it from any test. Unpinned: a read-only submission leaves no action; the same row is not logged twice (`last` per scene); only console sources and `qax` are logged; `mode: 'a'` reads the existing file and refuses a malformed one; a failed write closes the log. This is a save -> load round trip (`run log.qax` must replay one undo step per submission) and it fails silently.
2. **`console/worker/runtime/commandLog.ts` + the log calls in `runLines.ts` / `standalone.ts`**: only top-level, non-quiet, non-`unlogged` lines are written (not the lines of a script they ran); a failed write closes the log and warns instead of failing the command. Replaying a log that also contains a script's lines would run them twice.
3. **`undo` / `redo` as console commands (`undoStack`, `standalone.ts:89`, `runLines.ts:134`)**: alone on the line they run with no transaction open; inside a longer line they are refused ("must be the only command on the line"). `runCommand.test.ts` has stubs for `outsideTxn` and `deferAtEnd` but none with `undoStack`. An `undo` that ran inside the submission's open transaction would corrupt the stack.
4. **`pymol-console/worker/commands/fitCommands.ts` (358 lines, no test)**: which object moves. `align` / `super` / `pair_fit` take `mobile, target`, `cealign` takes `target, mobile`; all end in `superpose { movId, refId }`. A swapped pair superposes the wrong molecule without an error. (ChimeraX has the equivalent pin: `analysisCommands.test.ts` "superposes each model given onto the reference, skipping the reference".)
5. **`pymol-console/worker/commands/settingCommands.ts` + `sceneSettings.ts` (about 590 lines)**: only the unsupported / misspelled branch of `set` is tested (`pymolNames.test.ts`), and the per-representation half (`repSettings.test.ts`). The scene-level mapping (PyMOL setting name -> CueMol prop and value conversion, e.g. `bg_rgb`, `orthoscopic`, `ray_trace_mode`-style settings) has no pin.
6. **`console/shared/runSubmission.ts` Stop between the pieces of a split submission** (`args.stopped()` after a scene request, line 121): the rest must not run and the result must say `interrupted`. The three existing tests always pass `stopped: () => false`.
7. **`console/shared/sceneRequest.ts`** is mocked out in its only consumer's test; which tab call each `op` (`new` / `open` / `switch` / `close` / `list`) makes, and the lines it prints, are unpinned. Lower priority (small, close to forwarding), listed because the mock hides it completely.

## 5. Shared boilerplate

Worth doing only as part of other work; it shrinks lines, not tests.

- **Temp dir + cleanup** (`makeTmpDir` + `afterEach` rmSync, 10 lines, identical): `console/worker/parser/commaComplete.test.ts`, `console/worker/runtime/runCommand.test.ts`, `console/worker/runtime/paths.test.ts`, `console/worker/dialects/native/fromCatalog.test.ts`. No helper exists in `src/renderer/worker/testing/`; add `makeTmpDir()` there (with its own `afterEach`). About -30 lines.
- **`CmdContext` stub** (`{ sceneId, viewId, cwd, print: vi.fn(), warn: vi.fn(), markMutated, setCwd, streamId, noteStream, stopped }`): hand-written in about 30 files (all pymol `commands/*.test.ts`, all chimerax `commands/*.test.ts`, `display.test.ts`, `autoStyle.test.ts`, `fromCatalog.test.ts`). A `fakeCmdContext(overrides)` exported from a `console/worker/testing.ts` next to `dialect-api.ts` would remove 5-12 lines per file (about -200 lines). `src/renderer/worker/testing/` has `makeWorkerCtx` / `fakeScene` but nothing for `CmdContext`, which belongs to the console plugin.
- **Op recorder**: three hand-rolled variants of "push `{ name, args }` and return `{ ok: true }`":
  `vi.mock('@renderer/worker/server/catalog', ... findOp / invokeOp ...)` in pymol `fileCommands`, `repCommands`, `mapCommands`, `measureCommands`, `trajCommands` and chimerax `display`;
  `vi.mock('./helpers', ... runOp ...)` in pymol `editCommands`, `viewCommands`, `colorCommands`, `repSettings`, `saveCommands`, `modelStates`;
  `vi.mock('../runOp', ... runOp ...)` in ten chimerax `commands/*.test.ts`.
  `vi.mock` factories cannot be shared directly, but each can become a one-liner calling a shared `recordOps(store, answers?)` factory through `await import(...)`. About -6 lines x 22 files. Moderate value.
- **"Run a command with defaults filled in"** (`Object.fromEntries(cmd.args.map((a) => [a.name, given[a.name] ?? a.default ?? '']))`): chimerax `fileCommands`, `lookCommands`, `colorCommands`, `displayCommands`, `mapCommands`, `reprCommands`, `viewCommands`, `silhouettes`. One `runChx(cmd, given, ctx, cc)` helper in the same testing module.
- The animation timeline fake in the two `motionCommands.test.ts` files is identical (25 lines) but there are only two copies.

## 6. Totals

| | files now | files after | tests now | tests after | lines now | lines after (rough) |
|---|---|---|---|---|---|---|
| console | 14 | 14 | 102 | 95 | 2,245 | ~2,190 |
| pymol-console | 23 | 23 | 97 | 74 | 2,363 | ~2,230 |
| chimerax-console | 24 | 24 | 84 | 82 | 2,480 | ~2,465 |
| **total** | **61** | **61** | **283** | **251** | **7,088** | **~6,885** |

With the boilerplate helpers of section 5: about 6,450 lines. No file is deleted or merged. Of the 32 tests removed, 29 are folds
that keep every assertion, and 3 are true removals with a named survivor (`commaComplete` underscore abbreviation, `translate`
"renames the properties", `reprCommands` "surface zone").

## Unsure

- `chimerax reprCommands` "surface cap" (kept; near-forwarding but pins scene-level scope).
- `pymol saveCommands` single test (kept; `link: false` is a stated contract, also exercised on the real engine by `engine.itest.ts` "files through a dialect" only for the file content, not for `link`).
- Whether the `translate.test.ts` folding is wanted at all: it lowers the count by 13 without removing a rule, at the price of coarser failure names. If per-rule failure names matter more than the count, leave that file as it is and the area total becomes 264.
- Gap 5: I did not read `settingCommands.ts` / `sceneSettings.ts` line by line; the gap is stated from the absence of any test reaching the scene-level branch, not from a known bug.
