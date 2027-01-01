/**
 * @file controller.ts
 * @description The update flow as a state machine, independent of Electron and of the OS.
 *
 * `check` -> `download` -> `install` (stage the new app while this one still
 * runs) -> the host quits and calls `Installer.launchSwap`. The OS-specific
 * part is the {@link Installer}; everything the host shows is the
 * {@link UpdateStatus} handed to `onStatus` after every change.
 *
 * A check comes in two kinds. A manual one (the user asked) shows `checking`
 * and reports whatever it finds. An automatic one (at start-up, daily, when
 * Settings opens) is quiet: it asks in the background and only ever moves
 * forward, to a release newer than the one already held. Finding the same
 * release, none (a new tag whose installers are still being uploaded), or
 * no network changes nothing, so an update on offer, a finished download or
 * an error with its log never disappears under the user. A newer release
 * replaces a downloaded or staged older one, which is thrown away.
 */

import path from 'node:path'
import { mkdir, rm } from 'node:fs/promises'
import { downloadVerified } from './download'
import { fetchLatestRelease, findUpdate, type ReleaseInfo, type UpdatePlatform } from './release'
import { compareVersions, formatVersion, parseVersion, type Version } from './version'

/** Where the update flow stands. */
export type UpdatePhase =
  | { phase: 'idle' }
  | { phase: 'checking'; manual: boolean }
  | { phase: 'upToDate'; manual: boolean }
  | { phase: 'available'; release: ReleaseInfo }
  | { phase: 'downloading'; release: ReleaseInfo; received: number; total: number }
  | { phase: 'downloaded'; release: ReleaseInfo }
  | { phase: 'installing'; release: ReleaseInfo; step: InstallStep; fraction: number }
  | { phase: 'readyToRestart'; release: ReleaseInfo }
  | { phase: 'error'; message: string; release?: ReleaseInfo }

/** What `Installer.prepare` is doing. */
export type InstallStep = 'mount' | 'copy' | 'verify' | 'stage'

/** Everything the UI needs, sent whole on every change. */
export interface UpdateStatus {
  /** The running app's version. */
  current: string
  /**
   * Whether this install can replace itself. When false the UI offers only
   * the release page, and `reason` says why.
   */
  canInstall: boolean
  reason?: string
  state: UpdatePhase
}

/** The OS-specific half of an update. */
export interface Installer {
  /** The step `prepare` starts with, shown before its first progress report. */
  readonly firstStep: InstallStep
  /** Whether the installed app can be replaced in place by this user. */
  canInstall(): { ok: true } | { ok: false; reason: string }
  /** Unpack `file` into a staging copy next to the running app. */
  prepare(file: string, onProgress: (step: InstallStep, fraction: number) => void): Promise<void>
  /** Remove a staging copy (cancel, or a failed prepare). */
  discard(): Promise<void>
  /** Start the detached helper that swaps the staged app in once this process exits. */
  launchSwap(from: string, to: string): void
}

/** What the controller needs from its host. */
export interface ControllerDeps {
  current: Version
  platform: UpdatePlatform
  /** Native plugins of the running app; they select the installer (release.ts). */
  plugins?: readonly string[]
  feedUrl: string
  /** For the release check (the installer itself is fetched by download.ts). */
  fetchFn: typeof fetch
  /** A directory the controller owns (downloads go below it). */
  workDir: string
  installer: Installer
  onStatus: (status: UpdateStatus) => void
  /** Called after every check that reached the feed, manual or automatic. */
  onChecked?: () => void
  /**
   * A version automatic checks must not offer (one the updater already
   * failed to start), or null. A manual check still offers it.
   */
  ignoredForAuto?: () => string | null
  /**
   * Whether a downloaded or staged update may be thrown away for a newer
   * one right now. False while the host is on its way out to install it:
   * discarding it then would make the app quit without updating.
   */
  mayReplace?: () => boolean
}

/** Drives one update at a time; every public method is safe to call in any phase. */
export class UpdateController {
  private state: UpdatePhase = { phase: 'idle' }
  private abort: AbortController | null = null
  private readonly deps: ControllerDeps
  /** A quiet check is in flight (they must not overlap). */
  private quietBusy = false
  /** A downloaded or staged update is being deleted; nothing may use it. */
  private replacing = false

  constructor(deps: ControllerDeps) {
    this.deps = deps
  }

  /** The status as of now. */
  status(): UpdateStatus {
    const can = this.deps.installer.canInstall()
    return {
      current: formatVersion(this.deps.current),
      canInstall: can.ok,
      ...(can.ok ? {} : { reason: can.reason }),
      state: this.state,
    }
  }

