/**
 * @file transport.ts
 * @description Whom the command line talks to: something that runs console
 * submissions. Today that is a running app over its local API server
 * (`httpTransport.ts`); the rest of the client knows only this interface.
 *
 * Arguments and answers are the `/console/*` wire types as they are.
 */

import type {
  AppQuitResponse,
  ConsoleCompleteRequest,
  ConsoleCompleteResponse,
  ConsoleInfoResponse,
  ConsoleRunRequest,
  ConsoleRunResponse,
} from '@cuemol/console-kit'

/** Run one submission; aborting `signal` stops it there and rejects. */
export type RunFn = (req: ConsoleRunRequest, signal: AbortSignal) => Promise<ConsoleRunResponse>

export interface ConsoleTransport {
  /** What the other side is and which dialects it speaks, or null when it does not say. */
  info(): Promise<ConsoleInfoResponse | null>
  run: RunFn
  /** Call `runs` with a `RunFn` whose runs no other client gets in between of. */
  together<T>(runs: (run: RunFn) => Promise<T>): Promise<T>
  complete(req: ConsoleCompleteRequest): Promise<ConsoleCompleteResponse>
  /** Ask it to quit; resolves once it has, or was told not to. */
  quit(force: boolean, signal: AbortSignal): Promise<AppQuitResponse['outcome']>
  /** For the banner: where it is, and a warning about the pairing (versions apart), if any. */
  describe(info: ConsoleInfoResponse | null): { where: string[]; warning: string | null }
}
