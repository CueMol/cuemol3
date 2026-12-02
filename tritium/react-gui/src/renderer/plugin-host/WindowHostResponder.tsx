/**
 * @file plugin-host/WindowHostResponder.tsx
 * @description Answers what an op in the worker asks of the window: list,
 * make, switch to and close the scene tabs, and open a scene file
 * (`worker/server/catalog/windowHost.ts`).
 *
 * Core, not a plugin, and mounted once in `App`: the agent and MCP are
 * plugins switched on and off on their own, and both reach scenes through
 * the same ops, so the answer must be there whichever of them is on, and
 * only once. Renders nothing.
 */

import { useEffect, useRef } from 'react'
import { useCueMol } from '@renderer/hooks/cuemol/useCueMol'
import type {
  WindowAnswer,
  WindowCalls,
  WindowKind,
  WindowRequest,
  WindowScene,
} from '@renderer/worker/shared/windowTypes'
import { useOpenSceneFile } from './openSceneFile'
import type { OpenSceneFileResult } from './openSceneFile'
import { useSceneTabs } from './sceneTabs'
import type { OpenScene, SceneTabs } from './sceneTabs'
import { closeScene, createScene, switchScene } from './sceneTabOps'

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
        return { ok: false, error: `Could not open the scene file ${args.path}${opened.ok ? '.' : opened.error ? `: ${opened.error}` : '.'}` }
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
      return { ok: false, error: `Unknown window request: ${String(kind)}` }
  }
}

export function WindowHostResponder(): null {
  const { cm } = useCueMol()
  const tabs = useSceneTabs()
  const openFile = useOpenSceneFile()
  // Read at answer time, so a request is served with the strip as it is then.
  const current = useRef({ tabs, openFile })
  current.current = { tabs, openFile }

  useEffect(() => {
    if (!cm) return
    return cm.subscribeWindowRequests((req: WindowRequest) => {
      void (async () => {
        let answer: WindowAnswer<WindowKind>
        try {
          answer = await answerWindowRequest(current.current.tabs, current.current.openFile, req.kind, req.args)
        } catch (e) {
          answer = { ok: false, error: e instanceof Error ? e.message : String(e) }
        }
        await cm.invokeService('windowReply', { reqId: req.reqId, answer }, { quiet: true })
      })()
    })
  }, [cm])

  return null
}