  /**
   * Look for a newer release (see the file header for the two kinds).
   *
   * A manual check while an update is downloaded or staged also runs
   * quietly: there is a release to keep unless a newer one turns up. While
   * one is downloading or being unpacked, any check is ignored.
   *
   * @param manual - the user asked: show `checking` and report the result
   */
  async check(manual: boolean): Promise<void> {
    if (this.replacing) return
    const p = this.state.phase
    if (manual && (p === 'idle' || p === 'upToDate' || p === 'available' || p === 'error')) {
      this.set({ phase: 'checking', manual })
      try {
        const raw = await fetchLatestRelease(this.deps.feedUrl, this.deps.fetchFn)
        this.deps.onChecked?.()
        const release = findUpdate(raw, this.deps.current, this.deps.platform, this.deps.plugins)
        this.set(release ? { phase: 'available', release } : { phase: 'upToDate', manual })
      } catch (e) {
        this.set({ phase: 'error', message: messageOf(e) })
      }
      return
    }
    await this.quietCheck(manual)
  }

  /** The quiet check: change the state only for a release newer than the one held. */
  private async quietCheck(manual: boolean): Promise<void> {
    const before = this.state
    const p = before.phase
    if (this.quietBusy || p === 'checking' || p === 'downloading' || p === 'installing') return
    const mayReplace = () => this.deps.mayReplace?.() ?? true
    const holdsFiles = p === 'downloaded' || p === 'readyToRestart'
    if (holdsFiles && !mayReplace()) return
    this.quietBusy = true
    try {
      const raw = await fetchLatestRelease(this.deps.feedUrl, this.deps.fetchFn)
      this.deps.onChecked?.()
      // The user acted meanwhile: what was asked about is no longer the state.
      if (this.state !== before) return
      const found = findUpdate(raw, this.deps.current, this.deps.platform, this.deps.plugins)
      if (!found) {
        // Only from idle: says "this is the latest version" in Settings.
        if (p === 'idle') this.set({ phase: 'upToDate', manual: false })
        return
      }
      if (!manual && found.version === (this.deps.ignoredForAuto?.() ?? null)) return
      const held = 'release' in before && before.release ? before.release : null
      if (held && !isNewer(found.version, held.version)) return
      if (holdsFiles) {
        if (!mayReplace()) return
        // Nothing may start using the files while they are being deleted.
        this.replacing = true
        try {
          await rm(path.join(this.deps.workDir, 'download'), { recursive: true, force: true })
          await this.deps.installer.discard()
        } finally {
          this.replacing = false
        }
      }
      this.set({ phase: 'available', release: found })
    } catch {
      // Offline, or the feed failed: whatever is shown stays as it is.
    } finally {
      this.quietBusy = false
    }
  }

  /** Download the release found by `check`. */
  async download(): Promise<void> {
    if (this.replacing) return
    if (this.state.phase !== 'available' && !(this.state.phase === 'error' && this.state.release)) return
    const release = this.state.release!
    const dir = path.join(this.deps.workDir, 'download')
    const dest = path.join(dir, release.asset.name)
    this.abort = new AbortController()
    this.set({ phase: 'downloading', release, received: 0, total: release.asset.size })
    try {
      await rm(dir, { recursive: true, force: true })
      await mkdir(dir, { recursive: true })
      let last = 0
      await downloadVerified({
        url: release.asset.url,
        dest,
        digest: release.asset.digest,
        signal: this.abort.signal,
        onProgress: (received, total) => {
          // A status per chunk would flood the IPC; one per percent is plenty.
          const t = total || release.asset.size
          if (received - last < t / 100 && received < t) return
          last = received
          this.set({ phase: 'downloading', release, received, total: t })
        },
      })
      this.set({ phase: 'downloaded', release })
    } catch (e) {
      if (this.abort?.signal.aborted) this.set({ phase: 'available', release })
      else this.set({ phase: 'error', message: messageOf(e), release })
    } finally {
      this.abort = null
    }
  }

  /** Stop a download in progress; the release stays on offer. */
  cancel(): void {
    this.abort?.abort()
  }

  /** Stage the downloaded app. On success the host should quit and call {@link swapOnQuit}. */
  async install(): Promise<void> {
    if (this.replacing || this.state.phase !== 'downloaded') return
    const release = this.state.release
    const file = path.join(this.deps.workDir, 'download', release.asset.name)
    this.set({ phase: 'installing', release, step: this.deps.installer.firstStep, fraction: 0 })
    try {
      await this.deps.installer.prepare(file, (step, fraction) =>
        this.set({ phase: 'installing', release, step, fraction }),
      )
      this.set({ phase: 'readyToRestart', release })
    } catch (e) {
      await this.deps.installer.discard().catch(() => {})
      this.set({ phase: 'error', message: messageOf(e), release })
    }
  }

  /** Called on the way out: start the swap if an update is staged. */
  swapOnQuit(): boolean {
    if (this.replacing || this.state.phase !== 'readyToRestart') return false
    this.deps.installer.launchSwap(formatVersion(this.deps.current), this.state.release.version)
    return true
  }

  private set(state: UpdatePhase): void {
    this.state = state
    this.deps.onStatus(this.status())
  }
}

/** Whether version string `a` is newer than `b`; false when either does not parse. */
function isNewer(a: string, b: string): boolean {
  const va = parseVersion(a)
  const vb = parseVersion(b)
  return !!va && !!vb && compareVersions(va, vb) > 0
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
