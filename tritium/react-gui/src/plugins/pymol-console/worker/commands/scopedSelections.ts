/**
 * @file plugins/pymol-console/worker/commands/scopedSelections.ts
 * @description Named selections that name objects, kept by the console.
 *
 * `select na_ions, LeuT1 and resi 751+752` is everyday PyMOL, and the lines
 * after it use the name (`show sphere, na_ions`). A CueMol named selection is
 * one expression evaluated inside whichever molecule uses it, so it cannot
 * say "in LeuT1". The console keeps such a name itself instead: per molecule,
 * the CueMol expression it covers there. A later selection that mentions the
 * name reads that expression in those molecules and `none` in the others
 * (`moleculeSelections`), which is what PyMOL's fixed set of atoms means.
 *
 * The table lives in the worker for the session: it is not saved with the
 * scene, and the scene's own named selections do not list it.
 */

/** sceneId -> name -> molecule uid -> CueMol expression. */
const tables = new Map<number, Map<string, Map<number, string>>>()

/** The molecules a scoped name covers and its expression in each, or undefined. */
export function scopedSelection(sceneId: number, name: string): ReadonlyMap<number, string> | undefined {
  return tables.get(sceneId)?.get(name)
}

/** The scoped names a scene has. */
export function scopedSelectionNames(sceneId: number): string[] {
  return [...(tables.get(sceneId)?.keys() ?? [])]
}

/**
 * Keep `name` as the given expression per molecule, or forget it with null
 * (a plain `select` of the same name, `delete`).
 */
export function setScopedSelection(sceneId: number, name: string, perMolecule: ReadonlyMap<number, string> | null): void {
  let table = tables.get(sceneId)
  if (perMolecule === null) {
    table?.delete(name)
    return
  }
  if (!table) {
    table = new Map()
    tables.set(sceneId, table)
  }
  table.set(name, new Map(perMolecule))
}

/** sceneId -> group name -> member object uids (PyMOL's `group`, and a split `extract`). */
const groups = new Map<number, Map<string, number[]>>()

/** The objects a group name stands for, or undefined when it is not one. */
export function groupMembers(sceneId: number, name: string): readonly number[] | undefined {
  return groups.get(sceneId)?.get(name)
}

/**
 * Name a set of objects as one: in a selection the name is every atom of
 * them (a scoped selection), and `enable` / `disable` / `delete` take them.
 */
export function setGroup(sceneId: number, name: string, uids: readonly number[]): void {
  let table = groups.get(sceneId)
  if (!table) {
    table = new Map()
    groups.set(sceneId, table)
  }
  table.set(name, [...uids])
  setScopedSelection(sceneId, name, new Map(uids.map((uid) => [uid, '*'])))
}
