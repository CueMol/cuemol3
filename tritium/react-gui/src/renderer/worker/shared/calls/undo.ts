/**
 * @file worker/shared/calls/undo.ts
 * @description ServiceMap slice: undo / redo of the active scene.
 *
 * One row per registered worker service.
 */

import type { Result } from '@renderer/worker/shared/result';
import type { RedoArgs } from '@renderer/worker/server/services/undo/redo'
import type { ClearUndoDataArgs, UndoArgs } from '@renderer/worker/server/services/undo/undo'
import type { GetUndoStateArgs, UndoState } from '@renderer/worker/server/services/undo/undoState'
import type { HistoryStepResult } from '@renderer/worker/server/services/undo/historyStep'

export interface UndoCalls {
  redo:                       { args: RedoArgs; result: HistoryStepResult }
  undo:                       { args: UndoArgs; result: HistoryStepResult }
  getUndoState:               { args: GetUndoStateArgs; result: UndoState }
  clearUndoData:              { args: ClearUndoDataArgs; result: Result }
}
