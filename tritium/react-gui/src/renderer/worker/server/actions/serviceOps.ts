/**
 * @file worker/server/actions/serviceOps.ts
 * @description What a GUI service did, said as the native op that does the
 * same, for the action log.
 *
 * The GUI does not run ops: a dialog or the inspector calls a worker service
 * directly, and so does the PyMOL dialect. A service that has an op
 * equivalent records that op here, from inside its own transaction, so the
 * row of its edit can be written out and run again. A service that does not
 * leaves its row with only its undo label.
 *
 * Nothing is recorded while an op is running (`insideOp`): an op calls these
 * same services, and the op is what gets recorded.
 *
 * This module does not import the op catalogue (the catalogue imports the
 * services that import this), so each record names the node arguments it
 * carries itself.
 */

import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { OpArgsMap, OpName } from '@renderer/worker/server/catalog/opArgs'
import type { SceneNodeEntry } from '@renderer/worker/server/catalog/refs'
import { recordedPath, recordedPaths, recordedPropPath, sceneNodes } from '@renderer/worker/server/catalog/refs'
import type { FileOpenOptions, FormatOptions, MapCenterPolicy, RendererOptions } from '@renderer/worker/shared/fileOpenTypes'
import { defaultRendererName, type RendNameScope } from '@renderer/worker/server/services/rend/defaultRendererName'
import { insideOp, noteEntry, txnOpen } from './actionLog'

/** The node kinds the property ops address (a group is a renderer to them). */
type PropNodeType = 'scene' | 'view' | 'object' | 'renderer' | 'rendGroup'

/** Whether a service on this scene should record what it does now. */
function recording(sceneId: number): boolean {
  return txnOpen(sceneId) && !insideOp(sceneId)
}

function nodesOf(ctx: WorkerContext, sceneId: number): SceneNodeEntry[] {
  try {
    return sceneNodes(ctx, sceneId)
  } catch {
    return []
  }
}

/** A node's path as a recorded op names it (`recordedPath`), or null when there is no such node. */
export function recordedNodePath(ctx: WorkerContext, sceneId: number, id: number): string | null {
  return recordedPath(nodesOf(ctx, sceneId), id)
}

/**
 * The most an op's arguments may take in the log (as JSON). Larger ones
 * (a pasted object's XML, with its coordinates) would make a qax file of
 * megabytes; the op is replaced by a note saying it was not kept.
 */
export const MAX_RECORDED_ARGS_BYTES = 64 * 1024

