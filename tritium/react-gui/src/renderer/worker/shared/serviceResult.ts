/**
 * @file worker/shared/serviceResult.ts
 * @description A worker service's `Result` as the outcome an op reports: the
 * payload under `data`, a failure with its reason alone.
 */

import type { Result } from './result'

/** A service answer as an op's outcome. */
export type NormalizedResult = { ok: true; data?: unknown } | { ok: false; error: string }

/** The service's payload as `data` (empty when it had none), or its failure. */
export function normalizeServiceResult(result: Result<object>): NormalizedResult {
  if (!result.ok) return { ok: false, error: result.error }
  // The flag carries nothing for the caller.
  const { ok: _ok, ...data } = result
  void _ok
  return { ok: true, data }
}
