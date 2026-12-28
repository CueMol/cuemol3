/**
 * @file hooks/cuemol/useMolEditCommit.test.tsx
 * @description The commit scaffold the molecule-edit dialogs share: what each
 * outcome of the service call leaves in `errorMsg`, and what an open clears.
 * The dialogs' own tests cover their payloads, not this.
 */

import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))

import { makeRenderHook, type RenderHookHandle } from '@renderer/__test__/helpers/testHarness'
import type { AsyncCueMol } from '@renderer/worker/client/AsyncCueMol'
import { useMolEditCommit, type MolEditCommit, type UseMolEditCommitResult } from './useMolEditCommit'

type Res = { ok?: boolean; error?: string }

const cm = {} as AsyncCueMol
let hook: RenderHookHandle<UseMolEditCommitResult> | null = null

afterEach(() => {
  hook?.unmount()
  hook = null
})

/** Mount the hook over mutable options, so a test can change them and rerender. */
function mount(opts: { visible: boolean; commit: MolEditCommit<Res> | null; onReset?: () => void }) {
  hook = makeRenderHook(() =>
    useMolEditCommit<Res>({ cm, visible: opts.visible, buildCommit: () => opts.commit, onReset: opts.onReset }),
  )
  return hook
}

async function run(h: RenderHookHandle<UseMolEditCommitResult>): Promise<void> {
  await act(async () => {
    await h.result.run()
  })
}

describe('useMolEditCommit', () => {
  it('turns each outcome of the call into success or an inline error', async () => {
    const onSuccess = vi.fn()
    const opts = {
      visible: true,
      commit: { invoke: vi.fn(), onSuccess, fallbackError: 'could not do it' } as MolEditCommit<Res> | null,
    }
    const h = mount(opts)
    const invoke = opts.commit!.invoke as ReturnType<typeof vi.fn>

    invoke.mockResolvedValueOnce({ ok: false, error: 'no such chain' })
    await run(h)
    expect(h.result.errorMsg).toBe('no such chain')

    invoke.mockResolvedValueOnce({ ok: false })
    await run(h)
    expect(h.result.errorMsg).toBe('could not do it')

    invoke.mockRejectedValueOnce(new Error('worker gone'))
    await run(h)
    expect(h.result.errorMsg).toBe('Error: worker gone')
    expect(h.result.submitting).toBe(false)
    expect(onSuccess).not.toHaveBeenCalled()

    // A commit that succeeds clears the error of the attempt before it.
    invoke.mockResolvedValueOnce({ ok: true })
    await run(h)
    expect(onSuccess).toHaveBeenCalledWith({ ok: true })
    expect(h.result.errorMsg).toBeNull()

    // A guard that builds no commit leaves the state alone.
    act(() => h.result.setErrorMsg('pick a molecule'))
    opts.commit = null
    h.rerender()
    await run(h)
    expect(h.result.errorMsg).toBe('pick a molecule')
  })

  it('clears the error and runs the dialog reset on each open, not on a rerender', () => {
    const onReset = vi.fn()
    const opts = { visible: true, commit: null, onReset }
    const h = mount(opts)
    expect(onReset).toHaveBeenCalledTimes(1)

    act(() => h.result.setErrorMsg('left over'))
    h.rerender()
    expect(onReset).toHaveBeenCalledTimes(1)
    expect(h.result.errorMsg).toBe('left over')

    opts.visible = false
    h.rerender()
    opts.visible = true
    h.rerender()
    expect(onReset).toHaveBeenCalledTimes(2)
    expect(h.result.errorMsg).toBeNull()
  })
})
