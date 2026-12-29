/**
 * @file worker/server/catalog/opRuntime.ts
 * @description The one way an op is run, and the undo transaction its
 * callers run ops inside.
 *
 * Every caller -- an agent turn, a console submission -- goes through
 * `invokeOp`, so what is true of running an op (a throw becomes a failure; a
 * successful mutating op marks the transaction as changed) is true for all of
 * them, and there is one place to add whatever later has to see every op that
 * runs.
 *
 * The transaction rule is shared for the same reason. A caller opens one
 * transaction for a unit the user thinks of as one action (a console
 * submission, an MCP call; an agent turn opens a run of them, `TxnSegments`)
 * and:
 *
 * - commits it when anything changed, even when a later op failed or the run
 *   was stopped. C++ `rollbackTxn` really reverts, so rolling back would undo
 *   edits the user has already watched appear.
 * - rolls it back when nothing changed. Committing an empty transaction
 *   clears the redo stack, so a read-only action would silently cost the user
 *   their redo.
 *
 * Only one such action runs at a time. The callers do not share a queue (an
 * agent turn, the console panel, the command line and an MCP client each
 * start on their own), and a second one started inside the first's
 * transaction would have its edits committed or undone with the first's. So
 * each caller checks `txnBusy()` before it starts and refuses rather than
 * waits: an agent turn can sit on its transaction for minutes while the
 * model thinks, longer than any remote caller should hang. An edit made in the
 * GUI meanwhile is refused too, on the scene whose transaction is open
 * (`actions/guiEdit.ts`).
 */

import type { Scene } from '@cuemol/core/src/wrappers/Scene'
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext'
import { validateSelection } from '@renderer/worker/server/services/select/validateSelection'
import { asOneOp, insideOp, txnBegin, txnEnd, txnOpen } from '@renderer/worker/server/actions/actionLog'
import type { ActionSource } from '@renderer/worker/server/actions/actionLog'
import { noteOp } from '@renderer/worker/server/actions/serviceOps'
import { asAction } from '@renderer/worker/server/actions/guiEdit'
import type { AnyOp, OpContext, OpOutcome } from './op'
import { withoutTaskReport } from '@renderer/worker/server/services/helpers/taskReport'
import { invalidNameReason } from '@renderer/worker/shared/nodeName'
import type { ParamMap } from './params'
import { recordedPath, recordedPaths, sceneNodes } from './refs'

const log = console

/**
 * The first selection argument that does not compile, as an error; else null.
 *
 * Checked before the op runs, for every caller alike, so a typo is reported as
 * a typo before anything has changed. An empty one is left to the op, where it
 * means "none" or "everything".
 */
function invalidSelection(op: AnyOp, ctx: WorkerContext, args: Record<string, unknown>, sceneId: number): string | null {
  for (const [name, p] of Object.entries(op.params as ParamMap)) {
    const v = args[name]
    if (p.semantic !== 'selection' || typeof v !== 'string' || v.trim() === '') continue
    if (!validateSelection(ctx, { selStr: v, sceneId }).ok) return `${name}: "${v}" is not a valid selection.`
  }
  return null
}

/**
 * The first name argument that cannot be a name, as an error; else null.
 *
 * Here, where every caller of an op arrives, and not where arguments are read:
 * MCP and the agent read a string without looking at its semantic kind, and
 * the PyMOL and ChimeraX consoles call an op with arguments of their own.
 */
function invalidName(op: AnyOp, args: Record<string, unknown>): string | null {
  for (const [name, p] of Object.entries(op.params as ParamMap)) {
    const v = args[name]
    if (p.semantic !== 'newName' || typeof v !== 'string') continue
    const reason = invalidNameReason(v)
    if (reason) return `${name}: ${reason}`
  }
  return null
}

/** The semantic kinds whose value is a node uid. */
const REF_SEMANTICS = new Set(['object', 'renderer', 'node'])

/**
 * The path of each node argument, read before the op runs: a delete or a
 * rename would leave nothing (or another name) to read afterwards.
 */
function refPaths(op: AnyOp, ctx: WorkerContext, args: Record<string, unknown>, sceneId: number): Record<string, string> {
  const params = op.params as ParamMap
  const wanted = Object.keys(params).filter(
    (n) => REF_SEMANTICS.has(params[n].semantic ?? '') && (typeof args[n] === 'number' || Array.isArray(args[n])),
  )
  if (wanted.length === 0) return {}
  let nodes: ReturnType<typeof sceneNodes>
  try {
    nodes = sceneNodes(ctx, sceneId)
  } catch {
    return {}
  }
  const out: Record<string, string> = {}
  for (const name of wanted) {
    const v = args[name]
    if (Array.isArray(v)) {
      out[name] = recordedPaths(nodes, v as number[])
      continue
    }
    const path = recordedPath(nodes, v as number)
    if (path !== null) out[name] = path
  }
  return out
}

/**
 * `given` with a null for every optional argument that was left out: `run`
 * tells "not given" by null alone, while a caller may omit it (`CallArgs`).
 */
function withNulls(op: AnyOp, given: Record<string, unknown>): Record<string, unknown> {
  const args = { ...given }
  for (const [name, p] of Object.entries(op.params as ParamMap)) {
    if (p.optional && args[name] === undefined) args[name] = null
  }
  return args
}

/** Whether a successful call belongs in the action log. */
function recordable(op: AnyOp, args: Record<string, unknown>, mutated: boolean): boolean {
  if (op.mutates || mutated) return true
  return typeof op.replay === 'function' ? op.replay(args) : op.replay === true
}

