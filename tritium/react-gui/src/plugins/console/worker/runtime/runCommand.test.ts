/**
 * @file plugins/console/worker/runtime/runCommand.test.ts
 * @description What one submission does to the undo stack.
 *
 * This is the contract a user feels and cannot see: Cmd+Z after a console
 * line has to take back that line, all of it and nothing else. Both halves
 * are easy to get wrong in a way nothing else would catch -- committing a
 * read-only line silently destroys the redo stack, and rolling back a failed
 * line reverts edits already on screen.
 *
 * The commands are stubbed: what is being checked is the runner's bookkeeping,
 * not what any particular command calls.
 */

import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeScene, makeWorkerCtx } from '@renderer/worker/testing'
import type { ConsoleCommand as PymCommand } from './types'

const mutating: PymCommand = {
  name: 'mutate',
  params: [],
  mode: 'strict',
  mutates: true,
  summary: 'stub',
  run: () => ({ ok: true }),
}

const readOnly: PymCommand = {
  name: 'readonly',
  params: [],
  mode: 'strict',
  mutates: false,
  summary: 'stub',
  run: (_ctx, _args, cc) => {
    cc.print('read')
    return { ok: true }
  },
}

const failing: PymCommand = {
  name: 'boom',
  params: [],
  mode: 'strict',
  mutates: true,
  summary: 'stub',
  run: () => ({ ok: false, error: 'Error: boom' }),
}

/** Stands for what the dialect knows it does not do (a refused keyword): skipped, the rest runs. */
const unsupportedCmd: PymCommand = {
  name: 'unsup',
  params: [],
  mode: 'strict',
  mutates: true,
  summary: 'stub',
  run: () => ({ ok: false, error: 'Error: unsup is not supported', unsupported: true }),
}

/** Waits on a download until the test lets it go, as `fetch` does. */
let releaseDownload: () => void = () => undefined
let downloadReqId = ''
const downloading: PymCommand = {
  name: 'download',
  params: [],
  mode: 'strict',
  mutates: true,
  summary: 'stub',
  run: async (_ctx, _args, cc) => {
    downloadReqId = cc.streamId('dl')
    cc.noteStream(downloadReqId)
    await new Promise<void>((resolve) => { releaseDownload = resolve })
    return { ok: false, error: 'download canceled' }
  },
}

/** Stands for `save x.qsc`: has to run outside the submission's transaction. */
const outside: PymCommand = {
  name: 'outside',
  params: [],
  mode: 'strict',
  mutates: false,
  summary: 'stub',
  outsideTxn: () => true,
  // As `load x.qsc` does: the panel opens the file once the run returns.
  run: (_ctx, _args, cc) => {
    cc.openScene('/tmp/scene.qsc')
    return { ok: true }
  },
}

/**
 * Stands for `save_scene`: outside the transaction, but a script may end with
 * it. Records how many transactions had committed when it ran.
 */
const savedAfter: number[] = []
let commits: () => number = () => 0
const saveAtEnd: PymCommand = {
  name: 'saveend',
  params: [],
  mode: 'strict',
  mutates: false,
  summary: 'stub',
  outsideTxn: () => true,
  deferAtEnd: true,
  run: () => {
    savedAfter.push(commits())
    return { ok: true }
  },
}

/** Stands for `cd sub`: moves the working directory one level down. */
const chdir: PymCommand = {
  name: 'chdir',
  params: [],
  mode: 'strict',
  mutates: false,
  summary: 'stub',
  run: (_ctx, _args, cc) => {
    cc.setCwd(`${cc.cwd}/sub`)
    return { ok: true }
  },
}

/** Stands for `create_scene`: hands a scene request to the panel. */
const sceneCmd: PymCommand = {
  name: 'newscene',
  params: [],
  mode: 'strict',
  mutates: false,
  summary: 'stub',
  run: (_ctx, _args, cc) =>
    cc.requestScene({ op: 'new', name: '' }) ? { ok: true } : { ok: false, error: 'Error: not in a script' },
}

/** `undo` / `redo` as a dialect declares them; the runtime never runs the body. */
const undoStackCmd = (name: 'undo' | 'redo'): PymCommand => ({
  name,
  undoStack: name,
  params: [],
  mode: 'strict',
  mutates: false,
  summary: 'stub',
  run: () => ({ ok: false, error: 'Error: body ran' }),
})

const STUBS = [mutating, readOnly, failing, unsupportedCmd, downloading, outside, saveAtEnd, chdir, sceneCmd, undoStackCmd('undo'), undoStackCmd('redo')]

