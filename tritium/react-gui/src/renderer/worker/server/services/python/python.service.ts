/**
 * @file worker/server/services/python/python.service.ts
 * @description Puts the Python commands in the op catalogue, in a build that
 * has Python (docs/architecture/python-api.md). It has no service of its own.
 */

import type { CueMol } from '@cuemol/core/src/cuemol'
import { hasPython } from './pythonBridge'
import { registerPythonOps } from './userScripts'

/** Python starts with the engine, so its commands are not known before. */
export function engineReady(cm: CueMol): void {
  if (hasPython(cm)) registerPythonOps(cm)
}
