/**
 * @file worker/integration/ops.itest.ts
 * @description Every op, run once on the real C++ library (`opMatrix.ts`).
 *
 * The unit tests hardly call an op's `run`: they test the services it
 * reaches. This is what checks that each op still reaches one, with
 * arguments the service and the library accept.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { allOps } from '@renderer/worker/server/catalog'
import type { SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes'
import { okOf } from '@renderer/worker/testing'
import { NOT_RUN, ROWS, writeCcp4, type Base, type Fixture } from './opMatrix'
import { startEngine, TEST_DATA, type Engine, type TestScene } from './startEngine'

let e: Engine
beforeAll(() => { e = startEngine() })
afterAll(() => { e.dispose() })

const CRAMBIN = join(TEST_DATA, '1CRN.pdb')

/** A new scene holding what `base` names. */
async function sceneFor(base: Base): Promise<TestScene> {
  if (base === 'tab') {
    await e.tabs.create()
    return e.activeScene()!
  }
  const s = await e.newScene()
  if (base === 'mol' || base === 'mols') await e.console('native', s, `load ${CRAMBIN}\ncreate_renderer 1CRN, simple, lines`)
  if (base === 'mols') await e.console('native', s, `load ${CRAMBIN}, name=ref`)
  if (base === 'map') {
    await e.console('native', s, `load ${writeCcp4(join(e.tmp, 'base.ccp4'))}, name=map, rendererType=contour, rendererName=mesh`)
  }
  return s
}

async function nodeIds(s: TestScene): Promise<Map<string, number>> {
  const tree = okOf(await e.call('getSceneTree', { sceneId: s.sceneId })).tree
  const out = new Map<string, number>()
  const walk = (n: SceneTreeNode): void => {
    if (!out.has(n.name)) out.set(n.name, n.id)
    n.children?.forEach(walk)
  }
  if (tree) walk(tree)
  return out
}

describe('the op catalogue', () => {
  it('has a row or a reason for every op', () => {
    const covered = new Set([...ROWS.map((r) => r.op), ...Object.keys(NOT_RUN)])
    // The Python ops depend on the build, and have python.itest.ts.
    expect(allOps().filter((o) => o.group !== 'python').map((o) => o.name).filter((n) => !covered.has(n))).toEqual([])
    // A row or a reason for an op that is gone is a leftover, not coverage.
    const names = new Set(allOps().map((o) => o.name))
    expect([...covered].filter((n) => !names.has(n))).toEqual([])
  })

  it('runs every op once', async () => {
    const failed: string[] = []
    // A wrapper read as a class it is not (helpers/wrapperCast.ts).
    const miscast = new Set<string>()
    const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
      if (String(a[0]).startsWith('wrapperCast:')) miscast.add(String(a[0]))
    })
    for (const row of ROWS) {
      try {
        const s = await sceneFor(row.base)
        if (row.pre) await e.console('native', s, row.pre.replaceAll('$tmp', e.tmp).replaceAll('$data', TEST_DATA))
        let ids = await nodeIds(s)
        const f: Fixture = {
          sceneId: s.sceneId,
          id: (name) => {
            const id = ids.get(name)
            if (id === undefined) throw new Error(`no node named ${name}`)
            return id
          },
          tmp: (name) => join(e.tmp, name),
          data: (name) => join(TEST_DATA, name),
          run: async (op, input) => {
            const res = await e.op(s, op, input)
            if (!res.ok) throw new Error(`${op}: ${res.error}`)
            ids = await nodeIds(s) // it may have made the node the row names
            return res
          },
        }
        const res = await e.op(s, row.op, await row.args(f))
        if (!res.ok) failed.push(`${row.op}: ${res.error}`)
      } catch (err) {
        failed.push(`${row.op}: (setup) ${err instanceof Error ? err.message.split('\n').slice(0, 4).join(' | ') : String(err)}`)
      }
    }
    warn.mockRestore()
    expect(failed).toEqual([])
    expect([...miscast]).toEqual([])
  }, 120_000)
})
