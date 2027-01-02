/**
 * @file plugins/agent/worker/tools/index.ts
 * @description The tools the model may call, and the adapter that hands them
 * to the SDK.
 *
 * The tools are the core op catalogue's `tool: 'core'` ops
 * (`worker/server/catalog`), in its order: the schema is generated from each
 * op's parameters, and a call reads the model's arguments into the op's types
 * and runs it through the catalogue's `invokeOp`. Nothing here declares an
 * operation of its own.
 */

import { jsonSchema, tool } from 'ai'
import type { ToolSet } from 'ai'
import type { WorkerContext } from '@renderer/worker/server/plugin-api/scene'
import { getSceneOrNull } from '@renderer/worker/server/plugin-api/scene'
import {
  allOps,
  invokeOp,
  readToolArgs,
  toolOps,
  TOOLSETS,
  toolDescription,
  toolSchema,
  toolsetOps,
  windowHost,
} from '@renderer/worker/server/plugin-api/catalog'
import type { AnyOp, OpContext, Toolset } from '@renderer/worker/server/plugin-api/catalog'
import type { ModelMessage } from 'ai'
import { serializeToolOutput, toolModelOutput } from '../toolOutput'
import type { ToolRunOutput } from '../toolOutput'
import type { AgentTool, ToolOutcome, TurnContext } from './types'

/** What an op needs from the turn it runs in. */
function opContextOf(ctx: WorkerContext, turn: TurnContext, openScene: (path: string) => void): OpContext {
  return {
    sceneId: turn.sceneId,
    viewId: turn.viewId,
    callId: turn.callId,
    markMutated: () => {
      turn.mutated = true
      turn.txn.markMutated()
    },
    noteStream: turn.noteStream,
    // Unique per tag within the call, as OpContext promises; `cancelTurn`
    // finds each one by what noteStream recorded.
    streamId: (tag) => `${turn.turnId}:${turn.callId}:${tag}`,
    cancelled: () => turn.aborted?.() ?? false,
    // A model names a file, never a place: what it writes goes to the
    // desktop, unless the user wrote the path in the request.
    fileAccess: 'requested',
    requestedPaths: turn.requestedPaths,
    window: windowHost(ctx),
    retarget: turn.retarget,
    openScene,
  }
}

/** Open a scene file through the window and move the turn to its scene. */
async function openSceneFile(ctx: WorkerContext, turn: TurnContext, path: string): Promise<ToolOutcome> {
  const res = await windowHost(ctx)('openSceneFile', { path })
  if (!res.ok) return res
  turn.retarget({ sceneId: res.data.sceneId, viewId: res.data.viewId })
  return { ok: true, data: { scene: path, sceneId: res.data.sceneId, active: true, ...(res.data.warnings ? { warnings: res.data.warnings } : {}) } }
}

/** One op as the model sees it. */
function opTool(op: AnyOp): AgentTool {
  return {
    name: op.name,
    description: toolDescription(op),
    parameters: toolSchema(op),
    mutates: op.mutates,
    ...(op.outsideTxn && {
      outsideTxn: (input: Record<string, unknown>) => {
        const args = readToolArgs(op, input, { nullString: true })
        return typeof args !== 'string' && (op.outsideTxn?.(args) ?? false)
      },
    }),
    async run(ctx, input, turn): Promise<ToolOutcome> {
      const args = readToolArgs(op, input, { nullString: true })
      if (typeof args === 'string') return { ok: false, error: args }
      let sceneFile: string | null = null
      const outcome = await invokeOp(op, ctx, args, opContextOf(ctx, turn, (path) => { sceneFile = path }))
      // A scene file (load_file of a .qsc) is opened by the window, the way
      // File > Open does, and the turn goes on in the scene it opened into.
      if (!outcome.ok || sceneFile === null) return outcome
      return openSceneFile(ctx, turn, sceneFile)
    },
  }
}

function byName(a: AgentTool, b: AgentTool): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

/** The name of the tool that switches toolsets on. */
export const ENABLE_TOOLSETS = 'enable_toolsets'

