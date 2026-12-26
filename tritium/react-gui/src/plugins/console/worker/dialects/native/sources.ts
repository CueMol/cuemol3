/**
 * @file plugins/console/worker/dialects/native/sources.ts
 * @description What Tab offers for an argument of a native command: the
 * names in the scene (objects, renderers, colours, cameras, ...) and the
 * levels of a property path, read fresh on every Tab.
 */

import {
  getSelDefs,
  getNewRendererOptions,
  getRendererChangeTypes,
  getCompatibleRendererNames,
  getGenericProps,
  getSceneOrNull,
} from '@renderer/worker/server/plugin-api/scene'
import { unquoteArg, openTarget, readerTarget, OP_GROUPS, expandPropPath, isObjectOfClass, isWildcardRef, nodePath, recordedPath, resolvePropPath, resolveRef, resolveRefs, sceneNodes, VIEW_PREFIX } from '@renderer/worker/server/plugin-api/catalog'
import type { RefKind, PropTarget } from '@renderer/worker/server/plugin-api/catalog'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { refWord, resolvePath, splitPathWords } from '../../runtime/paths'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'
import type { CompletionItem, SourceContext } from '../../runtime/types'
import { SYNTAX_TOPIC, nativeCommands } from './commands'

/** The names of the open scenes, for the scene commands. */
function sceneNames(ctx: WorkerContext): string[] {
  const out: string[] = []
  for (const uid of ctx.sceMgr.getSceneUIDList().split(',')) {
    const scene = uid.trim() === '' ? null : getSceneOrNull(ctx, Number(uid))
    if (scene?.name) out.push(scene.name)
  }
  return [...new Set(out)]
}

/** Colour names the scene and the application define. */
function colorNames(ctx: WorkerContext, sceneId: number): string[] {
  const out: string[] = []
  for (const scope of [0, sceneId]) {
    try {
      out.push(...(JSON.parse(ctx.styleMgr.getColorDefsJSON(scope)) as string[]))
    } catch {
      // A scope with no definitions; nothing to add.
    }
  }
  return [...new Set(out)]
}

/**
 * The value typed for parameter `name`, unquoted; '' when it was not typed.
 * A list argument (a node, a file) of one word reads as that word, escapes
 * removed.
 */
function boundValue(sc: SourceContext, name: string): string {
  if (name === '') return ''
  const raw = sc.bound[name] ?? ''
  const words = splitPathWords(raw)
  return words.length === 1 ? words[0].value : unquoteArg(raw)
}

/**
 * The writable properties of the node typed for parameter `nodeParam`, or of
 * the scene when that argument is not typed yet (`set` puts the node last).
 */
function propEntries(ctx: WorkerContext, sc: SourceContext, nodeParam: string): GenericPropEntry[] {
  const nodeText = boundValue(sc, nodeParam)
  let target = { nodeId: sc.sceneId, nodeType: 'scene' as 'scene' | 'object' | 'renderer' }
  if (nodeText !== '') {
    const ref = resolveRef(ctx, sc.sceneId, nodeText, 'node')
    if (!ref.ok) return []
    target = { nodeId: ref.node.id, nodeType: ref.node.type === 'object' ? 'object' : 'renderer' }
  }
  const props = getGenericProps(ctx, { sceneId: sc.sceneId, ...target })
  return props.ok ? props.entries.filter((e) => !e.isContainer && !e.readonly) : []
}

/** The writable properties of one node, by uid and kind. */
function writableProps(
  ctx: WorkerContext,
  sceneId: number,
  nodeId: number,
  nodeType: PropTarget['nodeType'],
): GenericPropEntry[] {
  const props = getGenericProps(ctx, { sceneId, nodeId, nodeType })
  return props.ok ? props.entries.filter((e) => !e.isContainer && !e.readonly) : []
}

/**
 * The level of a property path the pattern is at. At the top: the scene's
 * properties, `view.` for the view's, and each object twice -- `obj.` for its own properties and
 * `obj/` for its renderers. After `obj/`: its renderers as `obj/rend.`. After
 * a node and a dot: that node's properties. A node is offered ending in its
 * separator so Tab can be pressed again to go down.
 */
