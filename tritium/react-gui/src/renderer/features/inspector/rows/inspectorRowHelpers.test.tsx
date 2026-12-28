/**
 * Multi-target write contract (features/inspector/rows).
 *
 * A control that stands for several properties has to write them in one undo
 * step. `writeMany` owns that: 1 target -> `onSet`, 2+ targets -> `onSetMany`
 * with the exact key / valueType / value array. The rows built on it
 * (`MultiNumRow` and its display transform) are pinned through the pages that
 * use them, in schema/cartoonRendererSection.test.tsx.
 */

import { describe, it, expect, vi } from 'vitest'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))

import { writeMany } from '@renderer/features/inspector/rows'

function entry(over: Partial<GenericPropEntry>): GenericPropEntry {
  return {
    key: '',
    type: 'string',
    value: '',
    readonly: false,
    hasdefault: false,
    isdefault: false,
    isContainer: false,
    depth: 0,
    ...over,
  } as GenericPropEntry
}

describe('writeMany', () => {
  it('routes a single target through onSet (not onSetMany)', () => {
    const onSet = vi.fn()
    const onSetMany = vi.fn()
    writeMany(
      [entry({ key: 'sheethead.type', type: 'enum' })],
      'flat',
      onSet,
      onSetMany,
    )
    expect(onSet).toHaveBeenCalledWith('sheethead.type', 'enum', 'flat')
    expect(onSetMany).not.toHaveBeenCalled()
  })

  it('routes two targets through onSetMany with the exact write array', () => {
    const onSet = vi.fn()
    const onSetMany = vi.fn()
    writeMany(
      [
        entry({ key: 'ribhelix_head.type', type: 'enum' }),
        entry({ key: 'ribhelix_tail.type', type: 'enum' }),
      ],
      'flat',
      onSet,
      onSetMany,
    )
    expect(onSet).not.toHaveBeenCalled()
    expect(onSetMany).toHaveBeenCalledWith([
      { key: 'ribhelix_head.type', valueType: 'enum', value: 'flat' },
      { key: 'ribhelix_tail.type', valueType: 'enum', value: 'flat' },
    ])
  })
})