vi.mock('@renderer/worker/server/services/helpers/streamFetchToReader', () => ({
  cancelStream: vi.fn(() => true),
}))

/** Which dialect the stub stands for; a qax file runs only in the native one. */
const dialect = vi.hoisted(() => ({ id: 'pymol' }))

vi.mock('../dialects', async () => {
  // The comma grammar with PyMOL's rule, as the stub commands are written in it.
  const { commaSyntax } = await import('../parser/commaSyntax')
  const syntax = commaSyntax({ rule: 'pymol', fileFallback: true, pythonRefusal: 'Error: no Python' })
  return {
  // What the registered dialects' scripts are: native's qax, a dialect's pml.
  registeredMetas: () => [
    { id: 'native', label: 'CueMol', scripts: [{ ext: '.qax', submit: 'path' }] },
    { id: 'pymol', label: 'PyMOL', scripts: [{ ext: '.pml', submit: 'text' }] },
  ],
  dialectOf: () => ({
    syntax,
    meta: {
      id: dialect.id,
      label: dialect.id,
      prompt: 'PyM>',
      txnPrefix: 'pym: ',
      actionSource: dialect.id === 'pymol' ? 'pym' : 'cmd',
      historyKey: '',
      scripts: [],
      cliColor: 'cyan',
    },
    commands: () => STUBS,
    refuseScript: () => null,
    candidates: () => null,
    // A command of the original program the dialect lacks (`legacy`): skipped.
    unsupportedCommand: (text: string) => (text.startsWith('legacy') ? 'Error: legacy is not supported' : null),
  }) }
})

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { cancelStream } from '@renderer/worker/server/services/helpers/streamFetchToReader'
import { currentDir } from './workDir'
import { runCommand } from './runCommand'
import { cancelRun } from './runControl'

// Temp dirs a test makes, removed after it.
const tmpDirs: string[] = []
function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const scene = fakeScene({ uid: 1 })
  const { ctx } = makeWorkerCtx({ scenes: [scene] })
  return { scene, ctx }
}

