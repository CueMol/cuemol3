/**
 * @file worker/integration/joins.itest.ts
 * @description What the C++ library emits, read by the service that parses it.
 *
 * The services turn malformed JSON into an empty list, and their unit tests
 * parse hand-written samples, so a key renamed in C++ would only show as an
 * empty panel. Each case here runs one producer on a real structure and
 * expects values known from the file: one case per JSON, not per value.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SCENE_AA_QUALITY_AXIS, SCENE_AO_PRESET_AXIS, sceneStepOf } from '@renderer/data/sceneQualityPresets'
import type { SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes'
import { okOf } from '@renderer/worker/testing'
import type { GetSeqPanelDataResult } from '@plugins/sequence/worker/getSeqPanelData'
import type { TrajectoryState } from '@plugins/mdtools/worker/trajectory'
import { writeCcp4 } from './opMatrix'
import { startEngine, TEST_DATA, type Engine, type TestScene } from './startEngine'

const CRAMBIN = join(TEST_DATA, '1CRN.pdb')
const CA = (resid: string) => ({ chain: 'A', resid, atomName: 'CA' })

let e: Engine
beforeAll(() => { e = startEngine() })
afterAll(() => { e.dispose() })

async function objects(s: TestScene): Promise<SceneTreeNode[]> {
  const { tree } = okOf(await e.call('getSceneTree', { sceneId: s.sceneId }))
  if (!tree) throw new Error('no scene tree')
  return tree.children
}

/** Run an op and return its data; throws when it fails. */
async function run(s: TestScene, op: string, input: Record<string, unknown>): Promise<unknown> {
  const res = await e.op(s, op, input)
  if (!res.ok) throw new Error(`${op}: ${res.error}`)
  return res.data
}

/** A new scene with one file in it, drawn by one renderer. */
async function sceneOf(path: string, rendererType = 'simple', op = 'load_file', args = {}) {
  const s = await e.newScene()
  await run(s, op, { path, rendererType, rendererName: 'rend', ...args })
  const obj = (await objects(s))[0]
  const rendId = obj.children.find((n) => n.name === 'rend')!.id
  return { ...s, molId: obj.id, rendId }
}

describe('a molecule', () => {
  it('lists its chains, residues and atoms', async () => {
    const { sceneId, molId } = await sceneOf(CRAMBIN)
    expect(okOf(await e.call('getMolChains', { sceneId, molId })).chains).toEqual([{ name: 'A' }])

    await e.call('applyMolSelString', { sceneId, molId, selStr: 'resi 46' })
    const { residues } = okOf(await e.call('getMolResidues', { sceneId, molId, chainName: 'A' }))
    expect(residues).toHaveLength(46)
    expect(residues[0]).toEqual({ index: '1', name: 'THR', single: 'T', sel: false })
    expect(residues[45]).toEqual({ index: '46', name: 'ASN', single: 'N', sel: true })

    const { atoms } = okOf(await e.call('getMolAtoms', { sceneId, molId, chainName: 'A', residueIndex: '1' }))
    expect(atoms.map((a) => `${a.name}:${a.elem}`).sort()).toEqual(['C:C', 'CA:C', 'CB:C', 'CG2:C', 'N:N', 'O:O', 'OG1:O'])
    expect(new Set(atoms.map((a) => a.id)).size).toBe(7)
  })

  it('lists its non-standard bonds: the disulfides of the file and one added', async () => {
    const s = await sceneOf(CRAMBIN)
    await run(s, 'add_bond', { objId: s.molId, atoms: [CA('1'), CA('10')] })
    const { bonds } = await e.call('bondEditListBonds', { sceneId: s.sceneId, molId: s.molId })
    const text = bonds.map((pair) => pair.map((a) => `${a.chain} ${a.resn} ${a.resid} ${a.aname}`).join(' - '))
    expect(text.sort()).toEqual([
      'A CYS 16 SG - A CYS 26 SG',
      'A CYS 3 SG - A CYS 40 SG',
      'A CYS 4 SG - A CYS 32 SG',
      'A THR 1 CA - A ARG 10 CA',
    ])
    expect(bonds.flat().every((a) => typeof a.aid === 'number')).toBe(true)
  })

  it('lists the frames of a morph, the base structure first', async () => {
    const s = await sceneOf(CRAMBIN)
    const file = join(TEST_DATA, '1crn_af2_1.pdb')
    await run(s, 'add_morph_frame', { objId: s.molId, file })
    const objId = (await objects(s))[0].id // a molecule turned into a morph is a new object
    const res = okOf(await e.call('getMorphFrames', { sceneId: s.sceneId, objId }))
    expect(res.isMorphMol).toBe(true)
    expect(res.frames).toEqual([
      { name: '(this)', src: '', isThis: true },
      { name: '1crn_af2_1.pdb', src: file, isThis: false },
    ])
  })
})

