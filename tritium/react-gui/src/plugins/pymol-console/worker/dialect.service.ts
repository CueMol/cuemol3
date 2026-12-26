/**
 * @file plugins/pymol-console/worker/dialect.service.ts
 * @description Adds the PyMOL dialect to the console when the engine starts.
 *
 * The worker loads every plugin's `worker/*.service.ts` at start; this one
 * offers no service of its own and only registers the dialect. Whether it may be
 * used is the renderer's to say (the plugin's switch): the worker holds it
 * either way.
 */

import { registerDialect } from '@plugins/console/worker/dialect-api'
import { PYMOL_DIALECT } from './index'

export function register(): void {
  registerDialect(PYMOL_DIALECT)
}
