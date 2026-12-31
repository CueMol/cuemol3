/**
 * @file plugins/console/worker/runtime/atomRadii.ts
 * @description A sphere radius per atom, for the dialects whose program has
 * one (PyMOL's `vdw` and `sphere_scale`, ChimeraX's `size atomRadius`).
 *
 * CueMol keeps it on the renderer, as the entries of a paint scalar scheme
 * (docs/architecture/atom-scalar-scheme.md): the first entry that matches an
 * atom decides, and an atom without one has the radius of its element.
 */

import { getSelHitCount } from '@renderer/worker/server/plugin-api/scene'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import type { OpArgsMap, OpName } from '@renderer/worker/server/plugin-api/catalog'
import type { CmdOutcome } from './types'
import type { OpRun } from './opContext'

/** Van der Waals radii, the defaults of cpk (`vdwr_*`); PyMOL has the same. X is any other element. */
export const VDW: Readonly<Record<string, number>> = { H: 1.2, C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8, X: 1.7 }
const NAMED = Object.keys(VDW).filter((e) => e !== 'X')

/** The atoms of a selection and their radius. */
export interface RadiusRow {
  selStr: string
  value: number
}

/** Runs a catalog op the way the dialect does (tagged with its name). */
export type RunOp = <K extends OpName>(name: K, args: OpArgsMap[K]) => Promise<OpRun>

/** Without the noise of binary fractions (1.2 * 0.3 is 0.36). */
export const tidyRadius = (v: number): number => Number(v.toFixed(6))

/** The atoms in both selections. */
export function bothSel(a: string, b: string): string {
  if (a.trim() === '*') return b
  return b.trim() === '*' ? a : `(${a}) and (${b})`
}

/**
 * The radii of a selection's atoms as a function of the ones they have:
 * `rows` first, as they stand in front, then the elements.
 */
export function mapRadii(rows: readonly RadiusRow[], selStr: string, f: (radius: number) => number): RadiusRow[] {
  const elements = Object.entries(VDW).map(([el, value]) => ({
    selStr: el === 'X' ? `not (${NAMED.map((e) => `elem ${e}`).join(' or ')})` : `elem ${el}`,
    value,
  }))
  return [...rows, ...elements].map((r) => ({ selStr: bothSel(selStr, r.selStr), value: tidyRadius(f(r.value)) }))
}

/** The rows that match an atom of the molecule. */
export function rowsWithAtoms(ctx: WorkerContext, sceneId: number, molId: number, rows: readonly RadiusRow[]): RadiusRow[] {
  return rows.filter((r) => (getSelHitCount(ctx, { sceneId, molId, selStr: r.selStr }).count ?? 0) > 0)
}

/** The entries a renderer has now, first one first. */
export async function readRadii(run: RunOp, rendId: number): Promise<{ ok: true; rows: RadiusRow[] } | Extract<OpRun, { ok: false }>> {
  const res = await run('list_scalar_paint', { rendId })
  return res.ok ? { ok: true, rows: (res.data as { entries: RadiusRow[] }).entries } : res
}

/**
 * Put `rows` in front of a renderer's entries, in their order. The entries
 * for the same selections, and for those in `stale`, are taken out.
 */
export async function putRadii(run: RunOp, rendId: number, rows: readonly RadiusRow[], stale: readonly string[] = []): Promise<CmdOutcome> {
  const now = await readRadii(run, rendId)
  if (!now.ok) return now
  const gone = new Set([...stale, ...rows.map((r) => r.selStr)])
  for (let i = now.rows.length; i >= 1; i--) {
    if (!gone.has(now.rows[i - 1].selStr)) continue
    const res = await run('remove_scalar_paint', { rendId, number: i })
    if (!res.ok) return res
  }
  for (const r of [...rows].reverse()) {
    const res = await run('add_scalar_paint', { rendId, selection: r.selStr, value: r.value, at: null })
    if (!res.ok) return res
  }
  return { ok: true }
}
