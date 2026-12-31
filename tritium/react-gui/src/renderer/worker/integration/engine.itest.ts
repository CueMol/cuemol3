/**
 * @file worker/integration/engine.itest.ts
 * @description The worker services, the op catalogue and the console dialects
 * on the real C++ library.
 *
 * The unit tests assume the property names, enum ids and wrapper signatures
 * their fakes have; these are the few paths that check the assumption, one
 * per contract. Add one for a new kind of path, not for a new value.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes'
import { startEngine, TEST_DATA, type Engine, type TestScene } from './startEngine'
import { okOf } from '@renderer/worker/testing'
import { SCALAR_SCHEME_IDS } from '@renderer/worker/server/services/rend/scalarScheme'
import { scalarKind } from '@renderer/features/inspector/schema/shared/scalarKind'
import type { PropCtx } from '@renderer/features/inspector/schema/types'

const CRAMBIN = join(TEST_DATA, '1CRN.pdb')

let e: Engine
beforeAll(() => { e = startEngine() })
afterAll(() => { e.dispose() })

async function tree(s: TestScene): Promise<SceneTreeNode> {
  const r = okOf(await e.call('getSceneTree', { sceneId: s.sceneId }))
  if (!r.tree) throw new Error('no scene tree')
  return r.tree
}

function flatten(n: SceneTreeNode): SceneTreeNode[] {
  return [n, ...(n.children ?? []).flatMap(flatten)]
}

async function node(s: TestScene, name: string): Promise<SceneTreeNode> {
  const found = flatten(await tree(s)).find((n) => n.name === name)
  if (!found) throw new Error(`no node named ${name}`)
  return found
}

const nodeType = (n: SceneTreeNode) => (n.type === 'object' ? 'object' : 'renderer')

async function prop(s: TestScene, n: SceneTreeNode, key: string): Promise<unknown> {
  const r = okOf(await e.call('getGenericProps', { sceneId: s.sceneId, nodeId: n.id, nodeType: nodeType(n) }))
  return r.entries.find((p) => p.key === key)?.value
}

/** Every object and renderer with all its properties, without uids. */
async function snapshot(s: TestScene) {
  const out: unknown[] = []
  for (const n of flatten(await tree(s))) {
    if (n.type === 'scene') continue
    const r = okOf(await e.call('getGenericProps', { sceneId: s.sceneId, nodeId: n.id, nodeType: nodeType(n) }))
    out.push({
      name: n.name,
      className: n.className,
      visible: n.visible,
      props: r.entries.filter((p) => !/uids?$|^ui_order$|^src$/.test(p.key)).map((p) => [p.key, p.value]),
    })
  }
  return out
}

/** A scene with crambin and one plain renderer `lines` on it. */
async function crambin(): Promise<TestScene> {
  const s = await e.newScene()
  await e.console('native', s, `load ${CRAMBIN}\ncreate_renderer 1CRN, simple, lines`)
  return s
}

async function atoms(s: TestScene, molName: string, selStr = '*'): Promise<number | null> {
  const molId = (await node(s, molName)).id
  return (await e.call('getSelHitCount', { sceneId: s.sceneId, molId, selStr })).count
}

