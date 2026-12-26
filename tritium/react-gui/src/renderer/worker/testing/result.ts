/**
 * @file worker/testing/result.ts
 * @description Reading a service's `Result` in a test.
 */

import type { OkOf } from '@renderer/worker/shared/result'

/** The success branch; a failure fails the test with the service's reason. */
export function okOf<R extends { ok: boolean }>(res: R): OkOf<R> {
  if (!res.ok) throw new Error(`expected success, got ${JSON.stringify(res)}`)
  return res as unknown as OkOf<R>
}

/** The reason a service failed with; undefined when it succeeded. */
export function errorOf(res: { ok: true } | { ok: false; error: string }): string | undefined {
  return res.ok ? undefined : res.error
}