describe('a molecule on the screen', () => {
  it('answers a click with the atom under it, and nothing beside the molecule', async () => {
    const s = await sceneOf(CRAMBIN, 'cpk')
    // No window sized this view, and without a GPU the CPU hit test answers.
    await e.resizeView(s, 400, 400)
    await run(s, 'orient_view', { objId: s.molId, selection: '*' })
    const hits = []
    for (let i = 0; i < 64; i++) {
      hits.push((await e.call('naviHover', { viewId: s.viewId, x: 100 + 30 * (i % 8), y: 100 + 30 * (i >> 3) })).raw)
    }
    const hit = hits.find((h) => h !== undefined)!
    const { info } = okOf(await e.call('getMolStructInfo', {
      ...s, target: { kind: 'atom', chain: 'A', index: hit.message.split(' ')[2], atomId: hit.atom_id },
    }))
    expect(hit).toMatchObject({
      objtype: 'MolCoord', obj_id: s.molId, obj_name: '1CRN', rend_id: s.rendId, rend_name: 'rend', rendtype: 'cpk',
      sel: `aid ${hit.atom_id}`,
    })
    // The hit rounds to two decimals.
    expect(info).toMatchObject({ pos: [hit.x, hit.y, hit.z].map((v) => expect.closeTo(v, 1)) })
    expect(await e.call('naviHover', { viewId: s.viewId, x: 1, y: 1 })).toEqual({ hit: false })
  })

  it('is listed by the sequence panel, a row per chain', async () => {
    const s = await sceneOf(CRAMBIN)
    const { rows } = await e.plugin('sequence.getSeqPanelData', { sceneId: s.sceneId }) as GetSeqPanelDataResult
    expect(rows).toMatchObject([{ molUid: s.molId, molName: '1CRN', chainName: 'A' }])
    expect(rows[0].residues).toHaveLength(46)
    expect(rows[0].residues[0]).toEqual({ index: '1', name: 'THR', single: 'T', sel: false })
  })

  it('reports how well another one was laid on it', async () => {
    const s = await sceneOf(CRAMBIN)
    await run(s, 'load_file', { path: join(TEST_DATA, '1crn_af2_1.pdb'), rendererType: 'simple', rendererName: 'moving' })
    const { stats } = okOf(await e.call('superposeMol', {
      ...s, algo: 'LSQ', refObjId: s.molId, refSel: 'name CA', movObjId: (await objects(s))[1].id, movSel: 'name CA', useprop: false, autoRecenter: false,
    }))
    expect(stats).toMatchObject({ algo: 'LSQ', nalgn: 46 })
    expect(stats!.rmsd).toBeCloseTo(0.91, 2)
  })
})

