/**
 * @file worker/shared/calls/style.ts
 * @description ServiceMap slice: style sets: create, destroy, load/save, edit contents.
 *
 * One row per registered worker service.
 */

import type {
  LoadStyleSetFromFileArgs,
  LoadStyleSetFromFileResult,
  SaveStyleSetToCurrentSrcArgs,
  SaveStyleSetToCurrentSrcResult,
  SaveStyleSetToFileArgs,
  SaveStyleSetToFileResult,
} from '@renderer/worker/server/services/style/styleFile'
import type {
  CreateStyleSetArgs,
  CreateStyleSetResult,
  DestroyStyleSetArgs,
  DestroyStyleSetResult,
  ToggleStyleSetReadOnlyArgs,
  ToggleStyleSetReadOnlyResult,
} from '@renderer/worker/server/services/style/styleOps'
import type {
  GetStyleSetContentsArgs,
  GetStyleSetContentsResult,
  RemoveStyleSetKeyArgs,
  SetStyleSetColorArgs,
  SetStyleSetSelectionArgs,
  StyleSetEditResult,
} from '@renderer/worker/server/services/style/styleSetEdit'
import type {
  ListStyleSetsArgs,
  ListStyleSetsResult,
} from '@renderer/worker/server/services/style/styleSetList'

export interface StyleCalls {
  listStyleSets:              { args: ListStyleSetsArgs; result: ListStyleSetsResult }
  createStyleSet:             { args: CreateStyleSetArgs; result: CreateStyleSetResult }
  destroyStyleSet:            { args: DestroyStyleSetArgs; result: DestroyStyleSetResult }
  toggleStyleSetReadOnly:     { args: ToggleStyleSetReadOnlyArgs; result: ToggleStyleSetReadOnlyResult }
  loadStyleSetFromFile:       { args: LoadStyleSetFromFileArgs; result: LoadStyleSetFromFileResult }
  saveStyleSetToFile:         { args: SaveStyleSetToFileArgs; result: SaveStyleSetToFileResult }
  saveStyleSetToCurrentSrc:   { args: SaveStyleSetToCurrentSrcArgs; result: SaveStyleSetToCurrentSrcResult }
  getStyleSetContents:        { args: GetStyleSetContentsArgs; result: GetStyleSetContentsResult }
  setStyleSetColor:           { args: SetStyleSetColorArgs; result: StyleSetEditResult }
  removeStyleSetColor:        { args: RemoveStyleSetKeyArgs; result: StyleSetEditResult }
  setStyleSetSelection:       { args: SetStyleSetSelectionArgs; result: StyleSetEditResult }
  removeStyleSetSelection:    { args: RemoveStyleSetKeyArgs; result: StyleSetEditResult }
  removeStyleSetStyle:        { args: RemoveStyleSetKeyArgs; result: StyleSetEditResult }
}
