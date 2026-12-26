/**
 * @file plugins/pymol-console/worker/commands/modelStates.ts
 * @description PyMOL's states of a multi-model file, as one object per model:
 * `split_states`, and the `multiplex=1` of `load` / `fetch`.
 *
 * A PyMOL object holds every model of an NMR or assembly file as a state and
 * shows the first. A CueMol molecule has one set of coordinates, so a load
 * here reads the first model only (what PyMOL shows), and the models become
 * objects only when a script asks for them -- which it then names
 * (`1k4c_0001`), as objects. To get them, the file is read again with every
 * model (the readers' `loadModel`, which puts model n's chains under
 * `0n_<chain>`), copied once per model, and each copy cut down to its model
 * with its chains named back. So the console remembers where each object it
 * loaded came from (`noteSource`).
 */

import { buildHeadlessFileOpenOptions } from '@renderer/worker/server/plugin-api/scene'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import type { FileOpenOptions } from '@renderer/worker/shared/fileOpenTypes'
import type { CmdContext, CmdOutcome, PymCommand } from './types'
import { duplicateObject } from './objects'
import { molecules, resolveObjects } from './names'
import { OWNED } from './shown'
import { runOp } from './helpers'
import { adoptPresetRenderers, repOfRendererType } from './repCommands'
import { applyRememberedToObject } from './repSettings'

/**
 * Name what a load makes as the console's own, so `hide lines`, `as` and
 * `color` right after a `fetch` reach it; and honour `zoom=0` (do not
 * recentre).
 *
 * A molecule is drawn with the PyMOL-like preset, as PyMOL's
 * `auto_show_classified` does (`buildHeadlessFileOpenOptions`). The preset
 * names its members prefix + type, so the prefix is `pym:` and
 * `adoptPresetRenderers` renames the members whose type is not a
 * representation name once they exist. Anything else draws one renderer,
 * named after its representation (`pym:<rep>`).
 */
export function consoleRendererArgs(options: FileOpenOptions, zoom: string): { rendererName: string | null; centerView: boolean } {
  const rep = repOfRendererType(options.renderer.rendererType)
  const rendererName = options.renderer.presetName ? OWNED : rep !== null ? `${OWNED}${rep}` : null
  return { rendererName, centerView: zoom.trim() !== '0' }
}

/** Where a loaded object came from: a file or a URL, and the reader. */
export type ModelSource = { path: string; url?: undefined; reader: string } | { url: string; path?: undefined; reader: string }

/** Sources by scene and object name. */
const sources = new Map<string, ModelSource>()

/** Remember where the object `name` was loaded from. */
export function noteSource(sceneId: number, name: string, source: ModelSource): void {
  sources.set(`${sceneId}/${name}`, source)
}

/** The readers that read every model (`loadModel`). */
const MODEL_READERS = new Set(['pdb', 'mmcif'])

/** A model as the `get_models` op lists it. */
interface Model {
  model: number
  chains: string[]
  names: string[]
}

/**
 * Read every model of `source` and make an object of each, named by `nameOf`
 * (1 for the first model), drawn as a load draws a molecule.
 *
 * @returns how many objects were made
 */
