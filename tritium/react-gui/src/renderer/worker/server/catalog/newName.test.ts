/**
 * @file catalog/newName.test.ts
 * @description What a name may hold, and where an op's name argument is checked.
 *
 * A control character in a name cannot be saved to a .qsc (XML 1.0 has no way
 * to write one), so it is refused. The check for ops sits in `invokeOp`
 * because that is the one place every caller passes: MCP and the agent read a
 * string argument without looking at its semantic kind, and the PyMOL and
 * ChimeraX consoles call an op with arguments they built themselves.
 */

import { describe, it, expect, vi } from 'vitest'

vi.mock('@cuemol/core', () => ({ getModule: () => ({}) }))
vi.mock('@cuemol/core/src/cuemol', () => ({ CueMol: class { constructor(_o: unknown) { void _o } } }))
vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))

import { invokeOp } from '@renderer/worker/server/catalog/opRuntime'
import { newName, optional, string } from '@renderer/worker/server/catalog/params'
import { invalidNameReason } from '@renderer/worker/shared/nodeName'
import { makeWorkerCtx } from '@renderer/worker/testing'

describe('invalidNameReason', () => {
  it('refuses control characters, also at the ends, and nothing else', () => {
    expect(invalidNameReason('a\nb')).not.toBeNull()
    expect(invalidNameReason('a\x01b')).not.toBeNull()
    // trim() would have hidden this one.
    expect(invalidNameReason('foo\n')).not.toBeNull()
    expect(invalidNameReason('lig "A" \\alpha 5Å 日本')).toBeNull()
  })
})

describe('invokeOp', () => {
  it('refuses a bad name argument before the op runs', async () => {
    const { ctx } = makeWorkerCtx({})
    const run = vi.fn(async () => ({ ok: true }))
    const op = {
      name: 'test_op',
      params: { name: optional(newName('A name.')) },
      mutates: true,
      run,
    }
    const oc = { sceneId: 0, viewId: 0, callId: 'c', markMutated: () => undefined } as never

    const refused = await invokeOp(op as never, ctx, { name: 'a\tb' }, oc)
    expect(refused.ok).toBe(false)
    expect(run).not.toHaveBeenCalled()

    await invokeOp(op as never, ctx, { name: 'lig "A"' }, oc)
    await invokeOp(op as never, ctx, { name: null }, oc)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('hands run a null for an optional argument that was left out', async () => {
    const { ctx } = makeWorkerCtx({})
    const run = vi.fn(async () => ({ ok: true }))
    const op = { name: 'test_op', params: { path: string('A path.'), version: optional(string('A version.')) }, mutates: false, run }
    const oc = { sceneId: 0, viewId: 0, callId: 'c', markMutated: () => undefined } as never

    await invokeOp(op as never, ctx, { path: 'x' }, oc)
    expect(run).toHaveBeenCalledWith(expect.anything(), { path: 'x', version: null }, expect.anything())
  })
})
