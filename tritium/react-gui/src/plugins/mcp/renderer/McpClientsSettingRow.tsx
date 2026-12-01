/**
 * @file plugins/mcp/renderer/McpClientsSettingRow.tsx
 * @description Settings > MCP Server > Clients: opens the "Connect a client"
 * dialog, so someone who has just switched the plugin on in Settings goes on
 * from there.
 */

import React from 'react'
import { ButtonRow, FormButton } from '@renderer/h3-kit/form'
import { openMcpConnectDialog } from './connectDialogStore'

void React

/** See the file header. */
export const McpClientsSettingRow: React.FC = () => (
  <ButtonRow>
    <FormButton onClick={() => openMcpConnectDialog()}>Connect a client...</FormButton>
  </ButtonRow>
)
McpClientsSettingRow.displayName = 'McpClientsSettingRow'
