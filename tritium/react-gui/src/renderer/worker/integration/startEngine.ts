/**
 * @file worker/integration/startEngine.ts
 * @description The worker engine on the real native addon, for `*.itest.ts`.
 *
 * Calls go through `WorkerService.invoke`, the entry the renderer's messages
 * take, so what a test sees is what the renderer would be sent. There is no
 * view host: scenes and views exist, nothing is drawn.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { WorkerService } from '@renderer/worker/server/WorkerService'
import { registerAllServices } from '@renderer/worker/server/services'
import { SERVICE_MODULES } from '@renderer/worker/server/services/serviceModules'
import type { ServiceArgs, ServiceKey, ServiceResult } from '@renderer/worker/shared/calls'

/** The repository's sample structures. */
export const TEST_DATA = resolve(__dirname, '../../../../../../tests/test_data')

export interface TestScene {
  sceneId: number
  viewId: number
}

export interface Engine {
  svc: WorkerService
  /** Call a core service; rejects when the service throws. */
  call<K extends ServiceKey>(name: K, args: ServiceArgs<K>): Promise<ServiceResult<K>>
  /** Submit console text in a dialect; throws with the transcript when a command fails. */
  console(dialect: string, scene: TestScene, text: string): Promise<string>
  newScene(): Promise<TestScene>
  /** A temporary directory, removed by `dispose`. */
  tmp: string
  dispose(): void
}

export function startEngine(): Engine {
  let seq = 1
  const waiting = new Map<number, (ok: boolean, result: unknown) => void>()
  const svc = new WorkerService((msg) => {
    const settle = waiting.get(msg[1])
    if (settle === undefined) return // a push, not a reply
    waiting.delete(msg[1])
    settle(msg[2], msg[3])
  })
  registerAllServices(svc, SERVICE_MODULES)
  svc.initCueMol()

  const invoke = (name: string, args: unknown): Promise<unknown> =>
    new Promise((res, rej) => {
      const id = seq++
      waiting.set(id, (ok, result) => (ok ? res(result) : rej(new Error(`${name}: ${String(result)}`))))
      svc.invoke(name, id, [args])
    })

  const tmp = mkdtempSync(join(tmpdir(), 'cuemol-itest-'))
  return {
    svc,
    call: (name, args) => invoke(name, args) as never,
    async console(dialect, scene, text) {
      const res = (await invoke('plugin.console.runCommand', {
        dialect, ...scene, text, runId: `r${seq}`, cwd: tmp,
      })) as { ok: boolean; error?: string; aborted?: boolean; entries?: { kind: string; text: string }[] }
      const said = (res.entries ?? []).map((e) => `${e.kind}: ${e.text}`).join('\n')
      if (!res.ok || res.aborted) throw new Error(`${dialect}: ${res.error ?? ''}\n${said}`)
      return said
    },
    async newScene() {
      const r = await (invoke('createNewSceneAndView', { dpr: 1 }) as Promise<{ scene_uid: number; view_uid: number }>)
      return { sceneId: r.scene_uid, viewId: r.view_uid }
    },
    tmp,
    dispose: () => rmSync(tmp, { recursive: true, force: true }),
  }
}
