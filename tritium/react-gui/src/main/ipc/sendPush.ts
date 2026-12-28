/**
 * @file main/ipc/sendPush.ts
 * @description Sends a push channel of `shared/ipcContract.ts` to a window.
 *
 * The counterpart of the preload's `onPush`: channel and payload are checked
 * against the same map on this side too. ESLint rejects a raw
 * `webContents.send` anywhere else in main.
 */

import type { BrowserWindow, WebContents } from 'electron'
import type { PushArgs, PushChannel } from '@shared/ipcContract'

/**
 * Push `payload` on `channel`. Does nothing when there is no window or it is
 * already destroyed; a caller that has to know checks for itself first.
 *
 * @param target - the window, or one page of it
 */
export function sendPush<C extends PushChannel>(
  target: BrowserWindow | WebContents | null | undefined,
  channel: C,
  ...payload: PushArgs<C>
): void {
  // Before `webContents`, which throws on a destroyed window.
  if (!target || target.isDestroyed()) return
  const contents = 'webContents' in target ? target.webContents : target
  contents.send(channel, ...payload)
}
