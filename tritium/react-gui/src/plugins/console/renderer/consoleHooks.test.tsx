/**
 * @file plugins/console/renderer/consoleHooks.test.tsx
 * @description The two ways a line reaches the worker from the window: the
 * panel's runner and the command line's endpoint. Both hand it to
 * `runSubmission` on the app's host, show what it printed in the panel, and
 * cancel the worker's run under the id they started it with.
 */

import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, makeRenderHook } from '@renderer/__test__/helpers/testHarness'
import type { RunCommandArgs, RunCommandResult } from '../shared/consoleTypes'
import type { SubmissionHost } from '../shared/runSubmission'

vi.mock('@cuemol/core/src/wrappers/wrapper-loader', () => ({ wrapper_map: {} }))
vi.mock('@cuemol/core/src/BaseWrapper', () => ({ BaseWrapper: class {} }))

interface Handlers {
  handle: (req: { reqId: number; kind: string; payload: unknown }) => Promise<unknown>
  cancel: (reqId: number) => void
}
const fake = vi.hoisted(() => ({
  host: null as unknown,
  cm: null as unknown,
  endpoint: null as unknown,
  enabled: false,
}))

vi.mock('./useSubmissionHost', () => ({ useSubmissionHost: () => fake.host }))
vi.mock('@renderer/plugin-host/api', async (original) => ({
  ...(await original<typeof import('@renderer/plugin-host/api')>()),
  useCueMol: () => ({ cm: fake.cm }),
  useSuppressUndoRedo: () => {},
  useActiveScene: () => ({ activeSceneId: 1, activeMolViewId: 2 }),
  useCliAccessGranted: () => true,
  usePluginPrefs: () => ({ prefs: {}, setPref: () => {} }),
  usePluginExtensions: () => [],
  startupSettled: () => Promise.resolve(),
  useTrackedEndpointCalls: () => {
    const ids = new Map<number, string>()
    const gone = new Set<number>()
    return {
      track: async (reqId: number, id: string, body: () => Promise<unknown>) => {
        ids.set(reqId, id)
        return body()
      },
      stop: (reqId: number) => {
        gone.add(reqId)
        return ids.get(reqId)
      },
      stopped: (reqId: number) => gone.has(reqId),
    }
  },
  useLocalApiEndpoint: (_name: string, enabled: boolean, handlers: Handlers) => {
    fake.enabled = enabled
    fake.endpoint = handlers
  },
}))

import { useConsoleEndpoint } from './useConsoleEndpoint'
import { useConsoleRunner } from './useConsoleRunner'
import { consoleSession, useConsoleSession } from './consoleSessionStore'

/** A host whose worker call stays open until `finish` answers it. */
function openHost() {
  let finish: (res: RunCommandResult) => void = () => {}
  const runCommand = vi.fn(
    (_args: RunCommandArgs) => new Promise<RunCommandResult>((resolve) => { finish = resolve }),
  )
  const host = {
    runCommand,
    ensureActiveScene: async () => ({ scene_uid: 1, view_id: 2 }),
    tabs: { list: async () => [{ active: true }] },
    openScene: async () => ({ ok: true as const }),
    quit: () => {},
  } as unknown as SubmissionHost
  return { host, runCommand, finish: (res: RunCommandResult) => finish(res) }
}

const DONE = {
  ok: true as const,
  mutated: false,
  entries: [{ kind: 'echo' as const, text: '> view' }, { kind: 'output' as const, text: 'done' }],
  aborted: false,
  interrupted: false,
}

/** The transcript's text lines. */
function transcript(): string[] {
  const hook = makeRenderHook(() => useConsoleSession())
  const lines = hook.result.lines.map((l) => l.text)
  hook.unmount()
  return lines
}

describe('the console in the window', () => {
  const invokePluginService = vi.fn((..._a: unknown[]) => Promise.resolve({ ok: true }))
  beforeEach(() => {
    invokePluginService.mockClear()
    fake.cm = { invokePluginService, getAppInfo: async () => ({ version: '3', build: '1' }) }
    consoleSession.reset()
  })
  afterEach(() => consoleSession.reset())

  it('the panel runner sends the line to the host, shows the answer, and Stop cancels that run', async () => {
    const { host, runCommand, finish } = openHost()
    fake.host = host
    const hook = makeRenderHook(() => useConsoleRunner())
    const session = makeRenderHook(() => useConsoleSession())

    act(() => session.result.runner?.('view', 'native'))
    await act(async () => flushPromises())
    const sent = runCommand.mock.calls[0][0]
    expect(sent).toMatchObject({ dialect: 'native', text: 'view', sceneId: 1, viewId: 2 })
    expect(session.result.running).toBe(true)

    act(() => session.result.stopper?.())
    expect(invokePluginService).toHaveBeenCalledWith('console', 'cancelRun', { runId: sent.runId }, undefined)

    await act(async () => {
      finish(DONE)
      await flushPromises()
    })
    expect(session.result.running).toBe(false)
    expect(transcript()).toEqual(['> view', 'done'])
    session.unmount()
    hook.unmount()
  })

  it('the command-line endpoint runs with the client\'s directory, marks its echo, and a cancel reaches the worker', async () => {
    const { host, runCommand, finish } = openHost()
    fake.host = host
    const hook = makeRenderHook(() => useConsoleEndpoint())
    const endpoint = fake.endpoint as Handlers
    expect(fake.enabled).toBe(true)

    expect(await endpoint.handle({ reqId: 1, kind: 'run', payload: { dialect: 'nope', text: 'view' } })).toEqual({ error: 'no such dialect: nope' })

    const answer = endpoint.handle({ reqId: 7, kind: 'run', payload: { dialect: 'native', text: 'view', cwd: '/work' } })
    await act(async () => flushPromises())
    expect(runCommand.mock.calls[0]).toEqual([
      { dialect: 'native', sceneId: 1, viewId: 2, text: 'view', runId: 'cli-7', cwd: '/work' },
      { quiet: true },
    ])

    endpoint.cancel(7)
    expect(invokePluginService).toHaveBeenCalledWith('console', 'cancelRun', { runId: 'cli-7' }, undefined)

    await act(async () => {
      finish({ ...DONE, cwd: '/work/sub' })
      await flushPromises()
    })
    expect(await answer).toEqual({ entries: DONE.entries, aborted: false, interrupted: false, cwd: '/work/sub' })
    // The window shows what changed the scene, marked as the command line's.
    expect(transcript()).toEqual(['[cli] > view', 'done'])
    hook.unmount()
  })
})