describe('services', () => {
  it('a width per selection is one undo step, on a paint scheme made for it', async () => {
    const s = await crambin()
    await e.console('native', s, 'create_renderer 1CRN, tube, tube')
    const rendId = (await node(s, 'tube')).id
    const run = async (op: string, args: Record<string, unknown>) => e.op(s, op, { rendId, ...args })
    const entries = async () => (await run('list_scalar_paint', {}) as { data?: { entries: unknown[] } }).data?.entries

    expect((await run('add_scalar_paint', { selection: 'resi 1:10', value: 1 })).ok).toBe(true)
    expect((await run('add_scalar_paint', { selection: 'resi 5', value: 2 })).ok).toBe(true)
    // The later one is first, over the other.
    expect(await entries()).toEqual([
      { number: 1, selStr: 'resi 5', value: 2 },
      { number: 2, selStr: 'resi 1:10', value: 1 },
    ])
    await e.console('native', s, 'undo')
    expect(await entries()).toHaveLength(1)
    await e.console('native', s, 'undo')
    expect(await entries()).toEqual([])

    // A scheme of another kind is not thrown away by an entry.
    expect((await run('set_scalar_scheme', { scheme: 'bfac' })).ok).toBe(true)
    expect((await run('add_scalar_paint', { selection: 'resi 5', value: 2 })).ok).toBe(false)
    await e.console('native', s, 'set_prop 1CRN/tube.width_scheme.lowval, 0.5')
    expect(await prop(s, await node(s, 'tube'), 'width_scheme.lowval')).toBe(0.5)
  })

  it('the inspector tells every kind of scalar scheme from the property list', async () => {
    const s = await crambin()
    await e.console('native', s, 'create_renderer 1CRN, tube, tube')
    const rend = await node(s, 'tube')
    for (const scheme of SCALAR_SCHEME_IDS) {
      okOf(await e.call('setScalarScheme', { sceneId: s.sceneId, rendId: rend.id, scheme }))
      const { entries } = okOf(await e.call('getGenericProps', { sceneId: s.sceneId, nodeId: rend.id, nodeType: 'renderer' }))
      const get = (key: string) => entries.find((p) => p.key === key)
      expect(scalarKind({ get, value: (key: string) => get(key)?.value } as PropCtx, 'width_scheme')).toBe(scheme)
    }
  })

  it('a scalar entry moves, and several go, in one undo step each', async () => {
    const s = await crambin()
    await e.console('native', s, 'create_renderer 1CRN, tube, tube')
    const at = { sceneId: s.sceneId, rendId: (await node(s, 'tube')).id }
    const values = async () => okOf(await e.call('listScalarPaint', at)).entries.map((x) => x.value)
    for (const [idx, value] of [1, 2, 3].entries()) {
      okOf(await e.call('editScalarPaint', { ...at, edit: { kind: 'add', idx, selStr: 'resi 5', value } }))
    }
    okOf(await e.call('editScalarPaint', { ...at, edit: { kind: 'move', idx: 0, toIdx: 2 } }))
    expect(await values()).toEqual([2, 3, 1])
    okOf(await e.call('editScalarPaint', { ...at, edit: { kind: 'remove', idxs: [0, 2] } }))
    expect(await values()).toEqual([3])
    await e.console('native', s, 'undo')
    expect(await values()).toEqual([2, 3, 1])
    await e.console('native', s, 'undo')
    expect(await values()).toEqual([1, 2, 3])
  })

  it('finds whether an atom property has a number, for the warning in the inspector', async () => {
    const s = await e.newScene()
    await e.console('native', s, `load ${join(TEST_DATA, 'test_chg1.sdf')}\ncreate_renderer test_chg1, cpk, cpk`)
    const at = { sceneId: s.sceneId, rendId: (await node(s, 'cpk')).id }
    expect(await e.call('checkScalarAtomProp', { ...at, name: 'formal_charge' })).toEqual({ ok: true, found: true })
    expect(await e.call('checkScalarAtomProp', { ...at, name: 'nosuch' })).toEqual({ ok: true, found: false })
  })

  it('a property write is one undo step, and undo restores it', async () => {
    const s = await crambin()
    const rend = await node(s, 'lines')
    const before = await prop(s, rend, 'width')
    const set = await e.call('setGenericProp', {
      sceneId: s.sceneId, nodeId: rend.id, nodeType: 'renderer',
      propName: 'width', op: 'set', valueType: 'real', value: 3.5,
    })
    expect(set.ok).toBe(true)
    expect(await prop(s, rend, 'width')).toBe(3.5)
    await e.call('undo', { sceneId: s.sceneId })
    expect(await prop(s, rend, 'width')).toBe(before)
    expect((await node(s, 'lines')).id).toBe(rend.id)
  })

  it('a selection string compiles and counts the atoms it names', async () => {
    const s = await crambin()
    expect(await atoms(s, '1CRN', 'resn CYS & name SG')).toBe(6)
    expect(await atoms(s, '1CRN', 'name (')).toBeNull()
  })

  it('a coloring mode replaces the coloring object of a renderer', async () => {
    const s = await crambin()
    const rendId = (await node(s, 'lines')).id
    const set = await e.call('setRendererColoring', {
      sceneId: s.sceneId, rendId, coloringId: 'paint-type-rainbow',
    })
    expect(set.ok).toBe(true)
    const state = okOf(await e.call('getRendererColoringState', { sceneId: s.sceneId, rendId }))
    expect(state.className).toBe('RainbowColoring')
    expect(state.rainbowParams?.mode).toBe('mol')
  })

  it('a saved scene reads back with the same nodes and properties', async () => {
    const s = await crambin()
    await e.console('native', s, 'set_node_prop 1CRN/lines, width, 2.5')
    const filePath = join(e.tmp, 'saved.qsc')
    expect((await e.call('saveScene', { ...s, filePath, options: { embedAll: true } })).ok).toBe(true)
    const opened = await e.call('openSceneFile', { filePath, dpr: 1 })
    if (!opened.ok) throw new Error(opened.error)
    const back = { sceneId: opened.scene_uid, viewId: opened.view_uid }
    expect(await snapshot(back)).toEqual(await snapshot(s))
  })
})

