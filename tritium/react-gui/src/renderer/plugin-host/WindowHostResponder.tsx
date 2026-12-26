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
import type { WindowAnswer, WindowKind, WindowRequest } from '@renderer/worker/shared/windowTypes'
import { answerWindowRequest } from '@renderer/worker/shared/answerWindowRequest'
import { useOpenSceneFile } from './openSceneFile'
import { useSceneTabs } from './sceneTabs'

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
