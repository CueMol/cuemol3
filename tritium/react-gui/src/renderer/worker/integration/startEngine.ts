/**
 * @file worker/integration/startEngine.ts
 * @description The worker engine on the real native addon, for `*.itest.ts`.
 *
 * Calls go through `WorkerService.invoke`, the entry the renderer's messages
 * take, so what a test sees is what the renderer would be sent. There is no
 * view host: scenes and views exist, nothing is drawn.
 *
 * The engine and the stand-in for the window it runs in are the headless
 * host's (`worker/headless/engineHost.ts`), so these tests run the code the
 * headless command line runs. This adds what only a test needs: running any
 * op by name, running a function in the worker, and a temporary directory.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { WorkerService } from '@renderer/worker/server/WorkerService'
import { createEngineHost } from '@renderer/worker/headless/engineHost'
import type { ServiceArgs, ServiceKey, ServiceResult } from '@renderer/worker/shared/calls'
import { findOp, invokeOp, readToolArgs, runExclusive, runInTxn, windowHost } from '@renderer/worker/server/catalog'
import type { OpContext, OpOutcome } from '@renderer/worker/server/catalog'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import type { SceneTabs } from '@renderer/worker/shared/sceneTabOps'
import { runSubmission } from '@plugins/console/shared/runSubmission'
import type { CompleteOutcome, CompleteResult } from '@plugins/console/shared/consoleTypes'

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
  /** Run `fn` as a service runs, with the worker's own context. */
  inWorker<T>(fn: (ctx: WorkerContext) => T): Promise<T>
  /** Size a view, which the window does in the app; an unsized one hits nothing. */
  resizeView(scene: TestScene, width: number, height: number): Promise<void>
  /** Call a service a plugin registers (`plugin.<id>.<name>`). */
  plugin(name: string, args: unknown): Promise<unknown>
  /** Submit console text in a dialect; throws with the transcript when a command fails. */
  console(dialect: string, scene: TestScene, text: string): Promise<string>
  /** What Tab does with `line` typed at the console (the caret at its end). */
  complete(dialect: string, scene: TestScene, line: string): Promise<CompleteOutcome>
  /**
   * Run one op by name with JSON arguments, as a tool call does: the
   * arguments are read against the op's parameters and it runs in an undo
   * transaction of its own. Any op, also one no console or tool offers.
   */
  op(scene: TestScene, name: string, input: Record<string, unknown>): Promise<OpOutcome>
  /**
   * Submit console text the way the panel does: against the active scene,
   * following scene commands and scene files. Throws with the transcript
   * when a command fails.
   */
  submit(dialect: string, text: string): Promise<string>
  /** The stand-in window's tab strip. */
  tabs: SceneTabs
  /** The scene the stand-in window shows, if any. */
  activeScene(): TestScene | undefined
  /** A scene outside the stand-in window's tab strip. */
  newScene(): Promise<TestScene>
  /** A temporary directory, removed by `dispose`. */
  tmp: string
  dispose(): void
}

interface OpCall extends TestScene {
  name: string
  input: Record<string, unknown>
  callId: string
}

async function runOpCall(ctx: WorkerContext, call: OpCall): Promise<OpOutcome> {
  const op = findOp(call.name)
  if (!op) return { ok: false, error: `no op named ${call.name}` }
  const args = readToolArgs(op, call.input)
  if (typeof args === 'string') return { ok: false, error: args }
  let mutated = false
  const oc: OpContext = {
    sceneId: call.sceneId,
    viewId: call.viewId,
    callId: call.callId,
    markMutated: () => { mutated = true },
    noteStream: () => undefined,
    streamId: (tag) => `itest:${call.callId}:${tag}`,
    fileAccess: 'any',
    openScene: () => undefined,
    window: windowHost(ctx),
  }
  const scene = getSceneOrNull(ctx, call.sceneId)
  return op.outsideTxn?.(args) || !scene
    ? runExclusive(() => invokeOp(op, ctx, args, oc))
    : runInTxn(scene, `itest: ${op.name}`, () => mutated, () => invokeOp(op, ctx, args, oc), 'mcp')
}

export function startEngine(): Engine {
  let seq = 1
  const { svc, invoke, call, tabs, activeScene, submissionHost: host } = createEngineHost({
    quit: () => undefined,
    // Two entries that are here for the tests only. No caller in the app runs
    // every op (MCP and the agent leave some out, a console others), and
    // no caller hands the worker a function.
    beforeInit: (s) => {
      ;(s.register as (name: string, fn: (ctx: WorkerContext, args: OpCall) => Promise<OpOutcome>) => void)('itest.op', runOpCall)
      ;(s.register as (name: string, fn: (ctx: WorkerContext, fn: (ctx: WorkerContext) => unknown) => unknown) => void)('itest.run', (ctx, fn) => fn(ctx))
    },
  })

  const tmp = mkdtempSync(join(tmpdir(), 'cuemol-itest-'))
  const inWorker = <T>(fn: (ctx: WorkerContext) => T) => invoke('itest.run', fn) as Promise<T>
  return {
    svc,
    resizeView: (scene, width, height) => inWorker((ctx) => ctx.sceMgr.getView(scene.viewId).sizeChanged(width, height)),
    inWorker,
    plugin: (name, args) => invoke(`plugin.${name}`, args),
    tabs,
    activeScene,
    async complete(dialect, scene, line) {
      const res = (await invoke('plugin.console.complete', { dialect, ...scene, line, cwd: tmp })) as CompleteResult
      if (!res.ok) throw new Error(res.error)
      return res
    },
    op: (scene, name, input) => invoke('itest.op', { ...scene, name, input, callId: `c${seq++}` }) as Promise<OpOutcome>,
    async submit(dialect, text) {
      const res = await runSubmission(host, { dialect, text, runId: `s${seq++}`, cwd: tmp, stopped: () => false })
      const said = res.entries.map((e) => `${e.kind}: ${e.text}`).join('\n')
      if (res.aborted) throw new Error(`${dialect}:\n${said}`)
      return said
    },
    call,
    async console(dialect, scene, text) {
      const res = (await invoke('plugin.console.runCommand', {
        dialect, ...scene, text, runId: `r${seq++}`, cwd: tmp,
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
