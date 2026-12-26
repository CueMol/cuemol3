/**
 * @file plugins/chimerax-console/worker/selAlgebra.ts
 * @description Selection strings as sets: union, difference and intersection,
 * and reading and writing the selection a renderer is limited to.
 */

import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { getGenericProps, simplifySel } from '@renderer/worker/server/plugin-api/scene'
// Read-only helpers (op-catalog.md 3.1: reading a property or a paint state
// is not an operation of its own).
import type { CmdContext, OpRun } from '@plugins/console/worker/dialect-api'
import { NONE } from './spec/emit'
import { runOp } from './runOp'

/** A renderer's selection expression; '*' for one never set. */
export function readSel(ctx: WorkerContext, sceneId: number, rendId: number): string {
  const props = getGenericProps(ctx, { sceneId, nodeId: rendId, nodeType: 'renderer' })
  if (!props.ok) return NONE
  const v = props.entries.find((e) => e.key === 'sel')?.value
  const s = v === null || v === undefined ? '' : String(v).trim()
  return s === '' ? '*' : s
}

/** `(a) or (b)`, simplified where one side is everything or nothing. */
export function union(a: string, b: string): string {
  if (a === '*' || b === '*') return '*'
  if (a === NONE) return b
  if (b === NONE) return a
  return `(${a}) or (${b})`
}

/** `(a) and not (b)`, simplified. */
export function minus(a: string, b: string): string {
  if (a === NONE || b === NONE) return a
  if (b === '*') return NONE
  return `(${a}) and not (${b})`
}

/** `(a) and (b)`, simplified. */
export function intersect(a: string, b: string): string {
  if (a === NONE || b === NONE) return NONE
  if (a === '*') return b
  if (b === '*') return a
  return `(${a}) and (${b})`
}

/**
 * Write a renderer's selection when it changes. `next` wraps the current
 * selection (union / minus / intersect), so it is simplified first: repeated
 * commands would otherwise nest it deeper every time.
 */
export async function writeSel(ctx: WorkerContext, cc: CmdContext, rendId: number, next: string): Promise<OpRun> {
  const selection = simplifySel(ctx, next, cc.sceneId)
  if (readSel(ctx, cc.sceneId, rendId) === selection) return { ok: true }
  return runOp(ctx, cc, 'set_renderer_selection', { rendId, selection })
}
