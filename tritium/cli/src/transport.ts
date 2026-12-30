/**
 * @file transport.ts
 * @description Whom the command line talks to (`ConsoleTransport`, in
 * @cuemol/console-kit), with the signal this process aborts a run with.
 *
 * Today's transports: a running app over its local API server
 * (`httpTransport.ts`), and the engine in this process (`headless.ts`).
 */

import type * as kit from '@cuemol/console-kit'

export type RunFn = kit.RunFn<AbortSignal>
export type ConsoleTransport = kit.ConsoleTransport<AbortSignal>