/** The tool lists made from the catalogue. */
interface ToolTables {
  ops: readonly AnyOp[]
  /** The tools each toolset adds once it is on. */
  toolsetTools: ReadonlyMap<string, readonly AgentTool[]>
  /** Which toolset a tool belongs to; absent for a core tool. */
  toolsetOf: ReadonlyMap<string, string>
  /** The tools always offered: the core ops, and the switch for the rest. */
  core: readonly AgentTool[]
  /** Every tool a turn may offer, toolsets included, by name. */
  all: readonly AgentTool[]
}

let tables: ToolTables | null = null

/**
 * The tool lists, made from the catalogue on first use and again only when it
 * changes: a plugin's ops are registered after this module has loaded (the
 * glob order of the worker services), and a turn never starts before that.
 */
function toolTables(): ToolTables {
  const ops = allOps()
  if (tables?.ops === ops) return tables
  const toolsets = TOOLSETS.filter((ts) => !ts.optional || toolsetOps(ts.id).length > 0)
  const toolsetTools = new Map(toolsets.map((ts) => [ts.id as string, toolsetOps(ts.id).map(opTool)]))
  const toolsetOf = new Map(
    [...toolsetTools].flatMap(([id, tools]) => tools.map((t) => [t.name, id] as const)),
  )
  const core = [...toolOps().map(opTool), enableToolsetsTool(toolsets)].sort(byName)
  const all = [...core, ...[...toolsetTools.values()].flat()].sort(byName)
  tables = { ops, toolsetTools, toolsetOf, core, all }
  return tables
}

/**
 * Switch toolsets on for the rest of the conversation.
 *
 * Kept on once on, so the tool list -- part of the cached prompt prefix --
 * changes once per toolset rather than back and forth.
 *
 * @param toolsets - the ones that have a tool in this build
 */
function enableToolsetsTool(toolsets: readonly Toolset[]): AgentTool {
  return {
    name: ENABLE_TOOLSETS,
    description:
      'Switch on more tools for this conversation. The tools below are always available; ' +
      'these groups add more once switched on, from your next step: ' +
      toolsets.map((ts) => `"${ts.id}" -- ${ts.description}`).join(' ') +
      ' Switch a group on only when the request needs it.',
    parameters: {
      type: 'object',
      properties: {
        toolsets: {
          type: 'array',
          description: 'The groups to switch on.',
          items: { type: 'string', enum: toolsets.map((ts) => ts.id) },
        },
      },
      required: ['toolsets'],
      additionalProperties: false,
    },
    mutates: false,
    run(_ctx, input, turn) {
      const asked = Array.isArray(input.toolsets) ? input.toolsets.map(String) : []
      const unknown = asked.filter((id) => !toolTables().toolsetTools.has(id))
      if (unknown.length > 0) {
        return { ok: false, error: `No toolset named ${unknown.join(', ')}. Known: ${toolsets.map((t) => t.id).join(', ')}.` }
      }
      for (const id of asked) turn.toolsets.add(id)
      return {
        ok: true,
        data: {
          enabled: [...turn.toolsets],
          tools: asked.flatMap((id) => (toolTables().toolsetTools.get(id) ?? []).map((t) => t.name)),
        },
      }
    },
  }
}

/** The tools always offered: the core ops, and the switch for the rest. */
export function agentTools(): readonly AgentTool[] {
  return toolTables().core
}

/** Every tool a turn may offer, toolsets included, by name. */
export function allAgentTools(): readonly AgentTool[] {
  return toolTables().all
}

/**
 * The names to offer this step: every tool that is core (or unknown to the
 * catalogue, as a test's own tool is), plus the switched-on toolsets'.
 */
export function activeToolNames(tools: readonly AgentTool[], enabled: ReadonlySet<string>): string[] {
  return tools
    .filter((t) => {
      const ts = toolTables().toolsetOf.get(t.name)
      return ts === undefined || enabled.has(ts)
    })
    .map((t) => t.name)
}

