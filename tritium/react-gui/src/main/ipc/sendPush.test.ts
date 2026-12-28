import { describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { IPC } from '@shared/ipcChannels'
import { sendPush } from './sendPush'

function fakeWindow(destroyed: boolean) {
  const send = vi.fn()
  const win = { isDestroyed: () => destroyed, webContents: { send } }
  return { send, win: win as unknown as BrowserWindow }
}

describe('sendPush', () => {
  it('sends to a live window only', () => {
    const live = fakeWindow(false)
    const gone = fakeWindow(true)
    sendPush(live.win, IPC.ROTATE_GESTURE, 3)
    sendPush(gone.win, IPC.ROTATE_GESTURE, 3)
    sendPush(null, IPC.ROTATE_GESTURE, 3)
    expect(live.send.mock.calls).toEqual([[IPC.ROTATE_GESTURE, 3]])
    expect(gone.send).not.toHaveBeenCalled()
  })
})