describe('a map', () => {
  it('gives its gradient and its histogram', async () => {
    const s = await sceneOf(writeCcp4(join(e.tmp, 'blob.ccp4')), 'contour')
    okOf(await e.call('setMultiGradNodes', {
      ...s, mode: 'commit', nodes: [{ value: 0, color: '#ff0000' }, { value: 0.5, color: '#0000ff' }],
    }))
    const state = okOf(await e.call('getMultiGradState', s))
    expect(state.nodes).toMatchObject([{ value: 0, hex: '#FF0000' }, { value: 0.5, hex: '#0000FF' }])
    // Every one of the 8^3 voxels lies between 0 and 1.
    const h = okOf(await e.call('getMapHistogram', { ...s, min: 0, max: 1, nbins: 4 }))
    expect(h.histo).toHaveLength(4)
    expect(h.histo.reduce((a, b) => a + b)).toBe(512)
    expect(h.nmax).toBe(Math.max(...h.histo))
  })

  it('takes its level from a volume to enclose, and says what a level encloses', async () => {
    const s = await sceneOf(writeCcp4(join(e.tmp, 'vol.ccp4')), 'contour')
    okOf(await e.call('setGenericProp', { sceneId: s.sceneId, nodeId: s.molId, nodeType: 'object', propName: 'map_type', op: 'set', valueType: 'enum', value: 'em' }))
    const total = okOf(await e.call('getMapLevelUnits', { ...s, levels: [-1e9] })).volume[0]
    okOf(await e.call('setMapLevelByVolume', { ...s, volume: total / 4 }))
    const state = (await e.call('getMapRendererState', s)).state!
    // The contour encloses at least the volume asked for, and not the whole map.
    expect(state.enclosedVolume).toBeGreaterThanOrEqual(total / 4)
    expect(state.enclosedVolume).toBeLessThan(total)
    const units = okOf(await e.call('getMapLevelUnits', { ...s, levels: [state.level] }))
    expect(units.volume[0]).toBeCloseTo(state.enclosedVolume!, 6)
    expect(units.percent[0]).toBeCloseTo(100 * state.enclosedVolume! / total, 6)
  })
})

describe('what every scene can choose from', () => {
  it('the space groups of a crystal system and the materials', async () => {
    expect((await e.call('getSpaceGroupNames', { lattice: 'TRICLINIC' })).items).toEqual([{ id: 1, cname: 'P 1' }, { id: 2, cname: 'P -1' }])
    expect((await e.call('getMaterialNames', { sceneId: 0 })).names).toEqual(expect.arrayContaining(['default', 'matte']))
  })
})

