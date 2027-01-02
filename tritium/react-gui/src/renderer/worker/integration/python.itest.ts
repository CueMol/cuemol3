/**
 * @file worker/integration/python.itest.ts
 * @description The Python commands: from a Python function to an op, and back
 * (docs/architecture/python-api.md). Skipped in a build without Python.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

  it('makes commands of the scripts of the user, which come before the bundled ones', async () => {
    const dir = join(e.tmp, 'scripts')
    mkdirSync(dir)
    mkdirSync(join(e.tmp, 'site-packages'))
    writeFileSync(join(e.tmp, 'site-packages', 'added_pkg.py'), 'NAME = "CA"\n')
    writeFileSync(join(dir, '_helper.py'), 'import added_pkg\n\ndef ca(mol):\n    return len(mol.select("name " + added_pkg.NAME))\n')
    writeFileSync(join(dir, 'mine.py'), 'import cuemol as cm\nfrom _helper import ca\n\n@cm.command\ndef count_ca(obj: cm.MolCoord):\n    """Count."""\n    return ca(obj)\n')
    writeFileSync(join(dir, 'nohint.py'), 'import cuemol as cm\n\n@cm.command\ndef no_hint(x):\n    pass\n')
    writeFileSync(join(dir, 'broken.py'), 'import cuemol as cm\n\n@cm.command\ndef half_made():\n    pass\n\nthis is no Python\n')
    expect(e.svc.loadDotScripts(dir)).toBe(2)
    expect(await e.console('native', s, 'count_ca mol')).toContain('46')
    expect(findOp('half_made')).toBeUndefined()

    // A copy of a bundled script is the user's to change.
    expect(await e.console('native', s, 'copy_python_script displacement')).toContain(join(dir, 'displacement.py'))
    const copy = readFileSync(join(dir, 'displacement.py'), 'utf8')
    writeFileSync(join(dir, 'displacement.py'), copy.replace('"""Distance of each residue', '"""Changed by me.\n\n    Distance of each residue'))
    const said = await e.console('native', s, 'reload_python_scripts')
    expect(said).toMatch(/Warning: broken\.py: [^]*SyntaxError/)
    expect(said).toContain('Warning: not a command: no_hint: the parameter x has no type hint')
    expect(said).toContain('3 script(s)')
    expect(findOp('displacement')!.description).toMatch(/^Changed by me\./)
    await e.console('native', s, 'displacement mol, ref')
    // A list of dicts is shown as a table.
    expect(await e.console('native', s, 'interface_residues mol, resi 1:10, resi 40, 2.5')).toMatch(/\| chain \| residue \| distance \|[^]*\| A \| 3 \| 2(\.0\d)? \|/)

    // Without the copy, the bundled one is back.
    rmSync(join(dir, 'displacement.py'))
    await e.console('native', s, 'reload_python_scripts')
    expect(findOp('displacement')!.description).toMatch(/^Distance of each residue/)
  })
})
