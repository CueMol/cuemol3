/**
 * @file plugins/mcp/renderer/McpRoot.tsx
 * @description The plugin's mount point: it owns the `mcp` endpoint.
 *
 * Mounted while the plugin is enabled; the endpoint is
 * open while the "MCP server" setting is on as well. Each request is answered
 * by the worker; this only adds what the worker cannot know -- which tab is
 * active -- and records the running calls for the status bar. A .qsc that
 * `load_file` names is opened here, into a tab; the scene tools ask the
 * window from the worker (`WindowHostResponder` in core answers them).
 *
 * The one thing it does draw is the "Connect a client" dialog, opened from
 * the status bar popover and from Settings (`connectDialogStore.ts`).
 */

import React, { useEffect } from 'react'
import {
  controlLocalApi,
  useCueMol,
  useEnsureActiveScene,
  useCliAccessGranted,
  useLocalApiEndpoint,
  useLocalApiStatus,
  useOpenSceneFile,
  startupSettled,
  useSceneTabs,
  useTrackedEndpointCalls,
} from '@renderer/plugin-host/api'
import { mcpErrorResult, mcpOkResult } from '@shared/mcpResult'
import { mcpServices } from '../calls'
import type { McpCallResult } from '../shared/mcpTypes'
import { closeMcpConnectDialog, useMcpConnectDialog } from './connectDialogStore'
import { McpConnectDialog } from './McpConnectDialog'
import { beginMcpCall } from './mcpActivity'
import { useMcpPrefs } from './useMcpPrefs'

void React

export const McpRoot: React.FC = () => {
  const { cm } = useCueMol()
  const ensureActiveScene = useEnsureActiveScene()
  const { serverEnabled, port } = useMcpPrefs()
  // A call holds an undo transaction open in the worker.
  const calls = useTrackedEndpointCalls()
  const tabs = useSceneTabs()
  const openFile = useOpenSceneFile()
  const status = useLocalApiStatus()
  const connect = useMcpConnectDialog()

  /** `load_file` of a .qsc: opened the way File > Open does, into a tab. */
  const openSceneFile = async (filePath: string): Promise<McpCallResult> => {
    const opened = await openFile(filePath)
    if (!opened.ok) return mcpErrorResult(`Could not open the scene file ${filePath}${opened.error ? `: ${opened.error}` : '.'}`)
    return mcpOkResult({ scene: filePath, sceneId: opened.sceneId, active: true })
  }

  // The port row applies a value on Enter / blur only (McpPortSettingRow),
  // so each change reopens the server once. Declared ahead of the endpoint,
  // so on mount the port is set before the endpoint opens.
  useEffect(() => {
    void controlLocalApi({ action: 'setPort', port })
  }, [port])

  // `tritium_cli mcp` asked for the server: open it whatever the switch says.
  const cliLaunched = useCliAccessGranted('mcp')

  useLocalApiEndpoint('mcp', cm !== null && (serverEnabled || cliLaunched), {
    async handle({ reqId, kind, payload }) {
      if (!cm) throw new Error('CueMol is not ready yet.')
      switch (kind) {
        case 'describe': {
          const res = await mcpServices.invoke(cm, 'describe', {})
          if (!res.ok) throw new Error(res.error)
          return { instructions: res.instructions }
        }
        case 'listTools': {
          const res = await mcpServices.invoke(cm, 'listTools', {})
          if (!res.ok) throw new Error(res.error)
          return { tools: res.tools }
        }
        case 'callTool': {
          const p = payload as { name: string; arguments: Record<string, unknown> }
          const callId = `mcp-${reqId}`
          const end = beginMcpCall(p.name)
          return calls.track(reqId, callId, async () => {
            // After the launch's startup work: until the first scene is in,
            // the canvas is not bound yet and a scene made here would fail
            // half-built; the startup scripts want the worker's transaction too.
            await startupSettled()
            if (calls.stopped(reqId)) return mcpErrorResult('The call was cancelled.')
            const call = (target: { scene_uid: number; view_id: number }) =>
              mcpServices.invoke(
                cm,
                'callTool',
                { callId, name: p.name, arguments: p.arguments, sceneId: target.scene_uid, viewId: target.view_id },
                // A render can take minutes; the busy indicator is not the place.
                { quiet: true },
              )
            // With no tab in front, the worker is asked first without a scene,
            // as the console does: a tool on the tabs (list_scenes) runs
            // without one and leaves the strip alone, and only a tool that
            // needs a scene gets one made.
            const noActive = !(await tabs.list()).some((s) => s.active)
            let res = noActive ? await call({ scene_uid: 0, view_id: 0 }) : null
            if (res === null || (!res.ok && res.code === 'not-found')) {
              const target = await ensureActiveScene()
              if (!target) return mcpErrorResult('No scene is open in CueMol, and none could be made.')
              res = await call(target)
            }
            if (!res.ok) return mcpErrorResult(res.error)
            if (res.openScene) return await openSceneFile(res.openScene)
            return { content: res.content, isError: res.isError }
          }).finally(end)
        }
        default:
          throw new Error(`Unknown request: ${kind}`)
      }
    },
    cancel(reqId) {
      const callId = calls.stop(reqId)
      if (cm && callId) void mcpServices.invoke(cm, 'cancelCall', { callId })
    },
  })

  if (!status) return null
  return (
    <McpConnectDialog
      visible={connect.open}
      onClose={closeMcpConnectDialog}
      status={status}
      newToken={connect.newToken}
    />
  )
}
McpRoot.displayName = 'McpRoot'