/** `1.8 MB` / `70 KB`. */
function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`
}

/**
 * Add one op to the scene's open transaction, or the note standing for it
 * when its arguments are over the limit.
 *
 * @param refs - the node paths kept with the op; only read when it is kept.
 */
export function noteOp(
  sceneId: number,
  op: string,
  args: Record<string, unknown>,
  refs: () => Record<string, string>,
): void {
  const bytes = JSON.stringify(args).length
  if (bytes > MAX_RECORDED_ARGS_BYTES) {
    noteEntry(sceneId, {
      kind: 'note',
      text: `not recorded: ${op} (${sizeText(bytes)}, over the ${sizeText(MAX_RECORDED_ARGS_BYTES)} limit)`,
      dropped: { op, bytes },
    })
    return
  }
  noteEntry(sceneId, { kind: 'op', op, args, refs: refs() })
}

/**
 * Record one op with the given typed arguments.
 *
 * @param refParams - the arguments that are node uids (or lists of them),
 *   whose current paths are kept with the record.
 */
export function recordOp<K extends OpName>(
  ctx: WorkerContext,
  sceneId: number,
  op: K,
  args: OpArgsMap[K],
  refParams: readonly (keyof OpArgsMap[K] & string)[] = [],
): void {
  if (!recording(sceneId)) return
  noteOp(sceneId, op, args, () => argRefs(ctx, sceneId, args, refParams))
}

/** The current paths of the node arguments `refParams` names. */
function argRefs<A extends object>(
  ctx: WorkerContext,
  sceneId: number,
  args: A,
  refParams: readonly (keyof A & string)[],
): Record<string, string> {
  const refs: Record<string, string> = {}
  if (refParams.length > 0) {
    const nodes = nodesOf(ctx, sceneId)
    for (const name of refParams) {
      const id = args[name]
      if (Array.isArray(id)) {
        refs[name] = recordedPaths(nodes, id as number[])
        continue
      }
      if (typeof id !== 'number') continue
      const path = recordedPath(nodes, id)
      if (path !== null) refs[name] = path
    }
  }
  return refs
}

/** A property value as the text the property ops take. */
function valueText(value: unknown): string {
  return typeof value === 'string' ? value : String(value ?? '')
}


function isPropNode(t: string): t is PropNodeType {
  return PROP_NODE_TYPES.has(t)
}

const PROP_NODE_TYPES: ReadonlySet<string> = new Set<PropNodeType>(['scene', 'view', 'object', 'renderer', 'rendGroup'])

/** One property write or reset, from the generic property services. */
export function recordPropWrite(
  ctx: WorkerContext,
  sceneId: number,
  w: { nodeType: string; nodeId: number; propName: string; op: 'set' | 'reset'; value?: unknown },
): void {
  const { nodeType } = w
  if (!recording(sceneId) || !isPropNode(nodeType)) return
  if (w.op === 'reset') {
    recordOp(ctx, sceneId, 'reset_prop', { path: recordedPropPath(ctx, sceneId, nodeType, w.nodeId, w.propName) })
    return
  }
  const own = nodeType === 'scene' || nodeType === 'view'
  recordOp(
    ctx,
    sceneId,
    'set_node_prop',
    {
      nodeType: nodeType === 'rendGroup' ? 'renderer' : nodeType,
      nodeId: own ? null : w.nodeId,
      prop: w.propName,
      value: valueText(w.value),
    },
    ['nodeId'],
  )
}

/** The tree node kinds the delete and rename ops take. */
type TreeNodeType = 'object' | 'renderer' | 'rendGroup'

function isTreeNode(t: string): t is TreeNodeType {
  return t === 'object' || t === 'renderer' || t === 'rendGroup'
}

/** A scene-tree delete. Style nodes have no op. Call before the node goes. */
export function recordDeleteNode(ctx: WorkerContext, sceneId: number, nodeType: string, nodeId: number): void {
  if (!isTreeNode(nodeType)) return
  recordOp(ctx, sceneId, 'delete_node', { nodeId, nodeType }, ['nodeId'])
}

/** A scene-tree rename. Call before the name changes. */
export function recordRenameNode(ctx: WorkerContext, sceneId: number, nodeType: string, nodeId: number, name: string): void {
  if (nodeType === 'scene') {
    recordOp(ctx, sceneId, 'set_node_prop', { nodeType: 'scene', nodeId: null, prop: 'name', value: name }, ['nodeId'])
    return
  }
  if (!isTreeNode(nodeType)) return
  recordOp(ctx, sceneId, 'rename_node', { nodeId, nodeType, name }, ['nodeId'])
}

/** The parts of the renderer dialog's options an op can carry. */
interface RendererChoice {
  rendererType: string
  rendererName: string
  selectionEnabled: boolean
  selection: string
  centerView?: boolean
  presetName?: string
}

/**
 * A new renderer from the New Renderer dialog: `create_renderer`, or
 * `create_preset_renderer` for a preset (a group of renderers a style makes).
 */
export function recordCreateRenderer(
  ctx: WorkerContext,
  sceneId: number,
  objId: number,
  opts: RendererChoice,
  created: { rendId: number; groupName?: string; mapCenterPolicy?: MapCenterPolicy },
): void {
  const centerView = opts.centerView === true ? true : null
  if (opts.presetName) {
    recordOp(ctx, sceneId, 'create_preset_renderer', { objId, preset: opts.presetName, name: opts.rendererName, centerView }, ['objId'])
    return
  }
  recordOp(
    ctx,
    sceneId,
    'create_renderer',
    {
      objId,
      rendererType: opts.rendererType,
      name: opts.rendererName || null,
      selection: opts.selectionEnabled ? opts.selection : null,
      centerView,
      // Written only when the map center policy was applied, so replay
      // applies it again; molecules record as before.
      ...(created.mapCenterPolicy ? { mapCenterPolicy: created.mapCenterPolicy } : {}),
    },
    ['objId'],
  )
  if (created.groupName) {
    recordPropWrite(ctx, sceneId, { nodeType: 'renderer', nodeId: created.rendId, propName: 'group', op: 'set', value: created.groupName })
  }
}

/** A renderer redrawn as another type. Call before the old one goes. */
export function recordChangeRendererType(ctx: WorkerContext, sceneId: number, rendId: number, rendererType: string): void {
  recordOp(ctx, sceneId, 'set_renderer_type', { rendId, rendererType }, ['rendId'])
}

/** A value the dialog may leave empty, as the op's null. */
function orNull(text: string): string | null {
  return text !== '' ? text : null
}

type LoadOp = 'load_pdb' | 'load_mmcif' | 'load_mtz' | 'load_ccp4' | 'load_msms' | 'load_psf' | 'load_amber' | 'load_file'

/** A load op with the arguments that are its format's own. */
type FormatLoad = { [K in LoadOp]: [K, Omit<OpArgsMap[K], 'path'>] }[LoadOp]

/** The format load op that reads a file with these options, and those options as its arguments. */
export function formatLoad(format: FormatOptions): FormatLoad {
  switch (format.kind) {
    case 'pdb':
      return ['load_pdb', { ...format.options }]
    case 'mmcif': {
      // The mmCIF reader has no segment ids, so load_mmcif takes none.
      const { loadSegid: _segid, ...options } = format.options
      return ['load_mmcif', options]
    }
    case 'mtz': {
      const o = format.options
      return ['load_mtz', {
        columnF: orNull(o.columnF),
        // An empty column turns the column off, as the dialog's checkbox does.
        columnPhi: o.phaseEnabled ? o.columnPhi : '',
        columnWeight: o.weightEnabled ? o.columnW : '',
        resolutionLimit: o.resolutionLimit,
        gridSpacing: o.gridSpacing,
      }]
    }
    case 'ccp4map': {
      const o = format.options
      return ['load_ccp4', {
        normalize: o.normalize,
        truncateMin: o.truncateMinEnabled ? o.truncateMin : null,
        truncateMax: o.truncateMaxEnabled ? o.truncateMax : null,
        mapType: o.mapType,
        subsample: o.subsample,
      }]
    }
    case 'msms':
      return ['load_msms', { vertFile: orNull(format.options.vertFilePath) }]
    case 'psf':
      return ['load_psf', { coordFile: orNull(format.options.coordFilePath) }]
    case 'amberprm':
      return ['load_amber', { coordFile: orNull(format.options.coordFilePath) }]
    default:
      return ['load_file', {}]
  }
}

/**
 * The renderer name a load records: null when it is the name the op would
 * give anyway (so a replay renumbers it the same way), else the name the user
 * chose -- for a preset group too, whose children are named after it. Call
 * before the renderer exists, or it takes its own name and the default moves
 * on to the next number.
 */
export function recordedRendererName(
  ctx: WorkerContext,
  sceneId: number,
  r: Pick<RendererOptions, 'rendererName' | 'rendererType' | 'presetName'>,
): string | null {
  if (!r.rendererName) return null
  const scene = ctx.sceMgr.getScene(sceneId) as RendNameScope | null
  if (scene && r.rendererName === defaultRendererName(scene, r)) return null
  return r.rendererName
}

/**
 * A file opened from the File Open dialog: the format's own load op with
 * the options the dialog read it with, and the renderer it is first drawn with.
 *
 * @param readerName - the reader the user chose, when they chose one; a
 *   `load_file` keeps it so the replay does not pick another by extension.
 *   The format ops name their reader themselves.
 */
export function recordLoadFile(
  ctx: WorkerContext,
  sceneId: number,
  filePath: string,
  options: FileOpenOptions,
  readerName?: string,
): void {
  const r = options.renderer
  const [op, formatArgs] = formatLoad(options.format)
  if (op === 'load_file' && readerName !== undefined) formatArgs.reader = readerName
  recordOp(ctx, sceneId, op, {
    path: filePath,
    rendererType: r.presetName ? null : r.rendererType || null,
    selection: r.selectionEnabled ? r.selection : null,
    name: r.objectName || null,
    rendererName: recordedRendererName(ctx, sceneId, r),
    preset: r.presetName ? r.presetName : null,
    // The ops' defaults: the view centres on it, and a map follows its kind.
    centerView: r.centerView ? null : false,
    mapCenterPolicy: r.mapCenterPolicy !== 'auto' ? r.mapCenterPolicy : null,
    ...formatArgs,
  })
}
