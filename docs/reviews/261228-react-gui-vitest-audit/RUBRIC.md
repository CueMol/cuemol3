# Vitest audit rubric (tritium/react-gui)

Repo: /Users/user1/proj64/cuemol2 . App: /Users/user1/proj64/cuemol2/tritium/react-gui (Electron + React 18; renderer <-> Web Worker via postMessage; worker calls a C++ engine through generated wrappers; unit tests run on mocks/fakes).

Goal: the Vitest suite has grown too large (554 files, ~3,590 tests, 85k lines). We are PLANNING (not doing) a reduction to the minimum set that still detects every regression of a real contract. You are auditing one area. READ-ONLY: do not edit, delete, or run anything that modifies the repo. You may run `npx vitest run <file>` only if truly needed; normally just read.

## Project test policy (authoritative; from CLAUDE.md)
- One test = one contract. Do not repeat the same path with different values; fold similar cases into one (it.each or one table test only when each row is a distinct rule).
- Do NOT keep: plain forwarding (command -> service call, hook -> invokeService with same args), getters/setters, things the TypeScript types / contract maps guarantee, the visual look of UI confirmed by eye (class names, DOM structure, labels, that a component "renders"), paths an existing test already passes through indirectly, "nice to have" cases, tests comparing constants of the test with each other, tests that cannot fail.
- DO keep: wire formats / channel names / payload shapes, tolerant-read fallbacks, undo transaction granularity, round trips (save -> load), loop prevention in state sync across a boundary, state-transition logic owned by TS, JSON shaping owned by TS, operation names+args recorded by `recordOp`, behaviors that actually broke in the past (comments / test names often say so: "regression", "bug", issue refs).
- Layer ownership: engine rules belong to C++ gtest; binding to Jest; service args/results on the real engine to `worker/integration/*.itest.ts`; mock-based Vitest owns only TS-owned logic. A Vitest that re-checks an engine rule through a fake is a candidate to delete (name the owner).
- A deletion is only allowed when you can NAME the surviving test that holds the same contract (file + test title), or state precisely why it is not a contract (category above). If unsure, mark KEEP or UNSURE, never guess.

## What to produce
For EVERY *.test.ts / *.test.tsx in your area, read the whole file (and skim the module under test when needed to judge what is a real contract). Write a markdown report to the output path given in your task, with:

1. A table, one row per test file:
   `| file (path relative to src/) | tests now | tests after | action | reason |`
   action is one of KEEP (untouched), FOLD (merge cases within the file), MERGE (into another file; say which), DELETE (whole file), TRIM (drop specific cases).
   reason: short, concrete. For removed cases name the category (forwarding / type-guaranteed / visual / same-path-repeat / engine-rule / cannot-fail / covered-by <file: "title">).
2. For files with action != KEEP: a short bullet list of which tests go and which survive (by title). Be specific enough that an implementer can do it without re-auditing.
3. Cross-file duplicates: the same contract pinned in two files (name both, say which should own it).
4. Gaps: real contracts in the area's source that NO test pins and whose silent breakage would matter (wire shape, fallback, state machine, loop guard). Max ~10, only strong ones. Do not pad.
5. Shared boilerplate worth extracting (repeated hand-rolled mocks/fixtures across >=3 files) -- only if it would noticeably shrink the suite; name the files and the existing helper it should use (src/renderer/__test__/helpers/testHarness.tsx, src/renderer/worker/testing/).
6. Totals: files now/after, tests now/after, rough lines now/after.

Be honest and calibrated: if a file is already minimal say KEEP. Do not inflate removals to hit a number; do not propose removing a test that pins a distinct behavior just because the file is long. Count tests by reading (`it(`/`test(`; an it.each counts as 1 here, note row count).

Your final reply to me (separate from the file) must be SHORT (<= 40 lines): totals, the 5-8 dominant redundancy patterns you saw with one example each, the strongest gaps, and anything you were unsure about. Write the report in English.