export async function loadModelsAsObjects(
  ctx: WorkerContext,
  cc: CmdContext,
  source: ModelSource,
  baseName: string,
  nameOf: (index: number) => string,
  zoom: string,
  first = 1,
  last = -1,
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  if (!MODEL_READERS.has(source.reader)) {
    return { ok: false, error: `Error: the models of a ${source.reader} file cannot be read (PDB and mmCIF only)` }
  }
  const temp = `${baseName}__models`
  const rend = consoleRendererArgs(buildHeadlessFileOpenOptions(ctx, {
    readerName: source.reader,
    objectName: temp,
    rendererType: null,
    selection: null,
  }), zoom)
  const common = { name: temp, rendererType: null, selection: null, preset: null, loadModel: true, ...rend }
  const loaded = source.url !== undefined
    ? await runOp(ctx, cc, 'fetch_url', { url: source.url, reader: source.reader, gzip: null, ...common })
    : await runOp(ctx, cc, source.reader === 'pdb' ? 'load_pdb' : 'load_mmcif', {
        path: source.path, mapCenterPolicy: null, loadAnisou: null, loadAltConf: null, build2ndry: null, autoTopology: null,
        ...(source.reader === 'pdb' ? { loadSegid: null } : {}),
        ...common,
      })
  if (!loaded.ok) return loaded
  const all = molecules(ctx, cc.sceneId, temp).at(-1)
  if (!all) return { ok: false, error: `Error: could not read the models of ${baseName}` }

  try {
    const listed = await runOp(ctx, cc, 'get_models', { objId: all.uid })
    if (!listed.ok) return listed
    const models = (listed.data as { models: Model[] }).models
    const end = last < 0 || last > models.length ? models.length : last
    let count = 0
    for (let i = Math.max(first, 1); i <= end; i++) {
      const model = models[i - 1]
      const name = nameOf(i)
      // PyMOL replaces an object of the same name.
      for (const old of resolveObjects(ctx, cc.sceneId, name).filter((o) => o.name === name)) {
        await runOp(ctx, cc, 'delete_node', { nodeId: old.uid, nodeType: 'object' })
      }
      const copy = await duplicateObject(ctx, cc, all, name)
      if (!copy) return { ok: false, error: `Error: could not make "${name}"` }
      if (models.length > 1) {
        const own = model.chains.map((c) => `chain ${c}`).join(' or ')
        const cut = await runOp(ctx, cc, 'delete_atoms', { objId: copy.uid, selection: `not (${own})` })
        if (!cut.ok) return { ok: false, error: `Error: could not cut "${name}" down to its model` }
      }
      for (const [k, chain] of model.chains.entries()) {
        if (chain === model.names[k]) continue
        await runOp(ctx, cc, 'rename_chain', { objId: copy.uid, selection: `chain ${chain}`, chain: model.names[k] })
      }
      // The atom colour table is made now, from the chains as named back.
      await adoptPresetRenderers(ctx, cc, name)
      await applyRememberedToObject(ctx, cc, name)
      count++
    }
    return { ok: true, count }
  } finally {
    await runOp(ctx, cc, 'delete_node', { nodeId: all.uid, nodeType: 'object' })
  }
}

/** A state number as PyMOL writes it in the objects' names (`%04d`). */
export function stateNumber(n: number): string {
  return String(n).padStart(4, '0')
}

/**
 * `split_states object [, first [, last [, prefix]]]`: an object per model,
 * named `<object>_0001` (or `<prefix>0001`), the object kept.
 */
const splitStates: PymCommand = {
  name: 'split_states',
  params: [
    { name: 'object' },
    { name: 'first', default: '1' },
    { name: 'last', default: '-1' },
    { name: 'prefix', default: '' },
    { name: 'quiet', default: '1' },
  ],
  mode: 'legacy',
  mutates: true,
  summary: 'Make an object of each model (state) of a multi-model structure.',
  completions: [{ source: 'objects', description: 'object', suffix: ', ' }],
  async run(ctx, args, cc) {
    const objs = molecules(ctx, cc.sceneId, args.object.trim())
    if (objs.length !== 1) return { ok: false, error: `Error: split_states: "${args.object.trim()}" is not one molecule` }
    const obj = objs[0]
    const source = sources.get(`${cc.sceneId}/${obj.name}`)
    if (!source) {
      return { ok: false, error: `Error: split_states: where "${obj.name}" was read from is not known (load or fetch it in this console)` }
    }
    const first = Number(args.first)
    const last = Number(args.last)
    if (!Number.isInteger(first) || !Number.isInteger(last)) return { ok: false, error: 'Error: split_states: first and last are state numbers' }
    const prefix = args.prefix.trim() !== '' ? args.prefix.trim() : `${obj.name}_`
    const made = await loadModelsAsObjects(ctx, cc, source, obj.name, (i) => `${prefix}${stateNumber(i)}`, '0', first, last)
    if (!made.ok) return made
    cc.print(` split_states: ${made.count} object${made.count === 1 ? '' : 's'} made.`)
    return { ok: true }
  },
}

export const STATE_COMMANDS: PymCommand[] = [splitStates]

/** For a load or fetch with `multiplex=1`: an object per model and none of the whole. */
export async function loadMultiplexed(
  ctx: WorkerContext,
  cc: CmdContext,
  source: ModelSource,
  objectName: string,
  zoom: string,
): Promise<CmdOutcome> {
  const made = await loadModelsAsObjects(ctx, cc, source, objectName, (i) => `${objectName}_${stateNumber(i)}`, zoom)
  if (!made.ok) return made
  cc.print(` load: ${made.count} state${made.count === 1 ? '' : 's'} of "${objectName}" loaded as objects.`)
  return { ok: true }
}
