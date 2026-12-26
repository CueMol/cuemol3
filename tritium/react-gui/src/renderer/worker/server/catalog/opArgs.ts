/**
 * @file worker/server/catalog/opArgs.ts
 * @description The arguments of each op by its name, as types.
 *
 * What names an op in code -- a GUI service recording what it did, a dialect
 * command running one -- is checked against the op's declaration through
 * `OpArgsMap`. Types only: importing this pulls in no op.
 */

import type { CoreOp } from './index'
import type { ArgsOf, ParamMap } from './params'

type NullableKeys<T> = { [K in keyof T]-?: null extends T[K] ? K : never }[keyof T]

/** The arguments a caller writes: as `run` receives them, but an optional one may be left out. */
export type CallArgs<P extends ParamMap> = Omit<ArgsOf<P>, NullableKeys<ArgsOf<P>>> &
  Partial<Pick<ArgsOf<P>, NullableKeys<ArgsOf<P>>>>

/** Op name -> the arguments it is called with, for a union of ops. */
export type ArgsByName<O extends { name: string; params: ParamMap }> = { [T in O as T['name']]: CallArgs<T['params']> }

/**
 * The ops a plugin adds. A plugin whose ops are named in code extends this by
 * declaration merging, next to the list it registers (mdtools/worker/trajOps.ts).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface PluginOpArgs {}

export type OpArgsMap = ArgsByName<CoreOp> & PluginOpArgs

export type OpName = Extract<keyof OpArgsMap, string>