describe('ops', () => {
  it('molecule edits change the atoms, and undo takes back one op at a time', async () => {
    const s = await crambin()
    await e.console('native', s, 'rename_chain 1CRN, resi 1:10, B')
    await e.console('native', s, 'delete_atoms 1CRN, chain A')
    expect(await atoms(s, '1CRN')).toBe(70)
    await e.call('undo', { sceneId: s.sceneId })
    expect(await atoms(s, '1CRN')).toBe(327)
    expect(await atoms(s, '1CRN', 'chain B')).toBe(70)
    await e.call('undo', { sceneId: s.sceneId })
    expect(await atoms(s, '1CRN', 'chain B')).toBe(0)
  })

  // The C++ setter throws, with an empty message, for a property the
  // colouring does not have; the caller must still be told what went wrong.
  it('a write the library refuses comes back as a failure with a reason', async () => {
    const s = await crambin()
    const lines = (await node(s, 'lines')).id
    const res = await e.op(s, 'set_coloring_prop', { nodeId: lines, nodeType: 'renderer', prop: 'no_such_prop', value: '1' })
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining('no_such_prop') })
  })

  it('a distance is the one the coordinates give', async () => {
    const s = await e.newScene()
    const said = await e.console('chimerax', s, `open ${CRAMBIN}\ndistance #1:1@CA #1:2@CA`)
    expect(said).toContain('3.794')
  })
})

describe('action log', () => {
  it('GUI edits written to qax replay to the same scene', async () => {
    const [a, b] = [await crambin(), await crambin()]
    const loaded = (await steps(a)).length
    const mol = (await node(a, '1CRN')).id
    const lines = (await node(a, 'lines')).id
    const at = { sceneId: a.sceneId }

    const results = {
      prop: await e.call('setGenericProp', {
        ...at, nodeId: lines, nodeType: 'renderer', propName: 'width', op: 'set', valueType: 'real', value: 4,
      }),
      coloring: await e.call('setRendererColoring', { ...at, rendId: lines, coloringId: 'paint-type-bfac' }),
      sel: await e.call('applyMolSelString', { ...at, molId: mol, selStr: 'resi 1:10' }),
      rendSel: await e.call('setRendererSelection', { ...at, rendId: lines, selKind: 'current' }),
      visible: await e.call('setNodeVisible', { ...at, nodeId: lines, nodeType: 'renderer', visible: false }),
      rename: await e.call('renameNode', { ...at, nodeId: lines, nodeType: 'renderer', newName: 'renamed' }),
    }
    for (const [what, r] of Object.entries(results)) expect(r.ok, what).toBe(true)

    const filePath = join(e.tmp, 'steps.qax')
    const stepIds = (await steps(a)).slice(loaded).map((x) => x.id)
    const written = await e.call('exportActionSteps', { ...at, stepIds, filePath })
    expect(written).toMatchObject({ ok: true, count: stepIds.length })
    await e.console('native', b, `run ${filePath}`)
    expect(await snapshot(b)).toEqual(await snapshot(a))
  })

  async function steps(s: TestScene) {
    const r = await e.call('getActionSteps', { sceneId: s.sceneId })
    if (!r.ok) throw new Error(r.error)
    return r.steps
  }
})

describe('the window around the engine', () => {
  // A scene command stops the worker call; the window makes the scene and
  // the rest of the text is sent again, against the new scene.
  it('a scene command splits a submission, and the rest runs in the new scene', async () => {
    await e.submit('native', `load ${CRAMBIN}`)
    const first = e.activeScene()!
    await e.submit('native', `create_scene second\nload ${CRAMBIN}\ndelete_atoms 1CRN, resi 1:10`)
    const second = e.activeScene()!
    expect(second.sceneId).not.toBe(first.sceneId)
    expect((await e.tabs.list()).map((s) => s.name)).toContain('second')
    expect(await atoms(second, '1CRN')).toBeLessThan(327)
    expect(await atoms(first, '1CRN')).toBe(327)
  })
})

