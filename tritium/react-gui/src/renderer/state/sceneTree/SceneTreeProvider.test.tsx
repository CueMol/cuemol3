/**
 * @file state/sceneTree/SceneTreeProvider.test.tsx
 * @description What the scene-tree provider mounts.
 *
 * The command handlers need both the tree operations and the active scene
 * and so can only be mounted here. The state it publishes is a copy of
 * useSceneTree's, and the actions bundle (and its stable identity) is the
 * controller's, pinned in useSceneTreeController.test.tsx.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { mountTree } from '@renderer/__test__/helpers/testHarness'
import type { SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes'
import { SceneTreeProvider } from './SceneTreeProvider'

void React

const node = (partial: Partial<SceneTreeNode>): SceneTreeNode =>
  ({ children: [], ...partial }) as SceneTreeNode

const fake = vi.hoisted(() => ({ tree: null as unknown, selectedId: '' }))
const mounted = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }))

vi.mock('@renderer/hooks/cuemol/useCueMol', () => ({ useCueMol: () => ({ cm: null, cueMolReady: false }) }))
vi.mock('@renderer/state/workspace', () => ({
  useActiveScene: () => ({ activeSceneId: 1, activeMolViewId: 5, hasScene: true }),
}))
vi.mock('@renderer/features/scene/useSceneTree', () => ({
  useSceneTree: () => ({
    tree: fake.tree,
    selectedId: fake.selectedId,
    selectedIds: new Set(fake.selectedId ? [fake.selectedId] : []),
    selectedNode: null,
    selectedHasOps: { focus: true, delete: true, property: true, add: true },
    setSelectedId: vi.fn(), toggleInSelection: vi.fn(), selectRangeTo: vi.fn(), refetch: vi.fn(),
    setNodeUiCollapsed: vi.fn(), moveSceneNode: vi.fn(), focusNodes: vi.fn(),
    renameNode: vi.fn(),
  }),
}))
vi.mock('@renderer/features/scene/useSceneContextMenu', () => ({
  useSceneContextMenu: () => ({ openContextMenu: vi.fn() }),
}))
vi.mock('@renderer/utils/useClipboardScope', () => ({ useClipboardScope: () => undefined }))
vi.mock('@renderer/commands/CommandRegistry', () => ({ useCommands: () => ({ dispatch: vi.fn() }) }))
// The handlers themselves are covered by their own tests; here only that
// they are mounted, with the tree and the scene they need.
vi.mock('./commands', () => ({
  SceneTreeCommands: (props: Record<string, unknown>) => {
    mounted.props = props
    return null
  },
  useSceneNewFlows: () => ({ openNewRendererFlow: vi.fn() }),
}))

function mount() {
  return mountTree(<SceneTreeProvider><div /></SceneTreeProvider>)
}

beforeEach(() => {
  mounted.props = null
  fake.selectedId = ''
  fake.tree = node({
    id: 1, type: 'scene', name: 'S',
    children: [node({ id: 10, type: 'object', name: 'mol', children: [node({ id: 11, type: 'renderer', name: 'rib' })] })],
  })
})

describe('SceneTreeProvider', () => {
  it('mounts the command handlers with the live tree and the active scene', () => {
    const h = mount()
    expect(mounted.props).toMatchObject({
      sceneId: 1,
      scene: expect.objectContaining({ tree: fake.tree }),
    })
    // The rename editor is the controller's, so the handlers get its opener.
    expect(typeof mounted.props!.beginInlineRename).toBe('function')
    h.unmount()
  })
})
