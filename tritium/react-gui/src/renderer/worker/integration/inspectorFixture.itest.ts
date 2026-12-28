/**
 * @file worker/integration/inspectorFixture.itest.ts
 * @description Keeps the inspector's property fixture in step with C++.
 *
 * `features/inspector/__fixtures__/rendererProps.json` is what each renderer
 * type reports, and the parity snapshots of the Properties page are drawn from
 * it. A property C++ gains would be missing from every snapshot, so this fails
 * until the fixture is captured again:
 *
 *   CAPTURE_PROPS=1 npm run test:integration -- inspectorFixture
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { GenericPropEntry } from '@renderer/worker/shared/genericProps'
import { parseGenericProps } from '@renderer/worker/server/services/helpers/parseGenericProps'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { startEngine, TEST_DATA, type Engine } from './startEngine'

const FILE = resolve(__dirname, '../../features/inspector/__fixtures__/rendererProps.json')
const MAP_TYPES = ['contour', 'gpu_mapmesh', 'isosurf']
/** Registered only when libcuemol2 is built with OpenGL (the Linux CI build is not). */
const OPENGL_ONLY = 'gpu_mapmesh'

let e: Engine
beforeAll(() => { e = startEngine() })
afterAll(() => { e.dispose() })

/** A fresh renderer of each type: on crambin, or on an empty map. */
function capture(ctx: WorkerContext, sceneId: number, types: string[]): Record<string, GenericPropEntry[]> {
  const scene = ctx.sceMgr.getScene(sceneId)
  const mol = scene.getObjectByName('1CRN')
  const map = ctx.svc.createObj('DensityMap') as unknown as typeof mol
  scene.addObject(map)
  const drawable = map.searchCompatibleRendererNames().split(',')
  const built = types.filter((type) => type !== OPENGL_ONLY || drawable.includes(type))
  return Object.fromEntries(built.map((type) => {
    const json = (MAP_TYPES.includes(type) ? map : mol).createRenderer(type).getPropsJSON()
    // An empty map has no statistics, and inf / nan are not JSON.
    const finite = json.replace(/:\s*-?inf\b/g, ': 1.0').replace(/:\s*-?nan\b/g, ': 0.0')
    return [type, parseGenericProps(JSON.parse(finite))]
  }))
}

it('the fixture lists the properties C++ reports now', async () => {
  const s = await e.newScene()
  await e.op(s, 'load_file', { path: join(TEST_DATA, '1CRN.pdb'), rendererType: 'simple', rendererName: 'lines' })
  const fixture = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, GenericPropEntry[]>
  const reported = await e.inWorker((ctx) => capture(ctx, s.sceneId, Object.keys(fixture)))
  const now = { ...fixture, ...reported }
  if (process.env.CAPTURE_PROPS) writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`)
  const declared = (all: Record<string, GenericPropEntry[]>) =>
    Object.entries(all).flatMap(([type, list]) =>
      list.map((p) => `${type}.${p.key}: ${p.type}${p.readonly ? ' (read only)' : ''} ${p.enumdef?.join('|') ?? ''}`)).sort()
  expect(declared(process.env.CAPTURE_PROPS ? now : fixture)).toEqual(declared(now))
})
