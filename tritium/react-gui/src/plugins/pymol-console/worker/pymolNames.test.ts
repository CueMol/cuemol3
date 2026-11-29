/**
 * @file plugins/pymol-console/worker/pymolNames.test.ts
 * @description What a `.pml` script goes on past, and what still stops it.
 *
 * A PyMOL command or setting the console does not have is skipped with a
 * warning, so an existing script runs to its end; a name PyMOL does not have
 * either is a misspelling and stops it. The block keywords must stop too:
 * skipping `python` or `skip` alone would run the block's body as commands.
 */

import { describe, it, expect, vi } from 'vitest'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'

vi.mock('@renderer/worker/server/services/props/read', () => ({
  getGenericProps: () => ({ ok: true, entries: [{ key: 'bgcolor', type: 'AbstractColor', value: '#000000' }] }),
}))

import { PYMOL_DIALECT } from './index'
import { SETTING_COMMANDS } from './commands/settingCommands'
import type { CmdContext } from './commands/types'

describe('PyMOL names the console lacks', () => {
  it('skips a PyMOL command it lacks, and leaves misspellings and block keywords as errors', () => {
    const skip = PYMOL_DIALECT.unsupportedCommand!
    expect(skip('mset 1 x30')).toMatch(/mset is not supported/)
    expect(skip('util.cbag 1crn')).toMatch(/util\.cbag is not supported/)
    expect(skip('msett 1 x30')).toBeNull()
    expect(skip('python')).toBeNull()
    expect(skip('skip')).toBeNull()
  })

  it('skips a PyMOL setting with no CueMol counterpart, and stops on a misspelled one', async () => {
    const set = SETTING_COMMANDS.find((c) => c.name === 'set')!
    const cc = { sceneId: 1, viewId: 2, print: vi.fn(), warn: vi.fn() } as unknown as CmdContext
    const args = (name: string) => ({ name, value: '1', selection: '', state: '0', updates: '1', log: '0', quiet: '1' })

    const known = await set.run({} as WorkerContext, args('two_sided_lighting'), cc)
    expect(known).toMatchObject({ ok: false, unsupported: true })
    const typo = await set.run({} as WorkerContext, args('two_sided_lightingg'), cc)
    expect(typo).toEqual({ ok: false, error: 'Error: unknown setting: "two_sided_lightingg"' })
  })
})