function propPathCandidates(ctx: WorkerContext, sc: SourceContext): (string | CompletionItem)[] {
  const nodes = sceneNodes(ctx, sc.sceneId)
  // A node goes on: its properties follow the separator.
  const goesOn = (text: string): CompletionItem => ({ text, then: 'continue' })
  const slash = sc.pattern.indexOf('/')
  if (slash >= 0 && sc.pattern.indexOf('.', slash) < 0) {
    const objName = sc.pattern.slice(0, slash)
    return nodes
      .filter((n) => n.type !== 'object' && n.objName === objName && n.name !== '')
      .map((n) => goesOn(`${objName}/${n.name}.`))
  }
  const target = resolvePropPath(ctx, sc.sceneId, sc.pattern === '' ? '_' : sc.pattern, sc.viewId)
  if (!target.ok) return []
  const typedProp = sc.pattern === '' ? '' : target.prop
  const prefix = sc.pattern.slice(0, sc.pattern.length - typedProp.length)
  const out: (string | CompletionItem)[] = writableProps(ctx, sc.sceneId, target.nodeId, target.nodeType).map((e) => `${prefix}${e.key}`)
  if (target.nodeType === 'scene') {
    out.push(goesOn(`${VIEW_PREFIX}.`))
    for (const n of nodes) {
      if (n.type !== 'object' || n.name === '') continue
      out.push(goesOn(`${n.name}.`))
      if (nodes.some((r) => r.type !== 'object' && r.objName === n.name)) out.push(goesOn(`${n.name}/`))
    }
  }
  return out
}

/** The candidates for one source id, read fresh on every Tab. */
export function candidates(id: string, ctx: WorkerContext, sc: SourceContext): (string | CompletionItem)[] | null {
  if (id === 'commands') return nativeCommands().map((c) => c.name)
  if (id === 'helpTopics') return [...Object.keys(OP_GROUPS), SYNTAX_TOPIC, ...nativeCommands().map((c) => c.name)]
  if (id === 'none') return []
  if (id === 'scenes') return sceneNames(ctx)
  if (id.startsWith('enum:')) return id.slice('enum:'.length).split('|')

  const hasScene = sc.sceneId > 0 && getSceneOrNull(ctx, sc.sceneId) !== null
  if (!hasScene) return id === 'colors' ? colorNames(ctx, 0) : []
  const nodes = sceneNodes(ctx, sc.sceneId)
  if (id.startsWith('objects:')) {
    const objClass = id.slice('objects:'.length)
    return nodes.filter((n) => n.type === 'object' && n.name !== '' && isObjectOfClass(ctx, sc.sceneId, n.id, objClass)).map(nodePath)
  }
  switch (id) {
    case 'objects':
      return nodes.filter((n) => n.type === 'object' && n.name !== '').map(nodePath)
    case 'renderers':
      return nodes.filter((n) => n.type !== 'object').map(nodePath)
    case 'nodes':
      return nodes.filter((n) => n.name !== '').map(nodePath)
    case 'selections':
    {
      // The scene's own names and the application's (protein, ligand, ...).
      const defs = getSelDefs(ctx, { sceneId: sc.sceneId })
      return [...new Set([...defs.scene, ...defs.global])]
    }
    case 'colors':
      return colorNames(ctx, sc.sceneId)
    default:
      break
  }
  if (id === 'propPath') return propPathCandidates(ctx, sc)
  if (id.startsWith('pathValues:')) {
    const path = boundValue(sc, id.slice('pathValues:'.length))
    const target = resolvePropPath(ctx, sc.sceneId, path, sc.viewId)
    if (!target.ok) return []
    const entry = writableProps(ctx, sc.sceneId, target.nodeId, target.nodeType).find((e) => e.key === target.prop)
    if (!entry) return []
    if (entry.enumdef && entry.enumdef.length > 0) return [...entry.enumdef]
    return entry.type === 'boolean' ? ['true', 'false'] : []
  }
  if (id.startsWith('props:')) {
    return propEntries(ctx, sc, id.slice('props:'.length)).map((e) => e.key)
  }
  if (id.startsWith('propValues:')) {
    // The values a property takes, where they are a closed set: an enum's
    // choices, or on/off. Anything open (a number, a name) has nothing to offer.
    const [propParam, nodeParam] = id.slice('propValues:'.length).split(':')
    const name = boundValue(sc, propParam)
    const entry = propEntries(ctx, sc, nodeParam).find((e) => e.key === name)
    if (!entry) return []
    if (entry.enumdef && entry.enumdef.length > 0) return [...entry.enumdef]
    return entry.type === 'boolean' ? ['true', 'false'] : []
  }
  if (id.startsWith('rendererChangeTypes:')) {
    const rendText = boundValue(sc, id.slice('rendererChangeTypes:'.length))
    const ref = resolveRef(ctx, sc.sceneId, rendText, 'renderer')
    return ref.ok ? getRendererChangeTypes(ctx, { sceneId: sc.sceneId, rendId: ref.node.id }).typeNames : []
  }
  if (id.startsWith('fileRendererTypes:')) {
    // What the reader of the file typed earlier makes, and what that can
    // show: the reader picked as the load will pick it -- the op's own
    // reader for a format's load op (`fileRendererTypes:<param>:<reader>`),
    // never one sniffed from the file.
    const [param, reader] = id.slice('fileRendererTypes:'.length).split(':')
    const file = boundValue(sc, param)
    if (file === '') return []
    const filePath = resolvePath(sc.cwd, file)
    const target = reader ? readerTarget(ctx, filePath, reader) : openTarget(ctx, filePath)
    if ('error' in target || target.scene) return []
    return getCompatibleRendererNames(ctx, { filePath: target.filePath, readerName: target.readerName }).types
  }
  if (id === 'molCoordRendererTypes') {
    // A downloaded structure (fetch): a MolCoord object, whichever format.
    return getCompatibleRendererNames(ctx, { filePath: 'structure.pdb', readerName: 'pdb' }).types
  }
  if (id.startsWith('rendererTypes:')) {
    // The types an object can be drawn as depend on the object, so they are
    // read from the object argument typed before this one.
    const objText = boundValue(sc, id.slice('rendererTypes:'.length))
    if (!objText) return []
    const ref = resolveRef(ctx, sc.sceneId, objText, 'object')
    if (!ref.ok) return []
    const opts = getNewRendererOptions(ctx, {
      sceneId: sc.sceneId,
      sourceNodeId: ref.node.id,
      sourceNodeType: 'object',
    })
    return opts.ok ? opts.rendererTypes : []
  }
  return null
}

