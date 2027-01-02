/**
 * @file worker/server/plugin-api/catalog.ts
 * @description The op catalog for a plugin: defining ops of its own, running
 * any op, and the descriptions a tool list or a console command is made from.
 *
 * To put its op names in `OpArgsMap`, a plugin augments `PluginOpArgs` in
 * `@renderer/worker/server/catalog/opArgs` itself: TypeScript merges a
 * declaration only into the module that declares it.
 */

export {
  MAX_ARRAY_ITEMS,
  MAX_OUTPUT_CHARS,
  TOOLSETS,
  TXN_BUSY_MESSAGE,
  TxnSegments,
  allOps,
  consoleCommandOps,
  defineOp,
  findOp,
  invokeOp,
  isMcpOp,
  mcpOps,
  paramsSchema,
  pathsInText,
  readToolArgs,
  registerPluginOps,
  runExclusive,
  runInTxn,
  serializeToolOutput,
  toolDescription,
  toolOps,
  toolSchema,
  toolsetOps,
  txnBusy,
  txnLabel,
  windowHost,
} from '../catalog'
export type { AnyOp, OpAlias, OpContext, OpImage, OpOutcome, OpTable, StrictObjectSchema, Toolset } from '../catalog'
export { checkArg, parseBoolText, parseNumberText } from '../catalog/argValues'
export { inQuotes, unquoteArg } from '../catalog/cmlFormat'
export { wrapList } from '../catalog/consoleFormat'
export { SCENE_FILE_RE, applyRendererArgs, openTarget, openableExtensions, readerTarget } from '../catalog/fileLoad'
export { globLiteral, globToRegExp, isGlob, unglob } from '../catalog/glob'
export { MCP_INSTRUCTIONS, TOOL_RULES } from '../catalog/guide'
export { OP_GROUPS } from '../catalog/op'
export type { OpGroup } from '../catalog/op'
export type { OpArgsMap, OpName } from '../catalog/opArgs'
export { renderImage } from '../catalog/ops/renderOps'
export { buildSceneSnapshot, formatSceneSnapshot } from '../catalog/ops/sceneSnapshot'
export { callerPath } from '../catalog/outputFile'
export {
  boolean,
  enumOf,
  integer,
  newName,
  numberListSize,
  objectId,
  optional,
  path,
  paths,
  rendererType,
  selection,
  string,
} from '../catalog/params'
export type { AtomSpec, Param, ParamMap } from '../catalog/params'
export {
  VIEW_PREFIX,
  expandPropPath,
  isObjectOfClass,
  isWildcardRef,
  nodePath,
  objectNodes,
  recordedPath,
  recordedPropPath,
  rendererNodesOf,
  resolvePropPath,
  resolveRef,
  resolveRefs,
  sceneNodes,
} from '../catalog/refs'
export type { PropTarget, RefKind, SceneNodeEntry } from '../catalog/refs'
export { SELECTION_CHEAT_SHEET } from '../catalog/selectionCheatSheet'
