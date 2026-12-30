/**
 * @file transport.ts
 * @description Whom the command line talks to: something that runs console
 * submissions. A running app over its local API server (tritium_cli's
 * `httpTransport.ts`), or an engine in the command line's own process
 * (react-gui's headless bundle). The command line knows only this interface.
 *
 * Arguments and answers are the `/console/*` wire types as they are.
 */

import type {
  AppQuitResponse,
  ConsoleDialectId,
  ConsoleCompleteRequest,
  ConsoleCompleteResponse,
  ConsoleInfoResponse,
  ConsoleRunRequest,
  ConsoleRunResponse,
} from './localApi'

/** What a transport reads of an `AbortSignal` (this package names neither DOM nor Node types). */
export interface StopSignal {
  readonly aborted: boolean
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void
}

/**
 * Run one submission; aborting `signal` stops it there. A transport to
 * another process rejects then; one that runs the engine itself may instead
 * resolve with what ran so far and `interrupted: true`.
 */
export type RunFn<S extends StopSignal = StopSignal> = (req: ConsoleRunRequest, signal: S) => Promise<ConsoleRunResponse>

/** One startup script (`~/.cuemol/startup.*`): run in a dialect, or skipped with the reason. */
export type StartupScript =
  | { path: string; run: true; dialect: ConsoleDialectId }
  | { path: string; run: false; reason: string }

export interface ConsoleTransport<S extends StopSignal = StopSignal> {
  /** What the other side is and which dialects it speaks, or null when it does not say. */
  info(): Promise<ConsoleInfoResponse | null>
  run: RunFn<S>
  /** Call `runs` with a `RunFn` whose runs no other client gets in between of. */
  together<T>(runs: (run: RunFn<S>) => Promise<T>): Promise<T>
  complete(req: ConsoleCompleteRequest): Promise<ConsoleCompleteResponse>
  /** Ask it to quit; resolves once it has, or was told not to. */
  quit(force: boolean, signal: S): Promise<AppQuitResponse['outcome']>
  /** For the banner: where it is, and a warning about the pairing (versions apart), if any. */
  describe(info: ConsoleInfoResponse | null): { where: string[]; warning: string | null }
  /**
   * Whether a submission asked to quit (`quit` in a script) since the last
   * call. Absent on a transport whose other side quits by itself.
   */
  quitRequested?(): boolean
  /**
   * The user's startup scripts, in running order, for the client to run
   * before its own input. Absent on a transport whose other side has run
   * them itself (the app does at launch).
   */
  startupScripts?(): Promise<StartupScript[]>
}
