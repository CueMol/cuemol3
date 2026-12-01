/**
 * @file plugins/mcp/manifest.ts
 * @description What the MCP plugin contributes.
 *
 * Separate from `index.ts` so the id can be imported without pulling the
 * plugin's React tree in with it.
 */

import type { PluginManifest } from '@renderer/plugin-host/api'
import { DEFAULT_LOCAL_API_PORT } from '@shared/types/localApi'
import { MCP_CLIENTS_ROW, MCP_PLUGIN_ID, MCP_PREF_KEYS, MCP_TOKEN_ROW } from './shared/mcpTypes'

export const mcpManifest: PluginManifest = {
  id: MCP_PLUGIN_ID,
  name: 'MCP Server',
  version: '1.0.0',
  description:
    'Experimental. Lets an AI client on this computer (Claude Code, Claude Desktop, ...) ' +
    'drive CueMol through the Model Context Protocol.',
  // Off by default: it opens a port, which nobody should get without asking.
  defaultEnabled: false,
  // `tritium_cli mcp` turns it on for that run: running the command is the asking.
  cliActivatedBy: 'mcp',
  contributes: {
    statusBar: [{ id: 'mcp' }],
    settings: [
      {
        key: MCP_PREF_KEYS.serverEnabled,
        label: 'Accept connections',
        description:
          'Serve MCP clients on this computer. Turning this off closes the port but keeps the ' +
          'status bar item, from which it can be turned back on.',
        control: { kind: 'toggle' },
        // On: switching the plugin on is already the user asking for the server.
        default: true,
      },
      {
        key: MCP_CLIENTS_ROW,
        label: 'Clients',
        description:
          'The command or settings that connect Claude Code, Codex, Antigravity or another ' +
          'MCP client, with the token filled in.',
        control: { kind: 'custom', wide: true },
      },
      {
        key: MCP_PREF_KEYS.port,
        label: 'Port',
        description:
          'The port on 127.0.0.1 the server listens on. After changing it, set the clients ' +
          'up again (Connect a client...).',
        control: { kind: 'custom', wide: true },
        default: DEFAULT_LOCAL_API_PORT,
      },
      {
        key: MCP_TOKEN_ROW,
        label: 'Token',
        description:
          'The token clients send is made on the first run and kept. Make a new one only if it ' +
          'leaked; every client must then be set up again.',
        control: { kind: 'custom', wide: true },
      },
    ],
  },
}
