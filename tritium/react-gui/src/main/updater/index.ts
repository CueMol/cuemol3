/**
 * @file main/updater/index.ts
 * @description The app's self-update: @cuemol/updater wired to Electron.
 *
 * Runs only in a packaged macOS arm64 or Windows x64 build (the OSes with
 * an installer: MacInstaller swaps the bundle, WinInstaller runs Setup.exe
 * elevated). Main owns the flow and pushes the whole status to the main window
 * on every change (`IPC.UPDATE_STATUS`); the window shows it as notifications
 * and dialogs and sends the user's choices back over the `UPDATE_*` invoke
 * channels.
 *
 * Lifecycle:
 *   - `noteMainWindowRevealed` (the renderer's reveal signal) tells a waiting
 *     swap helper that this version started, and schedules the startup check
 *     unless Settings turned it off (`UiState.updateCheck`).
 *   - `UPDATE_RESTART` quits through the normal save prompts (`quitApp`);
 *     'will-quit' then starts the swap helper (`swapOnQuit`).
 *   - The next start reports the helper's outcome (`lastResult`), or that
 *     an update was interrupted before any outcome was written.
 *
 * Every step is also written to `userData/updater/swap.log` (the same file
 * the helpers write), whose path the status carries (`logPath`) for the UI
 * to show next to a problem.
 *
 * Checks: a manual one (Settings' Check Now, the menu) shows its progress and
 * result. The automatic ones are quiet (UpdateController): shortly after the
 * window appears, then whenever the last successful one is a day old (looked
 * at once an hour, so a sleeping machine catches up on waking), and when
 * Settings shows its Updates row. All three are off with
 * `UiState.updateCheck`.
 *
 * `CUEMOL_UPDATE_FEED` replaces the GitHub releases URL, for trying the flow
 * against a local server; `CUEMOL_UPDATE_RECHECK_SEC` replaces the one-day
 * interval (and shortens the hourly look, and the minimum age for the
 * Settings check, to match).
 */

import { app, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import {
  DEFAULT_FEED_URL,
  MacInstaller,
  UpdateController,
  WinInstaller,
  appendLog,
  handoffPaths,
  handoverInProgress,
  markLaunched,
  parseVersion,
  takeInterrupted,
  takeSwapResult,
  trimLog,
  type Installer,
  type UpdatePlatform,
  type UpdateStatus as ControllerStatus,
} from '@cuemol/updater'
import { IPC } from '@shared/ipcChannels'
import type { UpdateStatus, UpdateSwapResult } from '@shared/types/update'
import { handleInvoke } from '../ipc/handleInvoke'
import { getMainWindow } from '../windows/mainWindowRef'
import { quitApp } from '../appQuit'
import { loadUi } from '../stateStore'
import { sendPush } from '../ipc/sendPush'

/** Delay between the main window appearing and the startup check. */
const STARTUP_CHECK_DELAY_MS = 10_000

/** An automatic check is due once the last successful one is this old. */
const RECHECK_INTERVAL_MS = 24 * 60 * 60_000

/** How often to look whether one is due. */
const RECHECK_TICK_MS = 60 * 60_000

/**
 * Settings showing its Updates row asks for a check; one this recent is
 * enough (GitHub allows an address 60 unauthenticated requests an hour).
 */
const SETTINGS_RECHECK_MIN_AGE_MS = 10 * 60_000

/** How often, and how many times, to look for the helper's outcome after the launch marker. */
const RESULT_POLL_MS = 250
const RESULT_POLL_TRIES = 40

const RELEASES_PAGE = 'https://github.com/CueMol/cuemol3/releases/latest'

/**
 * How long after a handover the start-up cleanup leaves the work directory
 * alone: longer than any helper waits (Windows: install + launch + confirm).
 */
const HANDOVER_MAX_AGE_MS = 30 * 60_000

/** Size past which the log is cut to its last half at start-up. */
const LOG_MAX_BYTES = 512 * 1024

let controller: UpdateController | null = null
let installer: (Installer & { cleanup(): void }) | null = null
let workDir = ''
let current = ''
let lastResult: UpdateSwapResult | null = null
let startupCheckScheduled = false
/**
 * When the feed last answered (`Date.now()`, wall clock: time asleep must
 * count). Only a successful check sets it, so an app started offline looks
 * again within the hour instead of a day later.
 */
let lastCheckedAt = 0
/**
 * Restart to Update is on its way through the save prompts. The staged
 * update must not be replaced now: 'will-quit' would find nothing to swap in
 * and the app would just quit. (`isAppQuitting()` turns true only once the
 * prompts are answered, which is too late.)
 */
let restarting = false
/** The last phase written to the log, to log each change once. */
let loggedPhase = 'idle'

/** Write a line to the updater's log file (and the console). */
function log(message: string): void {
  console.log(`[Updater] ${message}`)
  appendLog(workDir, message)
}

/** What is in the work directory, as one line: what an earlier update left behind. */
function listWorkDir(): string {
  const names = (dir: string): string[] => {
    try {
      return fs.readdirSync(dir)
    } catch {
      return []
    }
  }
  const signals = names(path.join(workDir, 'signals'))
  return names(workDir).join(', ') + (signals.length ? ` (signals: ${signals.join(', ')})` : '')
}

/** Log a change of phase; download progress repeats one phase and is skipped. */
function logPhase(s: ControllerStatus): void {
  const st = s.state
  const version = 'release' in st && st.release ? ` ${st.release.version}` : ''
  // The version is part of it: a newer release replacing the one on offer
  // keeps the phase.
  if (st.phase + version === loggedPhase) return
  loggedPhase = st.phase + version
  log(`${st.phase}${version}${st.phase === 'error' ? `: ${st.message}` : ''}`)
}

/** The work directory under userData, shared by the old and the new app. */
function updaterDir(): string {
  return path.join(app.getPath('userData'), 'updater')
}

/** The full four-part version package.sh stamps into the packaged package.json. */
function readFullVersion(): string | null {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'))
    return typeof pkg.cuemolVersion === 'string' && parseVersion(pkg.cuemolVersion) ? pkg.cuemolVersion : null
  } catch {
    return null
  }
}

