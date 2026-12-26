/**
 * @file plugins/console/shared/runSubmission.test.ts
 * @description A script sent by its path and split at a scene command: the
 * rest goes back as text, not as the path again -- sending the path would
 * run the file from the top, scene command included, every time.
 *
 * And with no molview in front (Settings), a tab command runs without
 * resolving a scene, so `list_scenes` neither makes nor switches a tab.
 */

import { describe, expect, it, vi } from 'vitest'

vi.mock('./sceneRequest', () => ({ doSceneRequest: vi.fn(async () => ({ ok: true, lines: [] })) }))

import { runSubmission } from './runSubmission'
import type { SubmissionHost } from './runSubmission'

const runCommand = vi.fn()

describe('runSubmission', () => {
  it('sends a script path only until a call has read it, then the rest as text', async () => {
    runCommand
      .mockResolvedValueOnce({ ok: true, entries: [], aborted: false, interrupted: false, sceneRequest: { op: 'new', name: '' }, rest: 'mutate' })
      .mockResolvedValueOnce({ ok: true, entries: [], aborted: false, interrupted: false })
    const host = {
      runCommand,
      ensureActiveScene: async () => ({ scene_uid: 1, view_id: 2 }),
      tabs: { list: async () => [{}] },
      openScene: async () => ({ ok: true as const }),
    } as unknown as SubmissionHost

    const res = await runSubmission(host, { dialect: 'native', text: '', runId: 'r', scriptPath: '/h/startup.txt', stopped: () => false })
    expect(res.aborted).toBe(false)
    const sent = runCommand.mock.calls.map((c) => c[0] as { text: string; scriptPath?: string })
    expect(sent.map((a) => [a.text, a.scriptPath])).toEqual([['', '/h/startup.txt'], ['mutate', undefined]])
  })

  it('runs a tab command without resolving a scene while no molview is in front', async () => {
    runCommand.mockReset()
    runCommand.mockResolvedValueOnce({ ok: true, entries: [], aborted: false, interrupted: false, sceneRequest: { op: 'list' } })
    const ensureActiveScene = vi.fn(async () => ({ scene_uid: 1, view_id: 2 }))
    const host = {
      runCommand,
      ensureActiveScene,
      // A molview tab is open, but not in front.
      tabs: { list: async () => [{ sceneId: 1, active: false }] },
      openScene: async () => ({ ok: true as const }),
    } as unknown as SubmissionHost

    const res = await runSubmission(host, { dialect: 'native', text: 'list_scenes', runId: 'r', stopped: () => false })
    expect(res.aborted).toBe(false)
    expect(ensureActiveScene).not.toHaveBeenCalled()
    expect((runCommand.mock.calls[0][0] as { sceneId: number }).sceneId).toBe(0)
  })

  it('hands quit to the host once and drops what follows', async () => {
    runCommand.mockReset()
    runCommand.mockResolvedValueOnce({ ok: true, entries: [], aborted: false, interrupted: false, sceneRequest: { op: 'quit', force: true }, rest: 'mutate' })
    const quit = vi.fn()
    const host = { runCommand, quit, tabs: { list: async () => [] } } as unknown as SubmissionHost

    await runSubmission(host, { dialect: 'native', text: 'quit force; mutate', runId: 'r', stopped: () => false })
    expect(quit.mock.calls).toEqual([[true]])
    expect(runCommand).toHaveBeenCalledTimes(1)
  })
})
