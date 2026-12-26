/**
 * @file plugins/chimerax-console/worker/paint.ts
 * @description The paint entries of a renderer's colouring, read and written
 * as a list of (selection, colour) rows.
 */

import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { getColoringClassName, getSceneOrNull } from '@renderer/worker/server/plugin-api/scene'
// Read-only helpers (op-catalog.md 3.1: reading a property or a paint state
// is not an operation of its own).
import type { CmdContext, OpRun } from '@plugins/console/worker/dialect-api'
import { runOp } from './runOp'

/** How many entries a renderer's paint table has (0 when it is not painted). */
export function paintCount(ctx: WorkerContext, sceneId: number, rendId: number): number {
  const rend = getSceneOrNull(ctx, sceneId)?.getRenderer(rendId) as unknown as { coloring?: { size?: number } } | null | undefined
  try {
    return rend?.coloring?.size ?? 0
  } catch {
    return 0
  }
}

/**
 * Make sure a renderer can take paint entries: switch it to a PaintColoring
 * only when it is not one yet, since switching starts a new table and would
 * drop the entries an earlier `color` put there.
 */
export async function ensurePaint(ctx: WorkerContext, cc: CmdContext, rendId: number): Promise<OpRun> {
  // The renderer's colouring class, not the GUI panel's `canPaint`: that is
  // also false while the molecule has no selection, and switching then
  // would wipe the table every time.
  const rend = getSceneOrNull(ctx, cc.sceneId)?.getRenderer(rendId)
  if (rend && getColoringClassName(rend as Parameters<typeof getColoringClassName>[0]) === 'PaintColoring') return { ok: true }
  return runOp(ctx, cc, 'set_renderer_coloring', { nodeId: rendId, nodeType: 'renderer', mode: 'paint-type-paint', styleName: null })
}

/** One paint entry as `list_paint` reports it (and `add_paint_at` takes it back). */
export interface PaintRow {
  selStr: string
  colorValue: string
}

/** Whether a renderer is coloured by paint (a PaintColoring), whatever its table holds. */
export function isPaintColoring(ctx: WorkerContext, sceneId: number, rendId: number): boolean {
  const rend = getSceneOrNull(ctx, sceneId)?.getRenderer(rendId)
  return !!rend && getColoringClassName(rend as Parameters<typeof getColoringClassName>[0]) === 'PaintColoring'
}

/**
 * A renderer's paint entries, in order (the first that matches an atom
 * colours it); null when the renderer is not painted or its table is empty,
 * so it cannot be copied from. Checked before `list_paint`, which refuses a
 * renderer that is not a PaintColoring.
 */
export async function readPaint(ctx: WorkerContext, cc: CmdContext, rendId: number): Promise<PaintRow[] | null> {
  if (!isPaintColoring(ctx, cc.sceneId, rendId) || paintCount(ctx, cc.sceneId, rendId) === 0) return null
  const res = await runOp(ctx, cc, 'list_paint', { nodeId: rendId, nodeType: 'renderer' })
  if (!res.ok) return null
  const rows = (res.data as { entries?: PaintRow[] } | undefined)?.entries ?? []
  return rows.length > 0 ? rows : null
}

/**
 * Give a renderer exactly `rows` as its paint: switched to paint if it is
 * not (which seeds the app's default table), emptied, then the rows in order.
 */
export async function replacePaint(ctx: WorkerContext, cc: CmdContext, rendId: number, rows: readonly PaintRow[]): Promise<OpRun> {
  const painted = await ensurePaint(ctx, cc, rendId)
  if (!painted.ok) return painted
  if (paintCount(ctx, cc.sceneId, rendId) > 0) {
    const cleared = await runOp(ctx, cc, 'clear_paint', { nodeId: rendId, nodeType: 'renderer' })
    if (!cleared.ok) return cleared
  }
  for (const r of rows) {
    const res = await runOp(ctx, cc, 'add_paint_at', { nodeId: rendId, nodeType: 'renderer', selection: r.selStr, color: r.colorValue, at: null })
    if (!res.ok) return res
  }
  return { ok: true }
}

/**
 * Put `rows` first in a painted renderer's table, keeping their order, so
 * they win over the entries already there. The renderer must already be a
 * PaintColoring (switching would seed the default table over the colours
 * the rest of it keeps).
 */
export async function prependPaint(ctx: WorkerContext, cc: CmdContext, rendId: number, rows: readonly PaintRow[]): Promise<OpRun> {
  // An empty table takes them appended (there is no entry to insert before).
  const empty = paintCount(ctx, cc.sceneId, rendId) === 0
  for (const [i, r] of rows.entries()) {
    const res = await runOp(ctx, cc, 'add_paint_at', { nodeId: rendId, nodeType: 'renderer', selection: r.selStr, color: r.colorValue, at: empty ? null : i + 1 })
    if (!res.ok) return res
  }
  return { ok: true }
}
