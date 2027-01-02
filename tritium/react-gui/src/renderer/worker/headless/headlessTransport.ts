/**
 * @file worker/headless/headlessTransport.ts
 * @description The console in the command line's own process: a
 * `ConsoleTransport` over an engine started here, with no window and no app.
 *
 * `tritium_cli --headless` loads the bundle this is the entry of and talks to
 * it exactly as it talks to a running app, so files, `-c`, scripts and the
 * prompt work the same. What differs is what an engine without a window
 * cannot do: nothing is drawn (render with `render`), and the scenes are gone
 * when the process ends (save with `save_scene`).
 *
 * Startup follows the app's (`renderer/createAndInitCueMol.ts`), in the same
 * order: the engine, the dot directory's topologies, its styles, then the
 * user style set. Keep the two alike when either changes. The user style
 * file itself is the GUI's own setting and is not read here. The startup
 * scripts are not run here either: `startupScripts` says which there are,
 * and the command line runs them (or not, `--no-rc`) before its own input.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type {
  ConsoleCompleteResponse,
  ConsoleInfoResponse,
  ConsoleRunResponse,
  ConsoleTransport,
} from '@cuemol/console-kit'
import { CONSOLE_PROTOCOL } from '@cuemol/console-kit'
import { getModule } from '@cuemol/core'
import { getDotDir, listDotStyleFiles, listDotTopparFiles, listStartupScripts } from '@shared/dotDir'
import { dotScriptsDir } from '@shared/dotScripts'
import { runSubmission } from '@plugins/console/shared/runSubmission'
import { planStartupScripts } from '@plugins/console/shared/startupScripts'
import type { CompleteResult } from '@plugins/console/shared/consoleTypes'
import type { DialectMeta } from '@plugins/console/shared/dialectMeta'
import { createEngineHost } from './engineHost'

export interface HeadlessOptions {
  /** The size views are given, in pixels (there is no canvas to take it from). */
  viewSize: { width: number; height: number }
}

/** How often the engine's timers and idle tasks are run, in ms (a display frame in the app). */
const IDLE_PUMP_MS = 16

/**
 * The sysconfig file of the installation this bundle is part of, or
 * undefined in a development tree, where the addon knows its own.
 *
 * @param bundleDir - the directory this bundle is in
 */
export function findSysConfig(bundleDir: string): string | undefined {
  const candidates = [
    // The app: <resources>/app/out/headless -> <resources>/cuemol2/share
    resolve(bundleDir, '../../../cuemol2/share/sysconfig_cuemol3.xml'),
    // The Linux tarball: lib/headless -> share
    resolve(bundleDir, '../../share/sysconfig_cuemol3.xml'),
  ]
  return candidates.find((p) => existsSync(p))
}

/** Start an engine in this process and return the transport to it. */
export function createHeadlessTransport(opts: HeadlessOptions): ConsoleTransport {
  let quitAsked = false
  const host = createEngineHost({
    quit: () => {
      quitAsked = true
    },
    sysConfigPath: findSysConfig(__dirname),
    viewSize: opts.viewSize,
  })
  const toppar = listDotTopparFiles()
  if (toppar.length > 0) host.svc.loadDotToppar(toppar)
  const styles = listDotStyleFiles()
  if (styles.length > 0) host.svc.loadDotStyles(styles)
  host.svc.loadUserStyle(undefined)
  host.svc.loadDotScripts(dotScriptsDir(getDotDir()))

  // The app's frame loop runs the engine's timers and idle tasks; here a
  // timer does. Not kept alive by it: the command line exits when it is done.
  // (The addon's interface type leaves the pump out; the frame loop reads it the same way.)
  const addon = getModule() as unknown as { performIdleTasks: () => void }
  setInterval(() => addon.performIdleTasks(), IDLE_PUMP_MS).unref()

  let seq = 1
  const run: ConsoleTransport['run'] = async (req, signal) => {
    const runId = `headless-${seq++}`
    signal.addEventListener('abort', () => void host.invoke('plugin.console.cancelRun', { runId }), { once: true })
    const res = await runSubmission(host.submissionHost, {
      dialect: req.dialect,
      text: req.text ?? '',
      runId,
      cwd: req.cwd,
      quiet: true,
      stopped: () => signal.aborted,
      ...(req.scriptPath !== undefined ? { scriptPath: req.scriptPath } : {}),
    })
    const answer: ConsoleRunResponse = {
      entries: res.entries,
      aborted: res.aborted,
      interrupted: res.interrupted,
      cwd: res.cwd ?? req.cwd,
    }
    return answer
  }

  return {
    async info() {
      const { version, build } = await host.call('appInfo', {})
      const metas = (await host.invoke('plugin.console.listDialects', {})) as DialectMeta[]
      const answer: ConsoleInfoResponse = {
        version,
        build,
        protocol: CONSOLE_PROTOCOL,
        dialects: metas.map((m) => ({
          id: m.id,
          label: m.label,
          prompt: m.prompt,
          scripts: m.scripts.map((sc) => ({ ext: sc.ext, submit: sc.submit })),
          cliColor: m.cliColor,
        })),
      }
      return answer
    },
    run,
    // This process is the only client: nothing can get in between.
    together: (runs) => runs(run),
    async complete(req) {
      const scene = host.activeScene()
      const res = (await host.invoke('plugin.console.complete', {
        dialect: req.dialect,
        sceneId: scene?.sceneId ?? 0,
        viewId: scene?.viewId ?? 0,
        line: req.line,
        rest: req.rest,
        cwd: req.cwd,
      })) as CompleteResult
      if (!res.ok) throw new Error(res.error)
      const answer: ConsoleCompleteResponse = {
        replacement: res.replacement,
        messages: res.messages,
        candidates: res.candidates,
      }
      return answer
    },
    // Nothing to ask: there are no save prompts without a window.
    quit: () => Promise.resolve('quit'),
    describe: () => ({ where: ['headless', `pid ${process.pid}`], warning: null }),
    async startupScripts() {
      const metas = (await host.invoke('plugin.console.listDialects', {})) as DialectMeta[]
      return planStartupScripts(listStartupScripts(), metas)
    },
    quitRequested() {
      const asked = quitAsked
      quitAsked = false
      return asked
    },
  }
}