describe('the stand-in window', () => {
  // The headless command line has no tab to unmount, so its window closes
  // the view itself; a session that opens and closes scenes must not keep them.
  it('closing a scene destroys it in the engine', async () => {
    await e.submit('native', 'create_scene gone')
    const s = e.activeScene()!
    await e.submit('native', 'close_scene')
    expect((await e.tabs.list()).some((t) => t.sceneId === s.sceneId)).toBe(false)
    const alive = await e.inWorker((ctx) => {
      try {
        return ctx.sceMgr.getScene(s.sceneId) != null
      } catch {
        return false
      }
    })
    expect(alive).toBe(false)
  })
})

describe('an engine with no display', () => {
  // The image exporters draw the scene off screen; with nothing to draw
  // with, the attempt crashes the process. Headless scripts reach this
  // through `png` and `save x.png`, so it has to be an error that says what
  // to use instead.
  it('refuses an image export and writes no file', async () => {
    const s = await crambin()
    const filePath = join(e.tmp, 'view.png')
    const res = await e.op(s, 'export_scene', { path: filePath, format: 'png' })
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining('render') })
    expect(existsSync(filePath)).toBe(false)
  })

  // The service's refusal is the first guard. Behind it the engine itself
  // must fail with an exception, not take the process down, when an image
  // exporter is used on a view that is shown nowhere.
  it('the image exporter itself throws on a view with nothing to draw with', async () => {
    const s = await crambin()
    const thrown = await e.inWorker((ctx) => {
      const exporter = ctx.strMgr.createHandler('png', 2) as unknown as {
        width: number; height: number
        attach: (scene: unknown) => void; detach: () => void; setPath: (p: string) => void; beginWrite: () => void
      }
      exporter.width = 64
      exporter.height = 36
      exporter.attach(ctx.sceMgr.getScene(s.sceneId))
      try {
        exporter.setPath(join(e.tmp, 'direct.png'))
        exporter.beginWrite()
        return null
      } catch (err) {
        return String(err)
      } finally {
        exporter.detach()
      }
    })
    expect(thrown).toMatch(/cannot render off screen/)
  })

  // What a headless script is run for. Skipped where libcuemol2 was built
  // without the ray tracer (a local build without `task install_umbreon`).
  it('ray-traces a view that was never on screen', async (ctx) => {
    const exporters = await e.call('getAvailableSceneExporters', undefined)
    if (!exporters.ok || !exporters.names.includes('umbreon')) return ctx.skip()
    const s = await crambin()
    await e.resizeView(s, 320, 180)
    const filePath = join(e.tmp, 'ray.png')
    const res = await e.op(s, 'render_image', { fileName: filePath, width: 64, height: 36, style: null })
    expect(res.ok, res.ok ? '' : res.error).toBe(true)
    expect(statSync(filePath).size).toBeGreaterThan(0)
  }, 60_000)
})

describe('completion', () => {
  /** What Tab offers (or completes the line to) after `line`, in the native dialect. */
  async function tab(s: TestScene, line: string): Promise<string[]> {
    const res = await e.complete('native', s, line)
    return res.candidates?.map((c) => c.label) ?? (res.replacement === null ? [] : [res.replacement])
  }

  // The candidates are read from the scene on every Tab: names of what is
  // in it, colours it defines, and the levels of a property path.
  it('offers the names in the scene, by the kind the argument takes', async () => {
    const s = await crambin()
    await e.console('native', s, `load ${CRAMBIN}, name=second\ndefine_color mycolour, #ff0000`)
    expect(await tab(s, 'delete_atoms ')).toEqual(expect.arrayContaining(['1CRN', 'second']))
    expect(await tab(s, 'set_default_color 1CRN/lines, myc')).toEqual(['set_default_color 1CRN/lines, mycolour'])
    expect(await tab(s, 'set_prop 1CRN/lines.')).toContain('1CRN/lines.width')
  })
})