/** A version the updater already failed to start; not offered again by the startup check. */
function rolledBackFile(): string {
  return path.join(workDir, 'rolled-back')
}

function readRolledBack(): string | null {
  try {
    return fs.readFileSync(rolledBackFile(), 'utf8').trim() || null
  } catch {
    return null
  }
}

/**
 * The status as the window sees it: the controller's, as it is. Automatic
 * checks are quiet, so their errors and a version that already failed to
 * start never reach the state, and nothing has to be hidden here.
 */
function present(s: ControllerStatus): UpdateStatus {
  return { supported: true, ...s, lastResult, logPath: handoffPaths(workDir).log }
}

/** The one-day interval, or what `CUEMOL_UPDATE_RECHECK_SEC` makes of it. */
function recheckIntervalMs(): number {
  const sec = Number(process.env.CUEMOL_UPDATE_RECHECK_SEC)
  return Number.isFinite(sec) && sec > 0 ? sec * 1000 : RECHECK_INTERVAL_MS
}

/**
 * Run a quiet check unless the user turned automatic checks off or the
 * feed answered less than `minAgeMs` ago.
 *
 * @param why - for the log
 */
function autoCheck(why: string, minAgeMs: number): void {
  if (!controller || loadUi().updateCheck === false) return
  if (Date.now() - lastCheckedAt < minAgeMs) return
  log(`automatic check (${why})`)
  void controller.check(false)
}

/** The status now, for the window's first read. */
export function getUpdateStatus(): UpdateStatus {
  if (!controller) {
    return { supported: false, current: current || app.getVersion(), canInstall: false, state: { phase: 'idle' } }
  }
  return present(controller.status())
}

function push(): void {
  sendPush(getMainWindow(), IPC.UPDATE_STATUS, getUpdateStatus())
}

/** The installer target of this build, or null where there is none. */
function updatePlatform(): UpdatePlatform | null {
  if (process.platform === 'darwin' && process.arch === 'arm64') return 'darwin-arm64'
  if (process.platform === 'win32' && process.arch === 'x64') return 'win32-x64'
  return null
}

/**
 * Names of the native plugins installed in this app: the directories next to
 * its libcuemol2 (`build/lib/plugins/<name>/`; next to the .node on Windows).
 * libcuemol2 loads them at start-up, and the updater picks the installer that
 * carries the same ones, so an update does not drop the embedded Python.
 */
function installedNativePlugins(): string[] {
  const libDir = process.platform === 'win32' ? 'Release' : 'lib'
  const dir = path.join(app.getAppPath(), 'node_modules', '@cuemol', 'core', 'build', libDir, 'plugins')
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    return []
  }
}

/**
 * Set the updater up. Call once, after the main window exists; does nothing
 * outside a packaged macOS arm64 or Windows x64 build.
 */