/**
 * The toolsets an earlier turn of this conversation switched on, read back
 * from its tool calls, so they stay on without the renderer keeping state.
 */
export function toolsetsEnabledIn(history: readonly ModelMessage[]): Set<string> {
  const out = new Set<string>()
  for (const msg of history) {
    if (msg.role !== 'assistant' || !Array.isArray(msg.content)) continue
    for (const part of msg.content) {
      if (part.type !== 'tool-call' || part.toolName !== ENABLE_TOOLSETS) continue
      const ids = (part.input as { toolsets?: unknown } | undefined)?.toolsets
      if (!Array.isArray(ids)) continue
      for (const id of ids) if (toolTables().toolsetTools.has(String(id))) out.add(String(id))
    }
  }
  return out
}

/** Lookup by the name the model used. */
export function findTool(name: string): AgentTool | undefined {
  return allAgentTools().find((t) => t.name === name)
}

/**
 * The catalogue as the SDK takes it, bound to one turn.
 *
 * @param tools - the catalogue; taken as an argument so a test can supply its
 *   own without mocking this module.
 * @param strict - whether to ask the provider to enforce each schema as it
 *   samples. Not every provider can do that for a catalogue this size; see
 *   `usesStrictTools`.
 */
export function buildAiSdkTools(
  tools: readonly AgentTool[],
  ctx: WorkerContext,
  turn: TurnContext,
  strict: boolean,
): ToolSet {
  const out: ToolSet = {}
  for (const t of tools) {
    out[t.name] = tool({
      description: t.description,
      inputSchema: jsonSchema<Record<string, unknown>>(
        t.parameters as unknown as Parameters<typeof jsonSchema>[0],
      ),
      strict,
      execute: (input: unknown, { toolCallId }: { toolCallId: string }) =>
        runQueued(t, ctx, turn, input as Record<string, unknown>, toolCallId),
      // A picture cannot ride inside the JSON text; this puts it next to it.
      toModelOutput: ({ output }: { output: ToolRunOutput }) => toolModelOutput(output),
    })
  }
  return out
}

/**
 * Run one tool call, after every earlier call of this turn has finished.
 *
 * The SDK runs a step's calls concurrently. Serialising them keeps the scene
 * edits in the order the model asked for, which is what the transcript and
 * the undo transactions both describe.
 *
 * @returns the serialized outcome, which is what the model reads, with the
 *   outcome's picture beside it when it has one. A failure
 *   is reported inside it as `ok: false` rather than by throwing: throwing
 *   would make the SDK replace the payload with its own error text, and only
 *   not every provider has a notion of an errored tool result.
 */
function runQueued(
  t: AgentTool,
  ctx: WorkerContext,
  turn: TurnContext,
  input: Record<string, unknown>,
  toolCallId: string,
): Promise<ToolRunOutput> {
  const run = turn.queue.then(async (): Promise<ToolRunOutput> => {
    let outcome: ToolOutcome
    try {
      // Saving a scene or clearing the undo data runs between the turn's
      // transactions; any other call inside one, opened if none is.
      if (t.outsideTxn?.(input)) {
        turn.txn.close()
      } else {
        const scene = getSceneOrNull(ctx, turn.sceneId)
        if (scene) turn.txn.open(scene)
      }
      outcome = await t.run(ctx, input, { ...turn, callId: toolCallId })
    } catch (e) {
      outcome = { ok: false, error: e instanceof Error ? e.message : `${t.name} failed.` }
    }
    // A mutating tool that succeeded changed the scene: the turn reports it,
    // and the transaction it ran in is committed rather than rolled back.
    if (t.mutates && outcome.ok) {
      turn.mutated = true
      turn.txn.markMutated()
    }
    turn.outcomes.set(toolCallId, outcome)
    const text = serializeToolOutput(outcome)
    return outcome.ok && outcome.image ? { text, image: outcome.image } : text
  })

  // An aborted stream closes without waiting for a running tool, so the loop
  // waits on these before it closes the undo transaction.
  turn.inflight.add(run)
  void run.finally(() => turn.inflight.delete(run))
  turn.queue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}