/** What a node source names, for expanding a pattern typed in it. */
function refKindOf(id: string): { kind: RefKind; objClass?: string } | null {
  if (id === 'objects') return { kind: 'object' }
  if (id.startsWith('objects:')) return { kind: 'object', objClass: id.slice('objects:'.length) }
  if (id === 'renderers') return { kind: 'renderer' }
  if (id === 'nodes') return { kind: 'node' }
  return null
}

/**
 * A node or property-path pattern expanded for Tab: every node it names, each
 * by the path that finds it again (`recordedPath`), so the line runs the same
 * when it is read back.
 */
export function expand(id: string, ctx: WorkerContext, sc: SourceContext): string[] | null {
  if (id === 'propPath') {
    const ex = expandPropPath(ctx, sc.sceneId, sc.pattern)
    if (ex === null) return null
    return ex.ok ? ex.targets.map((t) => refWord(t.path)) : []
  }
  const ref = refKindOf(id)
  if (!ref || !isWildcardRef(sc.pattern)) return null
  const res = resolveRefs(ctx, sc.sceneId, sc.pattern, ref.kind, ref.objClass)
  if (!res.ok) return []
  const nodes = sceneNodes(ctx, sc.sceneId)
  return res.nodes.map((n) => {
    const path = recordedPath(nodes, n.id) ?? `#${n.id}`
    // An unnamed renderer reads better by its type (`1crn/@*selection`, not
    // `1crn/`); the path stays unique, the type being added to a unique one.
    return refWord(n.name === '' && n.typeName && !path.includes('@') ? `${path}@${n.typeName}` : path)
  })
}