describe('a scene', () => {
  it('starts on a step of each quality preset', async () => {
    const { sceneId } = await e.newScene()
    const { entries } = okOf(await e.call('getGenericProps', { sceneId, nodeId: sceneId, nodeType: 'scene' }))
    const read = (key: string) => entries.find((p) => p.key === key)?.value
    expect(sceneStepOf(SCENE_AO_PRESET_AXIS, read)).toBe('medium')
    expect(sceneStepOf(SCENE_AA_QUALITY_AXIS, read)).toBe('standard')
  })

  it('has a tree with the grouped renderers under their group', async () => {
    const { sceneId, viewId, molId, rendId } = await sceneOf(CRAMBIN)
    await run({ sceneId, viewId }, 'create_renderer', { objId: molId, rendererType: 'ballstick', name: 'sticks' })
    await run({ sceneId, viewId }, 'create_group', { objId: molId, name: 'grp' })
    const sticks = (await objects({ sceneId, viewId }))[0].children.find((n) => n.name === 'sticks')!
    okOf(await e.call('setGenericProp', {
      sceneId, nodeId: sticks.id, nodeType: 'renderer', propName: 'group', op: 'set', valueType: 'string', value: 'grp',
    }))
    okOf(await e.call('setNodeVisible', { sceneId, nodeId: sticks.id, nodeType: 'renderer', visible: false }))

    const mols = await objects({ sceneId, viewId })
    expect(mols).toMatchObject([{ id: molId, name: '1CRN', type: 'object', className: 'MolCoord', visible: true }])
    const rends = mols[0].children
    expect(rends.map((n) => n.name)).not.toContain('sticks')
    expect(rends.find((n) => n.id === rendId)).toMatchObject({ type: 'renderer', className: 'simple', visible: true, children: [] })
    expect(rends.find((n) => n.name === 'grp')).toMatchObject({
      type: 'rendGroup',
      className: '*group',
      children: [{ id: sticks.id, name: 'sticks', type: 'renderer', className: 'ballstick', visible: false }],
    })
    // The slots order the rows, so each has one of its own, in list order.
    const slots = rends.map((n) => n.uiOrder)
    expect(slots).toEqual([...new Set(slots)].sort((a, b) => a - b))
  })

  it('reports the choices, the default and the state of an enum property', async () => {
    const { sceneId, rendId } = await sceneOf(CRAMBIN, 'ballstick')
    const at = { sceneId, nodeId: rendId, nodeType: 'renderer' as const }
    const read = async (key: string) => okOf(await e.call('getGenericProps', at)).entries.find((p) => p.key === key)
    const declared = { type: 'enum', enumdef: ['off', 'solid', 'surface'], hasdefault: true, defaultValue: 'surface', readonly: false }
    expect(await read('clip_cap_mode')).toMatchObject({ ...declared, value: 'surface', isdefault: true })
    okOf(await e.call('setGenericProp', { ...at, propName: 'clip_cap_mode', op: 'set', valueType: 'enum', value: 'off' }))
    expect(await read('clip_cap_mode')).toMatchObject({ ...declared, value: 'off', isdefault: false })
    // A property of a nested object is a row of its own, under its container.
    expect(await read('coloring')).toMatchObject({ isContainer: true, readonly: true, depth: 0 })
    expect(await read('coloring.col_C')).toMatchObject({ type: 'object<AbstractColor>', readonly: false, depth: 1 })
  })

  it('lists its cameras in order, with the visibility each one captured', async () => {
    const s = await sceneOf(CRAMBIN)
    const rend = { sceneId: s.sceneId, nodeId: s.rendId, nodeType: 'renderer' as const }
    await run(s, 'save_camera', { name: 'plain' })
    okOf(await e.call('setNodeVisible', { ...rend, visible: false }))
    await run(s, 'save_camera', { name: 'captured', withVisibility: true })
    okOf(await e.call('setNodeVisible', { ...rend, visible: true }))

    const nodes = 1 + (await objects(s))[0].children.length // the molecule and its renderers
    const { cameras } = okOf(await e.call('listCameras', { sceneId: s.sceneId }))
    expect(cameras.filter((c) => c.name !== '__current')).toMatchObject([
      { name: 'plain', src: '', visSize: 0 },
      { name: 'captured', src: '', visSize: nodes },
    ])
    expect(cameras.every((c) => c.uiOrder >= 0)).toBe(true)

    const { entries } = okOf(await e.call('getCameraVisFlags', { sceneId: s.sceneId, cameraName: 'captured' }))
    expect(entries).toHaveLength(nodes)
    expect(entries.find((x) => x.tgtId === s.rendId)).toMatchObject({ isObj: false, included: true, visible: false, currentVisible: true })
  })

  it('lists the definitions of a style set, and offers them to a renderer', async () => {
    const s = await sceneOf(CRAMBIN, 'ballstick')
    const { sceneId, rendId } = s
    const path = join(e.tmp, 'mine.xml')
    writeFileSync(path, `<?xml version="1.0" encoding="utf-8"?>
<styles id="mine">
  <color id="mycol" value="#ff8000"/>
  <style id="MineBallStick" type="ballstick" desc="My own" bondw="0.3"/>
</styles>
`)
    await run(s, 'load_style_file', { path })
    await run(s, 'set_style_readonly', { styleSet: 'mine', readonly: false })
    await run(s, 'define_selection', { name: 'mysel', selection: 'resi 1:5', styleSet: 'mine' })

    const { styleSets } = okOf(await e.call('listStyleSets', { sceneId }))
    const mine = styleSets.find((x) => x.name === 'mine')!
    expect(mine).toMatchObject({ scopeId: sceneId, src: path, readonly: false, modified: true })
    expect(styleSets.find((x) => x.name === 'system')).toMatchObject({ scopeId: 0, readonly: true, modified: false })
    expect(okOf(await e.call('getStyleSetContents', { styleSetId: mine.uid }))).toMatchObject({
      name: 'mine',
      colors: [{ name: 'mycol', hex: '#ff8000' }],
      selections: [{ name: 'mysel', value: 'resi 1:5' }],
      styles: [{ name: 'MineBallStick', type: 'ballstick' }],
    })

    expect((await e.call('getNamedColors', { sceneId })).scene).toContainEqual({ name: 'mycol', r: 255, g: 128, b: 0, hex: '#ff8000' })
    expect((await e.call('getSelDefs', { sceneId })).scene).toEqual(['mysel'])
    const { typeStyles } = okOf(await e.call('getRendererStyleEntries', { sceneId, rendId }))
    expect(typeStyles).toContainEqual(expect.objectContaining({ name: 'MineBallStick', label: 'My own' }))
  })

  it('lists what a distance label measures', async () => {
    const s = await sceneOf(CRAMBIN)
    await run(s, 'measure_geometry', { objId: s.molId, atoms: [CA('1'), CA('10')], draw: true, label: 'measure' })
    const label = (await objects(s))[0].children.find((n) => n.name === 'measure')!
    const { entries } = okOf(await e.call('listAtomIntrDefs', { sceneId: s.sceneId, rendId: label.id }))
    expect(entries).toEqual([{ id: 0, mode: 1, atoms: ['A THR 1 CA', 'A ARG 10 CA'] }])
  })

  it('names its undo and redo steps, the next one first', async () => {
    const s = await sceneOf(CRAMBIN)
    const rend = { sceneId: s.sceneId, nodeId: s.rendId, nodeType: 'renderer' as const }
    okOf(await e.call('clearUndoData', { sceneId: s.sceneId }))
    okOf(await e.call('setGenericProp', { ...rend, propName: 'width', op: 'set', valueType: 'real', value: 3 }))
    okOf(await e.call('setNodeVisible', { ...rend, visible: false }))
    await e.call('undo', { sceneId: s.sceneId })
    expect(await e.call('getUndoState', { sceneId: s.sceneId })).toMatchObject({
      canUndo: true,
      canRedo: true,
      undoDescs: ['Change property: width'],
      redoDescs: ['Hide'],
    })
  })
})

