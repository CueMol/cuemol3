/**
 * @file worker/shared/calls/sceneTree.ts
 * @description ServiceMap slice: the Explorer tree: visibility, rename, delete, reorder, clipboard.
 *
 * One row per registered worker service.
 */

import type {
  BulkDeleteArgs,
  BulkOpResult,
  BulkSetVisibleArgs,
} from '@renderer/worker/server/services/sceneTree/bulkSceneNodeOps'
import type {
  ReorderSceneNodeArgs,
  ReorderSceneNodeResult,
} from '@renderer/worker/server/services/sceneTree/reorderSceneNode'
import type {
  CopyNodeArgs,
  CopyNodeResult,
  CopyNodesArgs,
  CopyNodesResult,
  PasteNodeArgs,
  PasteNodeResult,
} from '@renderer/worker/server/services/clipboard/clipboard.service'
import type {
  DeleteNodeArgs,
  DeleteNodeResult,
  FocusOnNodeArgs,
  FocusOnNodeResult,
  FocusOnNodesArgs,
  FocusOnNodesResult,
  RenameNodeArgs,
  RenameNodeResult,
} from '@renderer/worker/server/services/sceneTree/sceneOps'
import type {
  GetSceneTreeArgs,
  GetSceneTreeResult,
  SetNodeUiCollapsedArgs,
  SetNodeUiCollapsedResult,
  SetNodeVisibleArgs,
  SetNodeVisibleResult,
} from '@renderer/worker/server/services/sceneTree/sceneTree'

export interface SceneTreeCalls {
  getSceneTree:               { args: GetSceneTreeArgs; result: GetSceneTreeResult }
  setNodeVisible:             { args: SetNodeVisibleArgs; result: SetNodeVisibleResult }
  setNodeUiCollapsed:         { args: SetNodeUiCollapsedArgs; result: SetNodeUiCollapsedResult }
  focusOnNode:                { args: FocusOnNodeArgs; result: FocusOnNodeResult }
  focusOnNodes:               { args: FocusOnNodesArgs; result: FocusOnNodesResult }
  deleteNode:                 { args: DeleteNodeArgs; result: DeleteNodeResult }
  renameNode:                 { args: RenameNodeArgs; result: RenameNodeResult }
  copyNode:                   { args: CopyNodeArgs; result: CopyNodeResult }
  copyNodes:                  { args: CopyNodesArgs; result: CopyNodesResult }
  pasteNode:                  { args: PasteNodeArgs; result: PasteNodeResult }
  reorderSceneNode:           { args: ReorderSceneNodeArgs; result: ReorderSceneNodeResult }
  bulkSetNodeVisible:         { args: BulkSetVisibleArgs; result: BulkOpResult }
  bulkDeleteNode:             { args: BulkDeleteArgs; result: BulkOpResult }
}
