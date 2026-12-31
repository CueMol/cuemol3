/**
 * @file features/inspector/schema/shared/scalarKind.ts
 * @description The kind of scalar scheme a renderer has, read off its property
 * list. The list carries no class name of a nested object, so the kind is told
 * by the children the scheme property has there.
 */

import type { ScalarSchemeId } from '@renderer/worker/server/services/rend/scalarScheme'
import type { PropCtx } from '@renderer/features/inspector/schema/types'

export interface ScalarSchemeRowsOptions {
  /** The scheme property: `sphr_scheme`, `vdwr_scheme` or `width_scheme`. */
  prop: string
  /** What the value is, lower case: `radius` or `width`. */
  quantity: 'radius' | 'width'
  /** The label of the default kind: where the numbers come from without a scheme. */
  defaultLabel: string
  /** The renderer already has a radius per element without a scheme (`cpk`). */
  elementByDefault?: boolean
  /** Offer the range of the drawn residues (a main-chain renderer). */
  residues?: boolean
}

/** What decides the value: a scheme, or the putty settings of a tube. */
export type ScalarKind = ScalarSchemeId | 'putty'

/** The kind in effect, or null on a renderer without the property. */
export function scalarKind(ctx: PropCtx, prop: string): ScalarKind | null {
  if (!ctx.get(prop)) return null
  const has = (child: string): boolean => ctx.get(`${prop}.${child}`) !== undefined
  if (has('size')) return 'paint'
  if (has('propname')) return 'atomprop'
  if (has('source')) return ctx.value(`${prop}.source`) === 'occ' ? 'occ' : 'bfac'
  if (has('auto')) return 'dist'
  if (has('val_C')) return 'element'
  if (has('val')) return 'uniform'
  return hasPutty(ctx) ? 'putty' : 'default'
}

/** True when a tube has the putty settings on, in effect or under a scheme. */
export function hasPutty(ctx: PropCtx): boolean {
  const mode = ctx.value('putty_mode')
  return mode !== undefined && mode !== 'none'
}