describe('a console submission', () => {
  // Everything a submission does is one undo step, also when it runs a
  // script file; a command that fails stops it, and what ran stays.
  it('is one undo step, script file included, and stops at the first failure', async () => {
    const s = await crambin()
    const script = join(e.tmp, 'edits.cue')
    writeFileSync(script, 'delete_atoms 1CRN, resi 1:5\ndelete_atoms 1CRN, resi 6:10\n')
    await e.console('native', s, `rename_chain 1CRN, resi 40:46, B\nrun ${script}`)
    expect(await atoms(s, '1CRN', 'resi 1:10')).toBe(0)
    await e.call('undo', { sceneId: s.sceneId })
    expect(await atoms(s, '1CRN', 'resi 1:10')).toBeGreaterThan(0)
    expect(await atoms(s, '1CRN', 'chain B')).toBe(0)

    await expect(e.console('native', s, 'delete_atoms 1CRN, resi 1:5\nno_such_command\ndelete_atoms 1CRN, resi 6:10')).rejects.toThrow(/no_such_command/)
    expect(await atoms(s, '1CRN', 'resi 1:5')).toBe(0)
    expect(await atoms(s, '1CRN', 'resi 6:10')).toBeGreaterThan(0)
  })
})

describe('files through a dialect', () => {
  // Each dialect reads and writes files with its own command, and a scene
  // file is opened by the window, not the worker. One path per dialect:
  // a molecule in (plain and gzip-compressed), part of it out, the scene
  // out, and the scene back in a new tab. Two readers claim .cif.gz, so its
  // content decides, read through the decompressor. Compressed here: the
  // repository's own .gz sample is in Git LFS, which CI does not fetch.
  const cases = [
    { dialect: 'pymol', load: 'load', savePart: (f: string) => `save ${f}, resi 1-10` },
    { dialect: 'chimerax', load: 'open', savePart: (f: string) => `select #1:1-10\nsave ${f} models #1 selectedOnly true` },
  ]
  for (const c of cases) {
    it(`${c.dialect}: load, save a part, save the scene and open it again`, async () => {
      const gz = join(e.tmp, `${c.dialect}.cif.gz`)
      writeFileSync(gz, gzipSync(readFileSync(join(TEST_DATA, '1crn.cif'))))
      const part = join(e.tmp, `${c.dialect}-part.pdb`)
      const qsc = join(e.tmp, `${c.dialect}.qsc`)

      await e.tabs.create()
      const first = e.activeScene()!
      await e.submit(c.dialect, `${c.load} ${CRAMBIN}\n${c.load} ${gz}\n${c.savePart(part)}`)
      // Saving the scene resets its undo history, so it is a submission of its own.
      // The scene remembers the format it was last written in; a console names none.
      await e.op(first, 'save_scene', { path: join(e.tmp, `${c.dialect}-qdf0.qsc`), version: 'QDF0' })
      await e.submit(c.dialect, `save ${qsc}`)
      expect(readFileSync(qsc, 'latin1')).toMatch(/<qsc_opts[^>]*version="QDF0"/)
      const names = flatten(await tree(first)).filter((n) => n.type === 'object').map((n) => n.name)
      expect(names).toHaveLength(2)
      expect(await atoms(first, names[1])).toBe(327)

      await e.submit(c.dialect, `${c.load} ${part}`)
      const partName = flatten(await tree(first)).filter((n) => n.type === 'object').map((n) => n.name)[2]
      expect(await atoms(first, partName)).toBe(70)
      expect(await atoms(first, names[0])).toBe(327)

      await e.submit(c.dialect, `${c.load} ${qsc}`)
      const reopened = e.activeScene()!
      expect(reopened.sceneId).not.toBe(first.sceneId)
      expect(flatten(await tree(reopened)).filter((n) => n.type === 'object').map((n) => n.name)).toEqual(names)
    })
  }
})

