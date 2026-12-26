/**
 * @file worker/server/plugin-api/edit.ts
 * @description What a plugin service changes a scene with: the undo
 * transaction, the record of the action, renderer setup, and the reporting of
 * a long task. The console dialects may not import this; they write through
 * the ops in `catalog`.
 */

export { recordOp, recordedRendererName } from '../actions/serviceOps'
export { cancelStream } from '../services/helpers/streamFetchToReader'
export { baseName, reportTask, withoutTaskReport } from '../services/helpers/taskReport'
export { setupRenderer } from '../services/rend/setupRenderer'
export { focusAllViewsOnNode } from '../services/sceneTree/sceneOps'
export { redo } from '../services/undo/redo'
export { undo } from '../services/undo/undo'
export { withViewAnim } from '../services/view/viewAnim'
export { undoTxnResult, withUndoTxn } from '../services/withUndoTxn'
