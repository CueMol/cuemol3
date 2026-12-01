/**
 * @file plugins/mcp/renderer/connectDialogStore.ts
 * @description Whether the "Connect a client" dialog is open, and whether it
 * was opened right after a new token was made.
 *
 * The dialog is opened from the status bar popover and from Settings, and
 * mounted once by `McpRoot`; a module store rather than React state because
 * the three are mounted in different places.
 */

import { useSyncExternalStore } from 'react'

export interface McpConnectDialogState {
  open: boolean
  /** Opened by Settings' "New token...": the dialog says the token is new. */
  newToken: boolean
}

let state: McpConnectDialogState = { open: false, newToken: false }
const listeners = new Set<() => void>()

function set(next: McpConnectDialogState): void {
  state = next
  for (const l of listeners) l()
}

/** Open the dialog; `newToken` when a new token was just made. */
export function openMcpConnectDialog(opts: { newToken?: boolean } = {}): void {
  set({ open: true, newToken: opts.newToken ?? false })
}

/** Close the dialog. */
export function closeMcpConnectDialog(): void {
  if (state.open) set({ ...state, open: false })
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** The dialog's state. */
export function useMcpConnectDialog(): McpConnectDialogState {
  return useSyncExternalStore(subscribe, () => state)
}
