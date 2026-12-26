/**
 * @file httpTransport.ts
 * @description The running app as a `ConsoleTransport`, over its local API
 * server. The edit lock and the protocol check live here: both exist only
 * because the app is another process with other clients.
 */

import { randomUUID } from 'node:crypto'
import { CONSOLE_PROTOCOL } from '@cuemol/console-kit'
import type { ConsoleInfoResponse, ConsoleRunResponse, ConsoleCompleteResponse } from '@cuemol/console-kit'
import { post, quitApp, readInfo } from './connection'
import type { ConsoleTransport, RunFn } from './transport'

/** What `post` reports for an app without `/console/lock` (404). */
const LOCK_UNSUPPORTED = 'This CueMol has no edit lock.'

const run: RunFn = (req, signal) => post<ConsoleRunResponse>('/console/run', req, signal)

/** Take the app's edit lock; false from an app that has none. Rejects when another client holds it. */
async function acquireLock(owner: string): Promise<boolean> {
  try {
    await post('/console/lock', { action: 'acquire', owner }, undefined, LOCK_UNSUPPORTED)
    return true
  } catch (e) {
    // An app from before the lock: go on without one.
    if ((e as Error).message === LOCK_UNSUPPORTED) return false
    throw e
  }
}

/** Installed from npm, this command and the app update separately. */
function versionWarning(info: ConsoleInfoResponse | null): string | null {
  if (!info || info.protocol === CONSOLE_PROTOCOL) return null
  const [older, newer] = (info.protocol ?? 0) < CONSOLE_PROTOCOL ? ['CueMol3', 'tritium_cli'] : ['tritium_cli', 'CueMol3']
  return `${older} is older than ${newer}; some commands may not work. Update ${older}.`
}

/** The app the info file names; `ensureApp` or `readInfo` has found it there. */
export const httpTransport: ConsoleTransport = {
  info: () => post<ConsoleInfoResponse>('/console/info', {}).catch(() => null),
  run,
  // Held from before the first run to after the last, so that no other client
  // edits or switches tabs in between (local-api-server.md, edit lock).
  together: async (runs) => {
    const lock = randomUUID()
    if (!(await acquireLock(lock))) return runs(run)
    try {
      return await runs((req, signal) => run({ ...req, lock }, signal))
    } finally {
      await post('/console/lock', { action: 'release', owner: lock }, undefined, LOCK_UNSUPPORTED).catch(() => {})
    }
  },
  complete: (req) => post<ConsoleCompleteResponse>('/console/complete', req),
  quit: quitApp,
  describe: (info) => {
    const file = readInfo()
    if (file instanceof Error) throw file
    return { where: [`127.0.0.1:${file.port}`, `pid ${file.pid}`], warning: versionWarning(info) }
  },
}
