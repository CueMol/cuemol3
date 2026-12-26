/**
 * @file worker/shared/answerWindowRequest.ts
 * @description The answer to what an op in the worker asks of the window
 * (`windowTypes.ts`), given a tab strip and a way to open a scene file.
 *
 * Free of React and of the app's window, so any host that has scenes to list
 * and switch can answer the same way.
 */

import { fail } from '@renderer/worker/shared/result';
import type { WindowAnswer, WindowCalls, WindowKind, WindowScene } from './windowTypes'
import type { OpenScene, SceneTabs } from './sceneTabOps'
import { closeScene, createScene, switchScene } from './sceneTabOps'

/** Where the file went: the scene it opened into, or that it did not open. */
export type OpenSceneFileResult =
  | { ok: true; sceneId?: number; warnings?: string[] }
  | { ok: false; error?: string }

/** A scene as a request reports it. */
function windowScene(s: OpenScene): WindowScene {
  return { sceneId: s.sceneId, name: s.name, viewId: s.viewIds[0] ?? 0, active: s.active, modified: s.modified, tabs: s.viewIds.length }
}

/** The view to work on in `sceneId`: its first tab's, once the strip shows it. */
async function firstView(tabs: SceneTabs, sceneId: number): Promise<number> {
  return (await tabs.list()).find((s) => s.sceneId === sceneId)?.viewIds[0] ?? 0
}

/** Carry out one request on the tab strip. */
export async function answerWindowRequest(
  tabs: SceneTabs,
  openFile: (path: string) => Promise<OpenSceneFileResult>,
  kind: WindowKind,
  rawArgs: unknown,
): Promise<WindowAnswer<WindowKind>> {
  switch (kind) {
    case 'listScenes':
      return { ok: true, data: { scenes: (await tabs.list()).map(windowScene) } }
    case 'createScene': {
      const args = rawArgs as WindowCalls['createScene']['args']
      const made = await createScene(tabs, args.name)
      if (!made.ok) return made
      return { ok: true, data: { ...made.data, viewId: await firstView(tabs, made.data.sceneId) } }
    }
    case 'switchScene': {
      const args = rawArgs as WindowCalls['switchScene']['args']
      const res = await switchScene(tabs, args.sceneId)
      return res.ok ? { ok: true, data: windowScene(res.data) } : res
    }
    case 'closeScene': {
      const args = rawArgs as WindowCalls['closeScene']['args']
      const res = await closeScene(tabs, args.sceneId, args.discardChanges)
      return res.ok ? { ok: true, data: { sceneId: res.data.sceneId, name: res.data.name } } : res
    }
    case 'openSceneFile': {
      const args = rawArgs as WindowCalls['openSceneFile']['args']
      const opened = await openFile(args.path)
      if (!opened.ok || opened.sceneId === undefined) {
        return fail(`Could not open the scene file ${args.path}${opened.ok ? '.' : opened.error ? `: ${opened.error}` : '.'}`)
      }
      return {
        ok: true,
        data: {
          sceneId: opened.sceneId,
          viewId: await firstView(tabs, opened.sceneId),
          ...(opened.warnings ? { warnings: opened.warnings } : {}),
        },
      }
    }
    default:
      return fail(`Unknown window request: ${String(kind)}`)
  }
}
