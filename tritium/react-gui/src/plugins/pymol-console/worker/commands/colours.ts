/**
 * @file plugins/pymol-console/worker/commands/colours.ts
 * @description Colour names as PyMOL has them: the dialect's own style set of
 * named colours, the colour a molecule carries, and the colours a scene
 * defines.
 */

import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { getSceneOrNull } from '@renderer/worker/server/plugin-api/scene'
import type { CmdContext } from '@plugins/console/worker/dialect-api'
import { runOp } from './helpers'
import { OWNED, ownerOf, renderersOf } from './shown'

/** The paint colour that takes each atom's colour from its molecule's own colouring (`gfx::MolColorRef`). */
export const MOLCOL = '$molcol'

/**
 * Make one renderer show its molecule's per-atom colours: a paint colouring
 * of `* -> $molcol` alone. Settings such as `cartoon_color` add their own
 * line in front of it (repSettings.ts).
 */
export async function showMolColour(ctx: WorkerContext, cc: CmdContext, rendId: number): Promise<boolean> {
  const target = { nodeId: rendId, nodeType: 'renderer' } as const
  // A renderer with no colouring (labels, measurements) fails here and is left as it is.
  if (!(await runOp(ctx, cc, 'set_renderer_coloring', { ...target, mode: 'paint-type-paint', styleName: null })).ok) return false
  await runOp(ctx, cc, 'clear_paint', target)
  if (!(await runOp(ctx, cc, 'add_paint', { ...target, selection: '*', color: MOLCOL })).ok) return false
  // The rungs of the nucleic-acid ladder take their phosphate's colour (the
  // pivot of `nucl`; the tube beside it draws the backbone): give the
  // phosphates the base carbons' colour, as PyMOL draws the rungs.
  const objId = ownerOf(ctx, cc.sceneId, rendId)
  const isRungs = objId !== null && renderersOf(ctx, cc.sceneId, objId).some((r) => r.id === rendId && r.name === `${OWNED}nucl`)
  if (isRungs) {
    const read = await runOp(ctx, cc, 'get_atom_color', { objId, selection: 'nucleic and elem C' })
    const color = read.ok ? (read.data as { color?: string | null } | undefined)?.color : null
    if (color) await runOp(ctx, cc, 'add_paint', { ...target, selection: 'elem P', color })
  }
  return true
}

/**
 * PyMOL's "front" colour, the default of label text: black on a light
 * background, white on a dark one. Read when a label is made; it does not
 * follow a later change of the background.
 */
export function frontColour(ctx: WorkerContext, sceneId: number): string {
  const bg = getSceneOrNull(ctx, sceneId)?.bgcolor
  if (!bg) return '#ffffff'
  const lum = 0.299 * bg.r() + 0.587 * bg.g() + 0.114 * bg.b()
  return lum > 127.5 ? '#000000' : '#ffffff'
}
