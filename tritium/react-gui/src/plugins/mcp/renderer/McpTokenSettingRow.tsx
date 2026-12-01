/**
 * @file plugins/mcp/renderer/McpTokenSettingRow.tsx
 * @description Settings > MCP Server > Token: makes a new bearer token.
 *
 * Rarely needed (main makes a token on the first run and keeps it), so it is
 * here rather than in the status bar popover or the connect dialog. After a
 * confirm it asks main for a new token and opens the connect dialog, which
 * shows the new token and the snippets with it, so the change is visible and
 * the clients can be set up again at once.
 */

import React, { useState } from 'react'
import { Alert } from '@blueprintjs/core'
import { controlLocalApi } from '@renderer/plugin-host/api'
import { useDarkPortalClass } from '@renderer/h3-kit/primitives'
import { ButtonRow, FormButton } from '@renderer/h3-kit/form'
import { openMcpConnectDialog } from './connectDialogStore'

void React

/** See the file header. */
export const McpTokenSettingRow: React.FC = () => {
  const portalClassName = useDarkPortalClass()
  const [confirm, setConfirm] = useState(false)
  const [failed, setFailed] = useState(false)

  const makeNewToken = async () => {
    setConfirm(false)
    const s = await controlLocalApi({ action: 'regenerateToken' })
    setFailed(!s)
    if (s) openMcpConnectDialog({ newToken: true })
  }

  return (
    <div className="mcp-port-row">
      <ButtonRow>
        <FormButton onClick={() => setConfirm(true)}>New token...</FormButton>
      </ButtonRow>
      {failed && <div className="type-caption mcp-port-state--error">The token could not be changed.</div>}
      <Alert
        isOpen={confirm}
        intent="primary"
        confirmButtonText="Create new token"
        cancelButtonText="Cancel"
        className={portalClassName}
        onConfirm={() => { void makeNewToken() }}
        onCancel={() => setConfirm(false)}
      >
        A new token replaces the current one. Clients set up with it stop working until they are
        set up again.
      </Alert>
    </div>
  )
}
McpTokenSettingRow.displayName = 'McpTokenSettingRow'
