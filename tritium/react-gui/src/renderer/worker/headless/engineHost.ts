/**
 * @file worker/headless/engineHost.ts
 * @description The worker engine in plain Node, with a stand-in for the
 * window it would run in. Shared by the headless command line
 * (`headlessTransport.ts`) and the integration tests
 * (`worker/integration/startEngine.ts`).
 *
 * Calls go through `WorkerService.invoke`, the entry the renderer's messages
 * take. There is no view host: scenes and views exist, nothing is drawn.
 *
 * The engine also asks things of the window it runs in: a scene command
 * splits a console submission, `load x.qsc` hands the file back to be
 * opened, and the scene-tab ops wait for an answer. The stand-in is a list of
 * scenes in memory: submissions go through `runSubmission` with
 * `submissionHost`, and window requests are answered with
 * `answerWindowRequest`.
 */
import { WorkerService } from '@renderer/worker/server/WorkerService'
import { registerAllServices } from '@renderer/worker/server/services'
import { SERVICE_MODULES } from '@renderer/worker/server/services/serviceModules'
import type { ServiceArgs, ServiceKey, ServiceResult } from '@renderer/worker/shared/calls'
import { isPushChannel } from '@renderer/worker/shared/pushChannels'
import { answerWindowRequest } from '@renderer/worker/shared/answerWindowRequest'
import type { SceneTabs } from '@renderer/worker/shared/sceneTabOps'
import { WINDOW_REQUEST_CHANNEL, type WindowRequest } from '@renderer/worker/shared/windowTypes'
import type { SubmissionHost } from '@plugins/console/shared/runSubmission'
import type { RunCommandArgs, RunCommandResult } from '@plugins/console/shared/consoleTypes'

export interface HostScene {
  sceneId: number
  viewId: number
}

export interface EngineHostOptions {
  /** `quit` / `exit` in a submission. Returns at once; the caller ends the process later. */
  quit: (force: boolean) => void
  /** The sysconfig file to start the engine with; absent uses the build's own. */
  sysConfigPath?: string
  /** Called with the service once it exists, before the engine starts (to register more services). */
  beforeInit?: (svc: WorkerService) => void
  /**
   * The size given to every view the stand-in window creates, in pixels.
   * There is no canvas to take it from, and an unsized view has no aspect
   * ratio to zoom, fit or render with.
   */
  viewSize?: { width: number; height: number }
}

export interface EngineHost {
  svc: WorkerService
  /** Call a service by its registered name; rejects when it throws. */
  invoke(name: string, args: unknown): Promise<unknown>
  /** Call a core service; rejects when the service throws. */
  call<K extends ServiceKey>(name: K, args: ServiceArgs<K>): Promise<ServiceResult<K>>
  /** The stand-in window's tab strip. */
  tabs: SceneTabs
  /** The scene the stand-in window shows, if any. */
  activeScene(): HostScene | undefined
  /** What `runSubmission` needs of the window. */
  submissionHost: SubmissionHost
}

export function createEngineHost(opts: EngineHostOptions): EngineHost {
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
  opts.beforeInit?.(svc)
  svc.initCueMol(opts.sysConfigPath)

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
  const sizeView = (viewId: number): void => {
    if (opts.viewSize) svc.resized(viewId, opts.viewSize.width, opts.viewSize.height, 1)
  }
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
      sizeView(r.view_uid)
      return { sceneId: r.scene_uid, name: r.scene_name }
    },
    async activate(sceneId) {
      if (open.some((s) => s.sceneId === sceneId)) active = sceneId
    },
    async close(sceneId) {
      const i = open.findIndex((s) => s.sceneId === sceneId)
      if (i < 0) return false
      const [closed] = open.splice(i, 1)
      // As closing a tab does in the app: with its last view the scene is
      // destroyed, so a long session does not keep every scene it closed.
      svc.removeView(closed.viewId)
      if (active === sceneId) active = open[open.length - 1]?.sceneId
      return true
    },
  }
  const activeScene = (): HostScene | undefined => {
    const s = open.find((o) => o.sceneId === active)
    return s && { sceneId: s.sceneId, viewId: s.viewId }
  }
  /** File > Open of a scene file: a new scene in a new tab, shown. */
  const openSceneFile = async (filePath: string) => {
    const r = await call('openSceneFile', { filePath, dpr: 1 })
    if (!r.ok) return { ok: false as const, error: r.error }
    open.push({ sceneId: r.scene_uid, viewId: r.view_uid, name: filePath.split('/').pop() ?? filePath })
    active = r.scene_uid
    sizeView(r.view_uid)
    return { ok: true as const, sceneId: r.scene_uid }
  }
  async function answerWindow(req: WindowRequest): Promise<void> {
    const answer = await answerWindowRequest(tabs, openSceneFile, req.kind, req.args)
    await call('windowReply', { reqId: req.reqId, answer })
  }
  const submissionHost: SubmissionHost = {
    runCommand: (args: RunCommandArgs) => invoke('plugin.console.runCommand', args) as Promise<RunCommandResult>,
    async ensureActiveScene() {
      if (!activeScene()) await tabs.create()
      const s = activeScene()
      return s && { scene_uid: s.sceneId, view_id: s.viewId }
    },
    tabs,
    openScene: openSceneFile,
    quit: opts.quit,
  }

  return { svc, invoke, call, tabs, activeScene, submissionHost }
}
