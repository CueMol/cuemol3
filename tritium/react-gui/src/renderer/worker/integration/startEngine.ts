/**
 * @file worker/integration/startEngine.ts
 * @description The worker engine on the real native addon, for `*.itest.ts`.
 *
 * Calls go through `WorkerService.invoke`, the entry the renderer's messages
 * take, so what a test sees is what the renderer would be sent. There is no
 * view host: scenes and views exist, nothing is drawn.
 *
 * The engine also asks things of the window it runs in: a scene command
 * splits a console submission, `load x.qsc` hands the file back to be
 * opened, and the scene-tab ops wait for an answer. A stand-in for that
 * window is here (a list of scenes in memory), so those paths run as they do
 * in the app: `submit` goes through `runSubmission`, and window requests are
 * answered with `answerWindowRequest`.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { WorkerService } from '@renderer/worker/server/WorkerService'
import { registerAllServices } from '@renderer/worker/server/services'
import { SERVICE_MODULES } from '@renderer/worker/server/services/serviceModules'
import type { ServiceArgs, ServiceKey, ServiceResult } from '@renderer/worker/shared/calls'
import { findOp, invokeOp, readToolArgs, runExclusive, runInTxn, windowHost } from '@renderer/worker/server/catalog'
import type { OpContext, OpOutcome } from '@renderer/worker/server/catalog'
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { isPushChannel } from '@renderer/worker/shared/pushChannels'
import { answerWindowRequest } from '@renderer/worker/shared/answerWindowRequest'
import type { SceneTabs } from '@renderer/worker/shared/sceneTabOps'
import { WINDOW_REQUEST_CHANNEL, type WindowRequest } from '@renderer/worker/shared/windowTypes'
import { runSubmission, type SubmissionHost } from '@plugins/console/shared/runSubmission'
import type { CompleteOutcome, CompleteResult, RunCommandArgs, RunCommandResult } from '@plugins/console/shared/consoleTypes'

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
  const waiting = new Map<number, (ok: boolean, result: unknown) => void>()
  const svc = new WorkerService((msg) => {
    if (msg[0] === WINDOW_REQUEST_CHANNEL) return void answerWindow(msg[1] as WindowRequest)
    // A push also carries a number second, so its name tells it from a reply.
    const settle = isPushChannel(msg[0]) ? undefined : waiting.get(msg[1])
    if (settle === undefined) return
    waiting.delete(msg[1])
    settle(msg[2], msg[3])
  })
  registerAllServices(svc, SERVICE_MODULES)
  // Two entries that are here for the tests only. No caller in the app runs
  // every op (MCP and the agent leave some out, a console others), and
  // no caller hands the worker a function.
  ;(svc.register as (name: string, fn: (ctx: WorkerContext, args: OpCall) => Promise<OpOutcome>) => void)('itest.op', runOpCall)
  ;(svc.register as (name: string, fn: (ctx: WorkerContext, fn: (ctx: WorkerContext) => unknown) => unknown) => void)('itest.run', (ctx, fn) => fn(ctx))
  svc.initCueMol()

  const invoke = (name: string, args: unknown): Promise<unknown> =>
    new Promise((res, rej) => {
      const id = seq++
      waiting.set(id, (ok, result) => (ok ? res(result) : rej(new Error(`${name}: ${String(result)}`))))
      svc.invoke(name, id, [args])
    })

  const call = <K extends ServiceKey>(name: K, args: ServiceArgs<K>) => invoke(name, args) as Promise<ServiceResult<K>>

  // --- The stand-in window: scenes that have a "tab", and which one shows ---
  const open: { sceneId: number; viewId: number; name: string }[] = []
  let active: number | undefined
  const tabs: SceneTabs = {
    async list() {
      const out = []
      for (const s of open) {
        const info = await call('getSceneCloseInfo', { viewId: s.viewId })
        out.push({ sceneId: s.sceneId, name: s.name, viewIds: [s.viewId], active: s.sceneId === active, modified: info.ok && info.modified })
      }
      return out
    },
    async create(name) {
      const r = await call('createNewSceneAndView', { dpr: 1, ...(name ? { name } : {}) })
      open.push({ sceneId: r.scene_uid, viewId: r.view_uid, name: r.scene_name })
      active = r.scene_uid
      return { sceneId: r.scene_uid, name: r.scene_name }
    },
    async activate(sceneId) {
      if (open.some((s) => s.sceneId === sceneId)) active = sceneId
    },
    async close(sceneId) {
      const i = open.findIndex((s) => s.sceneId === sceneId)
      if (i < 0) return false
      open.splice(i, 1)
      if (active === sceneId) active = open[open.length - 1]?.sceneId
      return true
    },
  }
  const activeScene = (): TestScene | undefined => {
    const s = open.find((o) => o.sceneId === active)
    return s && { sceneId: s.sceneId, viewId: s.viewId }
  }
  /** File > Open of a scene file: a new scene in a new tab, shown. */
  const openSceneFile = async (filePath: string) => {
    const r = await call('openSceneFile', { filePath, dpr: 1 })
    if (!r.ok) return { ok: false as const, error: r.error }
    open.push({ sceneId: r.scene_uid, viewId: r.view_uid, name: filePath.split('/').pop() ?? filePath })
    active = r.scene_uid
    return { ok: true as const, sceneId: r.scene_uid }
  }
  async function answerWindow(req: WindowRequest): Promise<void> {
    const answer = await answerWindowRequest(tabs, openSceneFile, req.kind, req.args)
    await call('windowReply', { reqId: req.reqId, answer })
  }
  const host: SubmissionHost = {
    runCommand: (args: RunCommandArgs) => invoke('plugin.console.runCommand', args) as Promise<RunCommandResult>,
    async ensureActiveScene() {
      if (!activeScene()) await tabs.create()
      const s = activeScene()
      return s && { scene_uid: s.sceneId, view_id: s.viewId }
    },
    tabs,
    openScene: openSceneFile,
    quit: () => undefined,
  }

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
    op: (scene, name, input) => invoke('itest.op', { ...scene, name, input, callId: `c${seq}` }) as Promise<OpOutcome>,
    async submit(dialect, text) {
      const res = await runSubmission(host, { dialect, text, runId: `s${seq}`, cwd: tmp, stopped: () => false })
      const said = res.entries.map((e) => `${e.kind}: ${e.text}`).join('\n')
      if (res.aborted) throw new Error(`${dialect}:\n${said}`)
      return said
    },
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
