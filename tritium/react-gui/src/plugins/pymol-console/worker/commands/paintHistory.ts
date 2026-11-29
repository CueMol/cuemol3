/**
 * @file plugins/pymol-console/worker/commands/paintHistory.ts
 * @description The `color` calls made on each molecule, for the
 * representations shown after them.
 *
 * A PyMOL colour belongs to the atoms: `color red, lig` and then
 * `show sticks, lig` draws red sticks, and scripts write it in that order as
 * often as the other. A CueMol colour belongs to a renderer, so a colour with
 * no renderer to land on would be lost. The console keeps the paints of each
 * molecule instead and gives them, in order, to every console renderer it
 * makes on that molecule later (`createOwned`).
 *
 * The record lives in the worker for the session; what reaches the file is
 * the renderers' own paint entries.
 */

/** One `color` call on one molecule: the CueMol expression and colour. */
export interface PaintEntry {
  selection: string
  colour: string
}

/** sceneId -> molecule uid -> paints, oldest first. */
const history = new Map<number, Map<number, PaintEntry[]>>()

/**
 * Note a paint on a molecule. A paint of the whole molecule covers every
 * earlier one, so it replaces them and the record does not grow with a
 * script that recolours the same molecule again and again.
 */
export function recordPaint(sceneId: number, molId: number, entry: PaintEntry): void {
  let mols = history.get(sceneId)
  if (!mols) {
    mols = new Map()
    history.set(sceneId, mols)
  }
  const list = entry.selection === '*' ? [] : (mols.get(molId) ?? [])
  list.push(entry)
  mols.set(molId, list)
}

/** The paints made on a molecule, oldest first. */
export function paintsOf(sceneId: number, molId: number): readonly PaintEntry[] {
  return history.get(sceneId)?.get(molId) ?? []
}

/** Forget a molecule's paints: its colouring was replaced as a whole (`spectrum`). */
export function forgetPaints(sceneId: number, molId: number): void {
  history.get(sceneId)?.delete(molId)
}
