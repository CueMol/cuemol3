/**
 * @file features/update/updateOrigin.ts
 * @description Which surface the user is driving the update from.
 *
 * Two independent ways through the same flow (main/updater):
 *   - 'notification': the startup check or the menu's Check for Updates;
 *     results, progress and the confirm dialog come as notifications.
 *   - 'settings': the Settings > Updates row; it shows every step itself,
 *     and no notification is raised for any of them.
 * The last surface the user acted on wins, and 'settings' lasts only while
 * the row is on screen: when it goes (UpdateCheckRow's unmount) the origin
 * returns to 'notification'. Left at 'settings', every later update -- found
 * by a check days after Settings was closed -- was shown nowhere.
 * UpdateBridge subscribes, and on that return puts an update still pending
 * into the notification center.
 */

/** See the file header. */
export type UpdateOrigin = 'notification' | 'settings'

let origin: UpdateOrigin = 'notification'
const listeners = new Set<() => void>()

/** Record where the user just acted (or that the Settings row went away). */
export function setUpdateOrigin(next: UpdateOrigin): void {
  if (origin === next) return
  origin = next
  for (const l of [...listeners]) l()
}

/** Call `listener` on every change of the origin; returns the unsubscribe. */
export function subscribeUpdateOrigin(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Where the flow in progress is shown. */
export function getUpdateOrigin(): UpdateOrigin {
  return origin
}