describe('console dialects', () => {
  /** How many atoms each drawn renderer type shows, leaving out those that show none. */
  async function shownAtoms(s: TestScene): Promise<Record<string, number>> {
    const molId = (await node(s, '1CRN')).id
    const out: Record<string, number> = {}
    for (const n of flatten(await tree(s))) {
      if (n.type !== 'renderer' || !n.effectiveVisible || n.className === '*selection') continue
      const selStr = String(await prop(s, n, 'sel'))
      const { count } = await e.call('getSelHitCount', { sceneId: s.sceneId, molId, selStr })
      if (count) out[n.className] = (out[n.className] ?? 0) + count
    }
    return out
  }

  // The same request in each language: the first ten residues as a ribbon and
  // nothing else.
  it.each([
    ['native', [
      `load ${CRAMBIN}`,
      'set_visible 1CRN/defaultpym_1, false',
      'create_renderer 1CRN, ribbon, r, resi 1:10',
    ]],
    ['pymol', [`load ${CRAMBIN}`, 'hide everything', 'show cartoon, resi 1-10']],
    ['chimerax', [`open ${CRAMBIN}`, 'hide atoms', 'hide cartoons', 'show :1-10 cartoons']],
  ])('a %s script draws the same residues', async (dialect, lines) => {
    const s = await e.newScene()
    await e.console(dialect, s, lines.join('\n'))
    expect(await shownAtoms(s)).toEqual({ ribbon: 70 })
  })

  // A script sets before it shows; both orders have to give the same balls.
  it('pymol: hydrogens of a ball-and-stick get smaller balls, set before or after the show', async () => {
    const SCALE = 'set sphere_scale, 0.25\nset sphere_scale, 0.1, elem H'
    const BALLS = 'set stick_radius, 0.1\nset stick_ball, 1\nset stick_ball_ratio, -5'
    const SHOW = 'show spheres\nshow sticks'
    for (const lines of [[SCALE, BALLS, SHOW], [SHOW, BALLS, SCALE]]) {
      const s = await e.newScene()
      await e.console('pymol', s, [`load ${join(TEST_DATA, 'test1.sdf')}`, 'hide everything', ...lines].join('\n'))
      const spheres = await node(s, 'pym:spheres')
      expect(await prop(s, spheres, 'vdwr_C')).toBeCloseTo(0.425)
      const { entries } = okOf(await e.call('listScalarPaint', { sceneId: s.sceneId, rendId: spheres.id }))
      expect(entries).toHaveLength(1)
      expect(entries[0].value).toBeCloseTo(0.12)
      expect(await atoms(s, 'test1', entries[0].selStr)).toBe(await atoms(s, 'test1', 'elem H'))

      const sticks = await node(s, 'pym:sticks')
      // Stick radius x ratio x vdW, and x stick_h_scale (0.4) for hydrogen.
      expect(await prop(s, sticks, 'sphr_scheme.val_C')).toBeCloseTo(0.85)
      expect(await prop(s, sticks, 'sphr_scheme.val_H')).toBeCloseTo(0.24)
    }
  })

  /** The radius each atom selected is drawn with: its first entry's, else null. */
  async function ownRadii(s: TestScene, molName: string, rendName: string, sels: string[]): Promise<(number | null)[]> {
    const { entries } = okOf(await e.call('listScalarPaint', { sceneId: s.sceneId, rendId: (await node(s, rendName)).id }))
    return Promise.all(sels.map(async (sel) => {
      for (const x of entries) if (await atoms(s, molName, `(${sel}) and (${x.selStr})`)) return Number(x.value.toFixed(4))
      return null
    }))
  }

  it('pymol: alter vdw and sphere_scale multiply, whichever comes first', async () => {
    const ALTER = 'alter resi 1, vdw=1.0\nalter resi 1-2 and name CA, vdw=vdw*2'
    const SCALE = 'set sphere_scale, 0.5\nset sphere_scale, 0.1, resi 2'
    for (const lines of [['show spheres', ALTER, SCALE], [SCALE, ALTER, 'show spheres']]) {
      const s = await e.newScene()
      await e.console('pymol', s, [`load ${CRAMBIN}`, 'hide everything', ...lines].join('\n'))
      expect(await ownRadii(s, '1CRN', 'pym:spheres', ['resi 1 and name CB', 'resi 1 and name CA', 'resi 2 and name CA', 'resi 2 and name N', 'resi 3']))
        .toEqual([0.5, 1, 0.34, 0.155, null])
    }
  })

  it('chimerax: size atomRadius sets, changes and resets the radius of part of a model', async () => {
    const s = await e.newScene()
    await e.console('chimerax', s, `open ${CRAMBIN}\nsize :1-2 atomRadius 1\nsize :2-3 atomRadius +0.5`)
    const sels = ['resi 1', 'resi 2', 'resi 3 and name CA', 'resi 4']
    expect(await ownRadii(s, '1CRN', 'chx:sphere', sels)).toEqual([1, 1.5, 2.2, null])
    expect(await ownRadii(s, '1CRN', 'chx:ball', sels)).toEqual([0.3, 0.45, 0.66, null])
    await e.console('chimerax', s, 'size :2 atomRadius default')
    expect(await ownRadii(s, '1CRN', 'chx:sphere', ['resi 2 and name CA'])).toEqual([1.7])
    await e.console('chimerax', s, 'size atomRadius default')
    expect(await ownRadii(s, '1CRN', 'chx:sphere', sels)).toEqual([null, null, null, null])
  })
})