export function initUpdater(): void {
  const platform = updatePlatform()
  if (!app.isPackaged || !platform) return
  const version = readFullVersion()
  if (!version) {
    console.warn('[Updater] no cuemolVersion in package.json; updates disabled')
    return
  }
  current = version
  workDir = updaterDir()
  fs.mkdirSync(workDir, { recursive: true })

  trimLog(workDir, LOG_MAX_BYTES)
  log(`start: version ${version}, ${process.execPath}`)
  log(`work directory: ${listWorkDir()}`)

  const result = takeSwapResult(workDir)
  if (result) {
    lastResult = result
    log(`last update: ${result.outcome} ${result.from} -> ${result.to} ${result.detail}`)
    if (result.outcome === 'rolledBack') fs.writeFileSync(rolledBackFile(), result.to)
  } else {
    // A handover with no outcome, and too old for its helper to be still
    // at work: the helper or the installer was stopped part-way (a sign-out,
    // a restart, a killed process), which can leave the install incomplete.
    const cut = takeInterrupted(workDir, HANDOVER_MAX_AGE_MS)
    if (cut) {
      log(`the update ${cut.from} -> ${cut.to} was interrupted: no outcome was written`)
      lastResult = { outcome: 'failed', ...cut, detail: 'The update was interrupted before it finished.' }
    }
  }

  const opts = { execPath: process.execPath, workDir, pid: process.pid }
  installer =
    platform === 'win32-x64'
      ? new WinInstaller({ ...opts, launcherPath: path.join(process.resourcesPath, 'CueMol3 Updater.exe') })
      : new MacInstaller(opts)
  // Whatever an earlier update left behind (download, staging, backup) is
  // stale now -- unless this is the version a helper just launched: the
  // helper still needs the backup (and its signal files) until it hears
  // from this start.
  if (!handoverInProgress(workDir, HANDOVER_MAX_AGE_MS)) installer.cleanup()

  const plugins = installedNativePlugins()
  log(`native plugins: ${plugins.length > 0 ? plugins.join(', ') : '(none)'}`)

  controller = new UpdateController({
    current: parseVersion(version)!,
    platform,
    plugins,
    feedUrl: process.env.CUEMOL_UPDATE_FEED || DEFAULT_FEED_URL,
    fetchFn: fetch,
    workDir,
    installer,
    onStatus: (s) => {
      logPhase(s)
      push()
    },
    onChecked: () => {
      lastCheckedAt = Date.now()
    },
    ignoredForAuto: readRolledBack,
    mayReplace: () => !restarting,
  })
  const can = installer.canInstall()
  log(`ready, can install: ${can.ok ? 'yes' : `no (${can.reason})`}`)
}

/**
 * The main window is up. `byFallback` means the renderer never signalled,
 * which does not count as a successful start.
 */
export function noteMainWindowRevealed(byFallback: boolean): void {
  if (!controller || byFallback) return
  if (markLaunched(workDir, current)) {
    log(`reported a successful start of ${current}`)
    awaitSwapResult()
  }
  if (startupCheckScheduled) return
  startupCheckScheduled = true
  // Both timers run whatever the setting is now: it is read when they fire,
  // so turning automatic checks on later takes effect without a restart.
  setTimeout(() => autoCheck('startup', 0), STARTUP_CHECK_DELAY_MS)
  const interval = recheckIntervalMs()
  setInterval(() => autoCheck('periodic', interval), Math.min(RECHECK_TICK_MS, interval)).unref()
}

/**
 * Pick up the helper's outcome once it has seen the launch marker. It writes
 * the result only after this app has started, so the read at startup
 * (initUpdater) came too early for the run that the update launched.
 */
function awaitSwapResult(): void {
  let tries = 0
  const timer = setInterval(() => {
    const result = takeSwapResult(workDir)
    if (result || ++tries >= RESULT_POLL_TRIES) clearInterval(timer)
    if (!result) return
    lastResult = result
    log(`update finished: ${result.outcome} ${result.from} -> ${result.to} ${result.detail}`)
    push()
  }, RESULT_POLL_MS)
}

/** From 'will-quit': start the swap helper when an update is staged. */
export function swapOnQuit(): void {
  if (controller?.swapOnQuit()) log('swap helper started')
}

/** Register the `UPDATE_*` invoke channels. */
export function registerUpdaterHandlers(): void {
  handleInvoke(IPC.UPDATE_GET_STATUS, () => getUpdateStatus())
  handleInvoke(IPC.UPDATE_CHECK, async () => {
    if (!controller) return
    await controller.check(true)
    // Also when nothing changed (a check with an update already downloaded
    // is quiet): the menu's check brings a hidden notification back, and
    // that needs a status to arrive.
    push()
  })
  handleInvoke(IPC.UPDATE_REFRESH, () => {
    // A tenth of the interval at most, so a shortened interval (for a trial
    // against a local feed) leaves a window in which this check is the one
    // that finds the new release; with the real interval it is ten minutes.
    autoCheck('settings', Math.min(SETTINGS_RECHECK_MIN_AGE_MS, recheckIntervalMs() / 10))
  })
  handleInvoke(IPC.UPDATE_DOWNLOAD, () => {
    // Resolves at once; progress and the outcome arrive as status pushes.
    void controller?.download()
  })
  handleInvoke(IPC.UPDATE_CANCEL, () => controller?.cancel())
  handleInvoke(IPC.UPDATE_INSTALL, () => {
    void controller?.install()
  })
  handleInvoke(IPC.UPDATE_RESTART, async () => {
    if (controller?.status().state.phase !== 'readyToRestart') return
    // A cancelled save prompt keeps the app (and the staged update) as it was.
    restarting = true
    if ((await quitApp(false)) !== 'quit') restarting = false
  })
  handleInvoke(IPC.UPDATE_OPEN_RELEASE, () => {
    const s = controller?.status().state
    const url = s && 'release' in s && s.release ? s.release.htmlUrl : RELEASES_PAGE
    void shell.openExternal(url)
  })
  handleInvoke(IPC.UPDATE_DISMISS_RESULT, () => {
    lastResult = null
  })
  handleInvoke(IPC.UPDATE_SHOW_LOG, () => {
    if (workDir) shell.showItemInFolder(handoffPaths(workDir).log)
  })
}
