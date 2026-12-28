#!/usr/bin/env node
// coverage-diff.mjs
//
// Lists what a change to the tests stopped exercising: the statements and
// branch arms that ran in a baseline coverage run and no longer run.
//
// Meant for a pull request that removes tests. Coverage only says whether a
// line ran, not whether anything was asserted about it, so an empty report
// does not prove that no contract was lost -- it proves that no path was.
//
// Usage:
//   npm run test:coverage                    # on the base commit
//   cp coverage/coverage-final.json /tmp/base.json
//   ...remove tests...
//   npm run test:coverage
//   node scripts/coverage-diff.mjs /tmp/base.json coverage/coverage-final.json
//
// A file whose source changed between the two runs is listed and skipped: its
// statement ids no longer line up.
//
// Exit code:
//   0  nothing newly uncovered
//   1  something newly uncovered (listed on stdout)
//   2  usage error

import { readFileSync } from "node:fs";
import { relative, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function load(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function sameMap(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Collapse sorted line numbers into "3-7, 12" form. */
function ranges(lines) {
  const sorted = [...new Set(lines)].sort((x, y) => x - y);
  const out = [];
  let start = null;
  let prev = null;
  for (const n of sorted) {
    if (start === null) {
      start = n;
    } else if (n !== prev + 1) {
      out.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = n;
    }
    prev = n;
  }
  if (start !== null) out.push(start === prev ? `${start}` : `${start}-${prev}`);
  return out.join(", ");
}

const [basePath, headPath] = process.argv.slice(2);
if (!basePath || !headPath) {
  console.error("usage: coverage-diff.mjs <base coverage-final.json> <head coverage-final.json>");
  process.exit(2);
}

const base = load(basePath);
const head = load(headPath);

let lostStatements = 0;
let lostBranches = 0;
const changed = [];
const report = [];

for (const file of Object.keys(base).sort()) {
  const b = base[file];
  const h = head[file];
  const name = relative(ROOT, file);
  if (!h) {
    // The file is gone from the run; a deleted source file is not a test loss.
    continue;
  }
  if (!sameMap(b.statementMap, h.statementMap) || !sameMap(b.branchMap, h.branchMap)) {
    changed.push(name);
    continue;
  }
  const stmtLines = [];
  for (const [id, count] of Object.entries(b.s)) {
    if (count > 0 && !(h.s[id] > 0)) {
      stmtLines.push(b.statementMap[id].start.line);
      lostStatements += 1;
    }
  }
  const branchLines = [];
  for (const [id, counts] of Object.entries(b.b)) {
    counts.forEach((count, arm) => {
      if (count > 0 && !(h.b[id]?.[arm] > 0)) {
        const loc = b.branchMap[id].locations?.[arm];
        branchLines.push(loc?.start?.line ?? b.branchMap[id].loc.start.line);
        lostBranches += 1;
      }
    });
  }
  if (stmtLines.length > 0 || branchLines.length > 0) {
    report.push({ name, stmtLines, branchLines });
  }
}

for (const { name, stmtLines, branchLines } of report) {
  console.log(name);
  if (stmtLines.length > 0) console.log(`  statements: ${ranges(stmtLines)}`);
  if (branchLines.length > 0) console.log(`  branches:   ${ranges(branchLines)}`);
}
if (changed.length > 0) {
  console.log("\nsource changed between the runs (not compared):");
  for (const name of changed) console.log(`  ${name}`);
}
console.log(
  `\n${lostStatements} statement(s) and ${lostBranches} branch arm(s) newly uncovered in ${report.length} file(s).`,
);
process.exit(lostStatements + lostBranches > 0 ? 1 : 0);
