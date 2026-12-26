/**
 * @file worker/server/plugin-api/scene.ts
 * @description What a plugin's worker half may read: ids to wrappers, a
 * selection string to a selection, and the state of a scene as plain data.
 * Nothing here changes a scene, so a console dialect may use all of it.
 *
 * The four files of `plugin-api/` are the only core worker modules a plugin
 * may import (ESLint), besides `worker/shared/`. Everything they export runs
 * on any host of the engine, not only in the Web Worker.
 */

export { readMgrState } from '../services/anim/read'
export { getAnimMgrOrNull } from '../services/anim/resolve'
export { getColoringClassName, getObjectColoringClassName } from '../services/coloring/colorTargets'
export { getCompatibleRendererNames } from '../services/file/getCompatibleRendererNames'
export { buildHeadlessFileOpenOptions } from '../services/file/headlessOpen'
export { measureAtomCount } from '../services/helpers/atomintr'
export type { MeasureMode } from '../services/helpers/atomintr'
export { hasNoCoords } from '../services/helpers/hasNoCoords'
export { makeSel } from '../services/helpers/makeSel'
export { OBJREADER_CATEGORY, pickReaderName } from '../services/helpers/pickReaderName'
export { isHiddenObjReader } from '../services/helpers/readerFilter'
export { isInitialRendererType } from '../services/helpers/rendererFilter'
export { safeRead } from '../services/helpers/safeRead'
export { asMolCoord, asMolCoordOrNull, asMolRenderer, asMolSelection, asMolSelectionOrNull, asRenderer, asRendererOrNull } from '../services/helpers/wrapperCast'
export { getSceneOrNull, getViewSceneObjOrNull } from '../services/helpers/sceneResolver'
export { simplifySel } from '../services/helpers/simplifySel'
export { listMapRenderers } from '../services/map/renderers'
export { getMapRendererState } from '../services/map/state'
export type { MapRendererEntry } from '../services/map/types'
export { selectionAtomIds } from '../services/navi/atomLabels'
export { getGenericProps } from '../services/props/read'
export type { RendNameScope } from '../services/rend/defaultRendererName'
export { getNewRendererOptions } from '../services/rend/getNewRendererOptions'
export { getRendererChangeTypes } from '../services/rend/getRendererChangeTypes'
export { getSceneExportInfo } from '../services/scene/exportImage'
export { listSceneObjects } from '../services/scene/listSceneObjects'
export type { SceneObjectEntry } from '../services/scene/listSceneObjects'
export { getSceneTree } from '../services/sceneTree/sceneTree'
export { getMolChains } from '../services/select/getMolStructure'
export type { MolResidueEntry } from '../services/select/getMolStructure'
export { getSelDefs } from '../services/select/getSelDefs'
export { getSelHitCount } from '../services/select/getSelHitCount'
export { getStyleSetContents } from '../services/style/styleSetEdit'
export { fitDistanceForSlab, framingOf, principalAxes } from '../services/view/framing'
export type { AtomTarget, Framing } from '../services/view/framing'
export { matrixToQuat, quatAxisAngle, quatMul, quatToMatrix } from '../services/view/quat'
export type { Quat } from '../services/view/quat'
export type { WorkerContext } from '../types/WorkerContext'
