/**
 * @file worker/server/catalog/ops/exportOps.ts
 * @description Re-centring a map and exporting the scene in other formats, as ops
 * (`editOps.ts` lists them in `EDIT_OPS`).
 *
 * Each runs the service its dialog, context menu or panel commits through,
 * so a command leaves the same undo steps as the GUI.
 * Lists are numbered from 1, as the console's other lists are.
 */

import { exportScene, getSceneExportInfo } from '@renderer/worker/server/services/scene/exportImage'
import { redrawMapCenter, showFullMapRegion } from '@renderer/worker/server/services/map/props'
import { MAP_RENDERER_TYPES } from '@renderer/worker/server/services/map/types'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import { normalizeServiceResult } from '@renderer/worker/shared/serviceResult'
import { withReason } from '../errors'
import { defineOp } from '../op'
import type { OpOutcome } from '../op'
import { boolean, enumOf, integer, optional, path, rendererId } from '../params'
import { outputPath } from '../outputFile'

// --- Maps and export ---

export const recenterMap = defineOp({
  name: 'recenter_map',
  description: 'Redraw a density map\'s contour around the centre of the view (Re-centre in the map pane).',
  params: { rendId: rendererId('Uid of the map renderer.') },
  mutates: true,
  expose: { tool: 'map', console: true },
  group: 'maps',
  format: () => [],
  run(ctx, args, oc) {
    const rend = getSceneOrNull(ctx, oc.sceneId)?.getRenderer(args.rendId) as { type_name?: string } | null
    let typeName = ''
    try { typeName = rend?.type_name ?? '' } catch { /* not a renderer we can read */ }
    if (!MAP_RENDERER_TYPES.has(typeName)) {
      return { ok: false, error: 'That is not a map renderer (contour or isosurf).' }
    }
    return normalizeServiceResult(redrawMapCenter(ctx, { sceneId: oc.sceneId, rendId: args.rendId, viewId: oc.viewId }))
  },
})

export const showFullMap = defineOp({
  name: 'show_full_map',
  description:
    'Show the whole of a density map (Full in the map pane): draw its full region, drop the limit to ' +
    'nearby atoms, and fit the view to the map\'s whole box.',
  params: { rendId: rendererId('Uid of the map renderer, from list_map_contours.') },
  mutates: true,
  expose: { tool: 'map', console: true },
  group: 'maps',
  format: () => [],
  run(ctx, args, oc) {
    return normalizeServiceResult(showFullMapRegion(ctx, { sceneId: oc.sceneId, rendId: args.rendId, viewId: oc.viewId }))
  },
})

const EXPORT_EXT = { png: '.png', pov: '.pov', stl: '.stl', mqo: '.mqo' } as const

export const exportSceneOp = defineOp({
  name: 'export_scene',
  description:
    'Export the view or the scene to a file (File > Export): png (with transparency and a DPI ' +
    'if asked), pov (POV-Ray scene), stl or mqo (3D models).',
  params: {
    path: path('The file to write.'),
    format: optional(enumOf(['png', 'pov', 'stl', 'mqo'], 'Null takes it from the file extension, else png.')),
    width: optional(integer('Width in pixels. Null uses the view\'s size.')),
    height: optional(integer('Height in pixels. Null uses the view\'s size.')),
    transparent: optional(boolean('png: a transparent background. Null is false.')),
    dpi: optional(integer('png: the resolution written in the file. Null leaves it out.')),
    selection: optional(boolean('png: draw the selection highlight. Null is true, as the view shows it.')),
  },
  mutates: false,
  expose: { tool: 'files', console: true },
  group: 'files',
  async run(ctx, args, oc): Promise<OpOutcome> {
    const ext = args.path.trim().toLowerCase().match(/\.(png|pov|stl|mqo)$/)?.[1] as keyof typeof EXPORT_EXT | undefined
    const format = args.format ?? ext ?? 'png'
    const target = outputPath(oc, args.path, EXPORT_EXT[format])
    if ('error' in target) return { ok: false, error: target.error }
    const info = getSceneExportInfo(ctx, { sceneId: oc.sceneId, viewId: oc.viewId })
    if (!info.ok) return { ok: false, error: withReason('The view could not be read for export.', info) }
    const res = await exportScene(ctx, {
      sceneId: oc.sceneId,
      viewId: oc.viewId,
      filePath: target.path,
      exporterName: format,
      width: args.width ?? info.width,
      height: args.height ?? info.height,
      ...(args.transparent !== null ? { alpha: args.transparent } : {}),
      ...(args.dpi !== null ? { resoln: args.dpi } : {}),
      ...(args.selection !== null ? { showSel: args.selection } : {}),
    })
    return res.ok ? { ok: true, data: { path: target.path } } : { ok: false, error: withReason(`The ${format} file could not be written.`, res) }
  },
})