describe('files', () => {
  it.each([
    // Two compounds, of 3 and 4 atoms: the second is a chain of its own. The
    // files name no chain, so the readers' default, "_", is the first.
    ['MOL2', 'two_ligands.mol2', 7, ['_', '02__']],
    ['SDF', 'test1.sdf', 37, ['_']],
  ])('a %s file is read whole', async (_format, file, count, chains) => {
    const { sceneId, molId } = await sceneOf(join(TEST_DATA, file))
    expect((await e.call('getSelHitCount', { sceneId, molId, selStr: '*' })).count).toBe(count)
    const read = okOf(await e.call('getMolChains', { sceneId, molId })).chains.map((c) => c.name)
    expect(read.sort()).toEqual([...chains].sort())
  })

  it.each([
    ['load_psf', 'water.psf', 'water.coor', 'W', [26, 27, 28]],
    ['load_amber', 'water.prmtop', 'water.inpcrd', 'A', [1, 2.5, 3]],
  ])('%s takes the atoms from the topology and their places from the coordinate file', async (op, topology, coords, chain, lastAtom) => {
    const { sceneId, molId } = await sceneOf(join(TEST_DATA, topology), 'simple', op, { coordFile: join(TEST_DATA, coords) })
    expect((await e.call('getSelHitCount', { sceneId, molId, selStr: '*' })).count).toBe(3)
    const { info } = okOf(await e.call('getMolStructInfo', { sceneId, molId, target: { kind: 'atom', chain, index: '1', atomId: 2 } }))
    expect(info).toMatchObject({ element: 'H', pos: lastAtom })
  })

  it('a trajectory lists a block per file, each starting where the last one ended', async () => {
    const s = await e.newScene()
    const [dcd, rst] = ['water.dcd', 'water.inpcrd'].map((f) => join(TEST_DATA, f))
    await run(s, 'load_trajectory', { topology: join(TEST_DATA, 'water.prmtop'), paths: [dcd, rst] })
    expect(await run(s, 'list_traj_blocks', { objId: (await objects(s))[0].id })).toMatchObject({
      nframe: 3,
      blocks: [{ src: dcd, nframe: 2, start: 0 }, { src: rst, nframe: 1, start: 2 }],
    })
    const objId = (await objects(s))[0].id
    const state = await e.plugin('mdtools.getTrajectoryState', { sceneId: s.sceneId, objId }) as TrajectoryState
    expect(okOf(state)).toMatchObject({
      nframe: 3, frame: 0,
      blocks: [{ src: dcd, nframe: 2, startIndex: 0, format: 'DCD' }, { src: rst, nframe: 1, startIndex: 2 }],
    })
  })
})

