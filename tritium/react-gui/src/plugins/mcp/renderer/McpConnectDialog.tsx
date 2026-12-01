/**
 * @file plugins/mcp/renderer/McpConnectDialog.tsx
 * @description How to connect an MCP client, one client at a time, and the
 * bearer token itself.
 *
 * The snippet is shown with the real token in it, so what is on screen is
 * what to paste: selecting the text works as well as the copy button. Hiding
 * the token protected nothing -- the server listens on 127.0.0.1 only, and
 * the same token is in the info file in the clear -- while a hidden one got
 * pasted as a placeholder. The token exists from the first launch (main makes
 * one when none is stored); a new one is made from Settings
 * (`McpTokenSettingRow`), which then opens this dialog with `newToken` set.
 */

import React, { useEffect, useState } from 'react'
import { Button, Callout } from '@blueprintjs/core'
import { DialogShell } from '@renderer/plugin-host/api'
import type { LocalApiStatus } from '@renderer/plugin-host/api'
import { Field, FormButton, SegmentField, TextAreaField, TextField } from '@renderer/h3-kit/form'
import { MCP_CLIENTS } from './clientSetup'
import type { McpClientId } from './clientSetup'

void React

/** The client last shown, so reopening the dialog lands on it. */
let lastClient: McpClientId = 'claude'

type Copied = 'snippet' | 'token' | null

export interface McpConnectDialogProps {
  visible: boolean
  onClose: () => void
  status: LocalApiStatus
  /** Opened right after a new token was made: say so, and that clients must be set up again. */
  newToken?: boolean
}

export const McpConnectDialog: React.FC<McpConnectDialogProps> = ({ visible, onClose, status, newToken = false }) => {
  const [clientId, setClientId] = useState<McpClientId>(lastClient)
  const [copied, setCopied] = useState<Copied>(null)
  const client = MCP_CLIENTS.find((c) => c.id === clientId) ?? MCP_CLIENTS[0]
  const url = `http://127.0.0.1:${status.port}/mcp`

  useEffect(() => { lastClient = clientId }, [clientId])
  useEffect(() => { setCopied(null) }, [clientId, visible])
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(null), 1500)
    return () => clearTimeout(t)
  }, [copied])

  const snippet = client.snippet(url, status.token)
  const copy = (what: Exclude<Copied, null>, text: string) => {
    void navigator.clipboard?.writeText(text)
    setCopied(what)
  }

  return (
    <DialogShell
      visible={visible}
      title="Connect a client"
      width="5xl"
      onCancel={onClose}
      footerActions={<Button onClick={onClose}>Close</Button>}
    >
      <div className="mcp-connect">
        {newToken && (
          <Callout intent="success" compact>
            A new token was created. Set up each client again with the command below.
          </Callout>
        )}
        {!status.listening && (
          <Callout intent="warning" compact>
            {status.error
              ? `The server could not start: ${status.error}`
              : 'The server is not accepting connections now. Turn it on from the MCP item in the status bar.'}
          </Callout>
        )}
        <SegmentField
          value={clientId}
          onValueChange={setClientId}
          options={MCP_CLIENTS.map((c) => ({ value: c.id, label: c.label }))}
        />
        <div className="mcp-connect-head">
          <span className="type-body">{client.where}</span>
          <FormButton intent="primary" onClick={() => copy('snippet', snippet)}>
            {copied === 'snippet' ? 'Copied' : client.copyLabel}
          </FormButton>
        </div>
        <TextAreaField value={snippet} onChange={() => {}} readOnly mono minRows={1} maxRows={12} />
        {client.note && <span className="type-caption mcp-connect-note">{client.note}</span>}

        <Field label="Token" inline fill>
          <div className="mcp-connect-token">
            <TextField value={status.token} onChange={() => {}} readOnly mono />
            <FormButton onClick={() => copy('token', status.token)}>
              {copied === 'token' ? 'Copied' : 'Copy token'}
            </FormButton>
          </div>
        </Field>
        <span className="type-caption mcp-connect-note">
          The token is also in {status.infoFile || '~/.cuemol/local-api.json'}. Do not share it; if it
          leaks, make a new one in Settings &gt; MCP Server. After a new token or port, set the
          clients up again.
        </span>
      </div>
    </DialogShell>
  )
}
McpConnectDialog.displayName = 'McpConnectDialog'
