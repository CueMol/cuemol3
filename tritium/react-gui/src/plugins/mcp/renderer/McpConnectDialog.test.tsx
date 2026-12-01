/**
 * @file plugins/mcp/renderer/McpConnectDialog.test.tsx
 * @description How a user gets the token into an MCP client.
 *
 * Two contracts. The snippet on screen is exactly what "Copy command" copies
 * and has the real token in it (a masked `<token>` was pasted as-is, the
 * issue this fixes), and "Copy token" copies the token alone. And Settings'
 * "New token..." makes one new token only after the confirm, then opens the
 * connect dialog flagged as new so the user sees and copies it.
 */

import React, { act } from 'react'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mountTree } from '@renderer/__test__/helpers/testHarness'
import type { LocalApiStatus } from '@renderer/plugin-host/api'

const control = vi.fn()
vi.mock('@renderer/plugin-host/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/plugin-host/api')>()),
  controlLocalApi: (...args: unknown[]) => control(...args),
}))

import { McpConnectDialog } from './McpConnectDialog'
import { McpTokenSettingRow } from './McpTokenSettingRow'
import { closeMcpConnectDialog, useMcpConnectDialog } from './connectDialogStore'

void React

const STATUS: LocalApiStatus = {
  listening: true,
  port: 27182,
  endpoints: ['mcp'],
  token: 'tok-123',
  error: null,
  infoFile: '/home/u/.cuemol/local-api.json',
}

const writeText = vi.fn(() => Promise.resolve())

beforeEach(() => {
  control.mockReset()
  writeText.mockClear()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  closeMcpConnectDialog()
})

afterEach(() => {
  document.body.innerHTML = ''
})

function button(label: string): HTMLButtonElement {
  const b = [...document.body.querySelectorAll('button')].find((x) => x.textContent === label)
  if (!b) throw new Error(`no button "${label}"`)
  return b
}

describe('McpConnectDialog', () => {
  it('shows the snippet it copies, with the real token, and copies the token alone', () => {
    const t = mountTree(<McpConnectDialog visible onClose={() => {}} status={STATUS} />)
    const shown = document.body.querySelector('textarea')!.value
    expect(shown).toContain('Bearer tok-123')
    expect(shown).toContain('http://127.0.0.1:27182/mcp')

    act(() => button('Copy command').click())
    expect(writeText).toHaveBeenLastCalledWith(shown)
    act(() => button('Copy token').click())
    expect(writeText).toHaveBeenLastCalledWith('tok-123')
    t.unmount()
  })
})

describe('McpTokenSettingRow', () => {
  let dialog: { open: boolean; newToken: boolean } = { open: false, newToken: false }
  const Probe: React.FC = () => {
    dialog = useMcpConnectDialog()
    return null
  }

  it('makes a new token only on confirm, then opens the dialog as new', async () => {
    control.mockResolvedValue({ ...STATUS, token: 'tok-new' })
    const t = mountTree(<><McpTokenSettingRow /><Probe /></>)

    act(() => button('New token...').click())
    act(() => button('Cancel').click())
    expect(control).not.toHaveBeenCalled()

    act(() => button('New token...').click())
    act(() => button('Create new token').click())
    await act(async () => { await flushPromises() })
    expect(control).toHaveBeenCalledTimes(1)
    expect(control).toHaveBeenCalledWith({ action: 'regenerateToken' })
    expect(dialog).toEqual({ open: true, newToken: true })
    t.unmount()
  })
})
