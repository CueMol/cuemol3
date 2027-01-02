/**
 * @file worker/integration/python.itest.ts
 * @description The Python commands: from a Python function to an op, and back
 * (docs/architecture/python-api.md). Skipped in a build without Python.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { consoleCommandOps, findOp, mcpOps } from '@renderer/worker/server/catalog'
import { startEngine, TEST_DATA, type Engine, type TestScene } from './startEngine'

const e: Engine = startEngine()
afterAll(() => { e.dispose() })

const CRAMBIN = join(TEST_DATA, '1CRN.pdb')

describe.runIf(findOp('run_python'))('Python in the application', () => {
  let s: TestScene
  beforeAll(async () => {
    // A scene made later must not become the one Python works on.
    s = await e.newScene()
    await e.newScene()
    await e.console('native', s, `load ${CRAMBIN}, name=ref\nload ${CRAMBIN}, name=mol, rendererType=cartoon`)
  })
  const undoCount = () => e.inWorker((ctx) => ctx.sceMgr.getScene(s.sceneId).getUndoSize())

  it('makes ops of the bundled scripts, and keeps code away from models', () => {
    const op = findOp('displacement')!
    expect(Object.entries(op.params).map(([name, p]) => [name, (p as { semantic?: string }).semantic, (p as { optional: boolean }).optional])).toEqual([
      ['objId', 'object', false],
      ['refId', 'object', false],
      ['selection', 'selection', true],
      ['color', undefined, true],
    ])
    expect(mcpOps()).toContain(op)
    expect(consoleCommandOps()).toContain(findOp('run_python'))
    expect(mcpOps().filter((o) => o.name.startsWith('run_python'))).toEqual([])
  })

  it('runs a command on the scene it is called for, as one undo step', async () => {
    const before = await undoCount()
    await e.console('native', s, 'displacement mol, ref')
    expect(await undoCount()).toBe(before + 1)
    await e.console('native', s, 'run_python m = cm.current_scene().get_molecule("mol")')
    expect(await e.console('native', s, 'py m.select("name CA").get_prop("disp").max(), "a, b=1"')).toContain("(np.float64(0.0), 'a, b=1')")
    // Nothing was edited by looking.
    expect(await undoCount()).toBe(before + 1)
  })

  it('tells an error, and takes back what the code did before it', async () => {
    const before = await undoCount()
    await expect(e.console('native', s, 'color_by_file mol, /no/such.csv')).rejects.toThrow('FileNotFoundError')
    const script = join(e.tmp, 'fails.py')
    writeFileSync(script, 'import cuemol as cm\nmol = cm.current_scene().get_molecule("mol")\nmol.atoms.bfac = 5\nprint("set")\n1 / 0\n')
    await expect(e.console('native', s, `run_python_file ${script}`)).rejects.toThrow(/set\n[^]*fails\.py", line 5[^]*ZeroDivisionError/)
    expect(await undoCount()).toBe(before)
    expect(await e.console('native', s, 'py float(m.atoms.bfac.max()) == 5.0')).toContain('False')
  })
})