describe('runCommand', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    dialect.id = 'pymol'
  })

  it('keeps a caller-owned working directory out of the panel\'s', async () => {
    const { ctx } = setup()
    const panelDir = currentDir()
    const res = await runCommand(ctx, {
      dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r1', text: 'chdir; chdir', cwd: '/cli',
    })
    expect(res.ok && res.cwd).toBe('/cli/sub/sub')
    expect(currentDir()).toBe(panelDir)
  })

  it('commits once for a whole submission that changed the scene', async () => {
    const { scene, ctx } = setup()
    const res = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r1', text: 'mutate; mutate' })
    expect(res.ok).toBe(true)
    expect(scene.undo.started).toHaveLength(1)
    expect(scene.undo.committed).toHaveLength(1)
    expect(scene.undo.rolledBack).toHaveLength(0)
    // The undo entry says which dialect the edit came from.
    expect(scene.undo.committed[0]).toBe('pym: mutate; mutate')
  })

  it('rolls back a read-only submission, so the redo stack survives', async () => {
    const { scene, ctx } = setup()
    await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r1', text: 'readonly' })
    expect(scene.undo.committed).toHaveLength(0)
    expect(scene.undo.rolledBack).toHaveLength(1)
  })

  it('stops at a failure but keeps what already changed', async () => {
    const { scene, ctx } = setup()
    const res = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r1', text: 'mutate; boom; mutate' })
    expect(res.ok && res.aborted).toBe(true)
    // The third command never ran: two echoes, not three.
    const echoes = res.ok ? res.entries.filter((e) => e.kind === 'echo') : []
    expect(echoes.map((e) => e.text)).toEqual(['PyM> mutate', 'PyM> boom'])
    expect(scene.undo.committed).toHaveLength(1)
  })

  it('skips what the dialect does not do with a warning and runs the rest, in one transaction', async () => {
    const { scene, ctx } = setup()
    const res = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r1', text: 'mutate; unsup; legacy 1; mutate' })
    expect(res.ok && res.aborted).toBe(false)
    const entries = res.ok ? res.entries : []
    expect(entries.filter((e) => e.kind === 'echo')).toHaveLength(4)
    expect(entries.filter((e) => e.kind === 'warning').map((e) => e.text)).toEqual([
      'Warning: unsup is not supported; skipped',
      'Warning: legacy is not supported; skipped',
    ])
    expect(entries.some((e) => e.kind === 'error')).toBe(false)
    expect(scene.undo.committed).toHaveLength(1)
  })

  it('reports an unknown command without touching the scene', async () => {
    const { scene, ctx } = setup()
    const res = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r1', text: 'nosuch' })
    expect(res.ok).toBe(true)
    const errors = res.ok ? res.entries.filter((e) => e.kind === 'error') : []
    expect(errors[0]?.text).toContain('unknown command')
    expect(scene.undo.committed).toHaveLength(0)
  })

  it('runs a script, nested scripts included, as one transaction, and stops a script that runs itself', async () => {
    const { scene, ctx } = setup()
    const dir = makeTmpDir('pymc-')
    const inner = path.join(dir, 'inner.pml')
    const outer = path.join(dir, 'outer.pml')
    const self = path.join(dir, 'self.pml')
    fs.writeFileSync(inner, 'mutate\n')
    fs.writeFileSync(outer, `# comment\nmutate\n@${inner}\n`)
    fs.writeFileSync(self, `@${self}\n`)

    const res = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r2', text: `@${outer}` })
    expect(res.ok && !res.aborted).toBe(true)
    // One Cmd+Z takes back the whole script.
    expect(scene.undo.started).toHaveLength(1)
    expect(scene.undo.committed).toHaveLength(1)

    const looped = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r3', text: `@${self}` })
    const errors = looped.ok ? looped.entries.filter((e) => e.kind === 'error') : []
    expect(errors.map((e) => e.text).join()).toContain('nested more than')
  })

  it('runs a text script sent by its path as the lines it holds, in its own folder, as one transaction', async () => {
    // A startup script (~/.cuemol/startup.pml): relative paths in it mean its folder.
    const { scene, ctx } = setup()
    const dir = makeTmpDir('pymc-')
    const file = path.join(dir, 'startup.pml')
    fs.writeFileSync(file, 'chdir\nmutate\nmutate\n')

    const res = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r4', text: '', scriptPath: file })
    expect(res.ok && !res.aborted).toBe(true)
    expect(res.ok && res.cwd).toBe(`${dir}/sub`)
    expect(scene.undo.committed).toHaveLength(1)
  })

  it('stops on Stop: cancels the download it is waiting on and runs nothing after it', async () => {
    const { scene, ctx } = setup()
    const pending = runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r4', text: 'mutate; download; mutate' })
    await vi.waitFor(() => { expect(downloadReqId).not.toBe('') })

    cancelRun(ctx, { runId: 'r4' })
    expect(cancelStream).toHaveBeenCalledWith(downloadReqId)
    releaseDownload()

    const res = await pending
    expect(res.ok && res.interrupted).toBe(true)
    const echoes = res.ok ? res.entries.filter((e) => e.kind === 'echo') : []
    expect(echoes).toHaveLength(2)
    // The first mutate already ran, so it is kept.
    expect(scene.undo.committed).toHaveLength(1)
  })

  it('stops at a scene command and hands back the rest, but not inside a script', async () => {
    // The panel makes the scene, then submits the rest against it; what ran
    // before is this scene's own transaction.
    const { scene, ctx } = setup()
    const res = await runCommand(ctx, {
      dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r7', text: 'mutate; newscene; _ mutate; @x.pml',
    })
    expect(res.ok && !res.aborted).toBe(true)
    expect(res.ok && res.sceneRequest).toEqual({ op: 'new', name: '' })
    expect(res.ok && res.rest).toBe('_ mutate\n@x.pml')
    expect(scene.undo.committed).toHaveLength(1)

    const dir = makeTmpDir('pymc-')
    const script = path.join(dir, 's.pml')
    fs.writeFileSync(script, 'newscene\n')
    const inScript = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r8', text: `@${script}` })
    expect(inScript.ok && inScript.aborted).toBe(true)
    expect(inScript.ok && inScript.sceneRequest).toBeUndefined()
  })

  it('runs an outside-transaction command alone with no transaction, and refuses it in a longer line', async () => {
    const { scene, ctx } = setup()
    const alone = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r5', text: 'outside' })
    expect(alone.ok && !alone.aborted).toBe(true)
    expect(alone.ok && alone.openScene).toBe('/tmp/scene.qsc')
    expect(scene.undo.started).toHaveLength(0)

    const mixed = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'r6', text: 'mutate; outside' })
    const errors = mixed.ok ? mixed.entries.filter((e) => e.kind === 'error') : []
    expect(errors.map((e) => e.text).join()).toContain('must be the only command on the line')
    // What ran before it is kept, as with any other failure.
    expect(scene.undo.committed).toHaveLength(1)
  })

  it.each(['undo', 'redo'] as const)('runs a lone %s with no transaction, and refuses it in a longer line', async (name) => {
    const step = vi.fn(() => true)
    const scene = fakeScene({
      uid: 1,
      extra: {
        [name]: step,
        getUndoSize: () => 1, getUndoDesc: () => 'edit', getRedoSize: () => 1, getRedoDesc: () => 'edit',
      },
    })
    const { ctx } = makeWorkerCtx({ scenes: [scene] })
    const alone = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'u1', text: name })
    expect(alone.ok && !alone.aborted).toBe(true)
    expect(step).toHaveBeenCalledTimes(1)
    expect(scene.startUndoTxn).not.toHaveBeenCalled()

    const mixed = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'u2', text: `mutate; ${name}` })
    const errors = mixed.ok ? mixed.entries.filter((e) => e.kind === 'error') : []
    expect(errors.map((e) => e.text)).toEqual([`Error: ${name} must be the only command on the line`])
    expect(step).toHaveBeenCalledTimes(1)
  })

  it('runs a command a script ends with once its transaction has committed', async () => {
    const { scene, ctx } = setup()
    commits = () => scene.undo.committed.length
    savedAfter.length = 0
    const dir = makeTmpDir('pymc-')
    const script = path.join(dir, 'fig.pml')
    fs.writeFileSync(script, 'mutate\nsaveend\n')

    const res = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'd1', text: `@${script}` })
    expect(res.ok && !res.aborted).toBe(true)
    // It saw the script's one transaction committed.
    expect(savedAfter).toEqual([1])
  })

  it('refuses a held command that is not last, and holds none inside a qax file', async () => {
    const { scene, ctx } = setup()
    commits = () => scene.undo.committed.length
    savedAfter.length = 0
    const notLast = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'd2', text: 'saveend; mutate' })
    const errors = notLast.ok ? notLast.entries.filter((e) => e.kind === 'error') : []
    expect(errors.map((e) => e.text).join()).toContain('must come at the end of the script')
    expect(scene.undo.committed).toHaveLength(0)

    // A qax file alone on the line never reaches the point a held command runs at.
    dialect.id = 'native'
    const file = path.join(makeTmpDir('qax-'), 'a.qax')
    fs.writeFileSync(file, '<cuemol-actions version="1"><action label="x"><cmd>mutate</cmd><cmd>saveend</cmd></action></cuemol-actions>')
    const inQax = await runCommand(ctx, { dialect: 'native', sceneId: 1, viewId: 7, runId: 'd3', text: `@${file}` })
    expect(inQax.ok && inQax.aborted).toBe(true)
    expect(savedAfter).toEqual([])
  })

  it('replays a qax file alone on the line one undo step per action, under its recorded label', async () => {
    const { scene, ctx } = setup()
    const dir = makeTmpDir('qax-')
    const file = path.join(dir, 'a.qax')
    fs.writeFileSync(file, [
      '<cuemol-actions version="1">',
      '  <action label="first"><cmd>mutate</cmd><note>skipped</note></action>',
      '  <action><cmd>mutate</cmd><cmd>mutate</cmd></action>',
      '  <action label="third"><cmd>boom</cmd></action>',
      '  <action label="never"><cmd>mutate</cmd></action>',
      '</cuemol-actions>',
    ].join('\n'))

    // The PyMOL dialect does not run qax files.
    const refused = await runCommand(ctx, { dialect: 'pymol', sceneId: 1, viewId: 7, runId: 'q1', text: `@${file}` })
    expect(refused.ok && refused.aborted).toBe(true)
    expect(scene.undo.started).toHaveLength(0)

    dialect.id = 'native'
    const res = await runCommand(ctx, { dialect: 'native', sceneId: 1, viewId: 7, runId: 'q2', text: `@${file}` })
    // The failing action stops the rest; the ones before it stay.
    expect(res.ok && res.aborted).toBe(true)
    // An action without a label is named after the file.
    expect(scene.undo.committed).toEqual(['first', expect.stringMatching(/^qax: /)])

    // Inside a longer line it is part of that line's one transaction.
    scene.undo.committed.length = 0
    fs.writeFileSync(file, '<cuemol-actions version="1"><action label="x"><cmd>mutate</cmd></action></cuemol-actions>')
    await runCommand(ctx, { dialect: 'native', sceneId: 1, viewId: 7, runId: 'q3', text: `mutate; @${file}` })
    expect(scene.undo.committed).toHaveLength(1)
    expect(scene.undo.committed[0]).not.toBe('x')
  })
})