/**
 * Run one op.
 *
 * Never throws: an op that throws is reported as a failure, because a throw
 * must not take its caller's transaction with it.
 *
 * A successful op that changed something is added to the action log of the
 * transaction it ran in (`actions/actionLog.ts`); the services it calls do
 * not add themselves as well.
 *
 * Reports to the long-task indicator are switched off for the op (see
 * `withoutTaskReport`).
 *
 * @param given - already read into the op's parameter types (`readToolArgs`,
 *   or a console's binder). An optional one may be left out.
 */
export async function invokeOp(
  op: AnyOp,
  callCtx: WorkerContext,
  given: Record<string, unknown>,
  oc: OpContext,
): Promise<OpOutcome> {
  const args = withNulls(op, given)
  // An op runs inside a batch (console, qax macro, agent, MCP): the services
  // it reaches do not report to the long-task indicator (see taskReport.ts).
  const ctx = withoutTaskReport(callCtx)
  const badSel = invalidSelection(op, ctx, args, oc.sceneId)
  if (badSel) return { ok: false, error: badSel }
  const badName = invalidName(op, args)
  if (badName) return { ok: false, error: badName }
  // An op run by another op is part of that one, which is what is recorded.
  const logged = txnOpen(oc.sceneId) && !insideOp(oc.sceneId)
  const refs = logged ? refPaths(op, ctx, args, oc.sceneId) : {}
  let mutated = false
  const watched: OpContext = { ...oc, markMutated: () => { mutated = true; oc.markMutated() } }
  let outcome: OpOutcome
  try {
    outcome = await asOneOp(oc.sceneId, async () => op.run(ctx, args, watched))
  } catch (e) {
    log.warn(`[worker] op ${op.name} threw:`, e)
    outcome = { ok: false, error: e instanceof Error ? e.message : `${op.name} failed.` }
  }
  if (outcome.ok && op.mutates) oc.markMutated()
  if (outcome.ok && logged && recordable(op, args, mutated)) {
    noteOp(oc.sceneId, op.name, { ...args }, () => refs)
  }
  return outcome
}

/** Transactions open now, from any caller. */
let openTxns = 0

/** Whether an action's transaction is open, so another must not start. */
export function txnBusy(): boolean {
  return openTxns > 0
}

/** What a caller refused by `txnBusy()` reports. */
export const TXN_BUSY_MESSAGE =
  'CueMol is busy: another command or agent turn is running. Try again when it has finished.'

/**
 * Run `body` inside one undo transaction, then commit or roll back by the
 * rule above.
 *
 * @param mutated - read after `body` settles (or throws): whether anything
 *   was changed. The caller owns the flag because it is also what it reports.
 * @param source - who asked, for the action log's row.
 */
export async function runInTxn<T>(
  scene: Scene,
  label: string,
  mutated: () => boolean,
  body: () => Promise<T>,
  source: ActionSource = 'cmd',
): Promise<T> {
  scene.startUndoTxn(label)
  txnBegin(scene, label, source)
  openTxns++
  try {
    return await asAction(body)
  } finally {
    openTxns--
    const commit = mutated()
    if (commit) scene.commitUndoTxn()
    else scene.rollbackUndoTxn()
    txnEnd(scene, commit)
  }
}

/**
 * Run `body` outside any transaction (an op whose `outsideTxn` holds), yet
 * as busy as one: no other command, call or turn may start until it ends,
 * since a scene save or open must not have edits land in the middle.
 */
export async function runExclusive<T>(body: () => Promise<T>): Promise<T> {
  openTxns++
  try {
    return await asAction(body)
  } finally {
    openTxns--
  }
}

/**
 * One action's undo transactions, opened when an op needs one and closed at
 * a break: an agent turn.
 *
 * A turn cannot be one transaction from start to end, because some ops must
 * run outside any (`outsideTxn`: saving a scene, clearing the undo data).
 * So the caller opens a transaction before each other op unless one is open
 * (`open`), and closes it before such an op and when the action ends
 * (`close`). Each one closes by the rule above. The ops that force a break
 * empty the undo stack anyway, so the user loses no step they could have
 * undone; between breaks, Cmd+Z still undoes the whole request.
 *
 * Holds no busy lock of its own: between two transactions none is open, so
 * the caller holds `runExclusive` for the whole action.
 */
export class TxnSegments {
  private sceneId: number | null = null
  private scene: Scene | null = null
  private changed = false

  constructor(
    private readonly label: string,
    private readonly source: ActionSource,
  ) {}

  /** Open a transaction on `scene` unless one is already open on it. */
  open(scene: Scene): void {
    if (this.sceneId === scene.uid) return
    this.close()
    scene.startUndoTxn(this.label)
    txnBegin(scene, this.label, this.source)
    openTxns++
    this.scene = scene
    this.sceneId = scene.uid
    this.changed = false
  }

  /** The open transaction changed something, so it is to be committed. */
  markMutated(): void {
    this.changed = true
  }

  /** Close the open transaction, if any: commit if it changed something, else roll back. */
  close(): void {
    const scene = this.scene
    if (scene === null) return
    this.scene = null
    this.sceneId = null
    openTxns--
    if (this.changed) scene.commitUndoTxn()
    else scene.rollbackUndoTxn()
    txnEnd(scene, this.changed)
  }
}

/** A transaction label from what the user typed or asked: one line, bounded. */
export function txnLabel(prefix: string, text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return `${prefix}${flat.length > 40 ? `${flat.slice(0, 40)}...` : flat}`
}