// The scene reader says what it could not load (`getWarnings`), which opening
// a scene passes on: a scene file cut short opens with what was read of it.
describe('a damaged scene file', () => {
  it('opens with a warning about the data that is missing', async () => {
    const s = await sceneOf(CRAMBIN)
    // An edited molecule is saved inside the scene file, after the XML.
    await run(s, 'add_bond', { objId: s.molId, atoms: [CA('1'), CA('10')] })
    const whole = join(e.tmp, 'whole.qsc')
    await run(s, 'save_scene', { path: whole })
    const data = readFileSync(whole)
    const filePath = join(e.tmp, 'cut.qsc')
    writeFileSync(filePath, data.subarray(0, Math.floor(data.length * 2 / 3)))
    const opened = await e.call('openSceneFile', { filePath, dpr: 1 })
    if (!opened.ok) throw new Error(opened.error)
    // Which object, and how much of it there is.
    expect(opened.warnings?.join('\n')).toMatch(/object "1CRN": incomplete molecule data, \d+ of 327 atoms were read/)
  })
})

// timeRefGraph.ts resolves the elements' relative times by the rules of C++
// AnimMgr::resolveRelTime. The timeline shows what it computed; the generic
// properties of an element show what C++ did.
describe('animation times', () => {
  /** Open a scene file with these [name, timeRefName, start, end] elements (whole seconds) and have C++ resolve them. */
  async function resolved(file: string, elements: [string, string, number, number][]) {
    const filePath = join(e.tmp, file)
    const motions = elements.map(([name, ref, start, end]) =>
      `<motion type="SimpleSpin" name="${name}" timeRefName="${ref}" start="${start}" end="${end}"/>`)
    writeFileSync(filePath, `<?xml version="1.0" encoding="utf-8"?>\n<scene>\n<animation length="1">\n${motions.join('\n')}\n</animation>\n</scene>\n`)
    const opened = await e.call('openSceneFile', { filePath, dpr: 1 })
    if (!opened.ok) throw new Error(opened.error)
    const sceneId = opened.scene_uid
    const { uid } = (await e.call('animListTimeline', { sceneId })).elements[0]
    // Reading the file resolves nothing; any edit does.
    okOf(await e.call('setAnimElementProp', { sceneId, uid, prop: 'quadric', value: 0.5 }))

    const timeline = await e.call('animListTimeline', { sceneId })
    const native = []
    for (const el of timeline.elements) {
      const { entries } = okOf(await e.call('getAnimElementGenericProps', { sceneId, uid: el.uid }))
      const ms = (key: string) => Number(entries.find((p) => p.key === key)?.value) * 1000
      native.push([ms('absStart'), ms('absEnd')])
    }
    return { timeline, native, shown: timeline.elements.map((el) => [el.absStartMs, el.absEndMs]) }
  }

  it('are the ones C++ resolves, whatever the order and with a name used twice', async () => {
    // C is listed before the B it follows, and B follows the first of the two A.
    const { timeline, native, shown } = await resolved('chain.qsc', [['C', 'B', 1, 2], ['A', '', 0, 3], ['B', 'A', 2, 4], ['A', '', 5, 6]])
    expect(native).toEqual([[8000, 9000], [0, 3000], [5000, 7000], [5000, 6000]])
    expect(shown).toEqual(native)
    expect(timeline.resolveError).toBeUndefined()
    expect(timeline.mgr.lengthMs).toBe(9000)
  })

  it('are refused by both for a cyclic reference', async () => {
    const { timeline, native } = await resolved('cycle.qsc', [['X', '', 0, 3], ['A', 'B', 0, 1], ['B', 'A', 0, 2]])
    // C++ takes back every time when one element fails, X's too.
    expect(native).toEqual([[0, 0], [0, 0], [0, 0]])
    expect(timeline.elements.map((el) => el.timeRefState)).toEqual(['ok', 'cycle', 'cycle'])
    expect(timeline.resolveError).toContain('A -> B -> A')
  })
})
