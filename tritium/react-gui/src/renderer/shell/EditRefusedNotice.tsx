/**
 * @file shell/EditRefusedNotice.tsx
 * @description Says why an edit did nothing: a console command, an MCP call
 * or an agent turn is running on the scene (`worker/server/actions/guiEdit.ts`).
 *
 * One place for every edit, since most callers only log a failed one. A drag
 * is refused once a frame, so there is one notice, shown again only after a
 * pause. Renders nothing.
 */

import { useEffect, useRef } from 'react'
import { useCueMol } from '@renderer/hooks/cuemol/useCueMol'
import { useNotify } from './notifications'

/** Refusals closer together than this belong to the same notice. */
const QUIET_MS = 3000

export function EditRefusedNotice(): null {
  const { cm } = useCueMol()
  const notifyApi = useNotify()
  const last = useRef<{ id: number; at: number } | null>(null)

  useEffect(() => {
    if (!cm) return
    return cm.subscribeEditRefused(() => {
      const now = Date.now()
      const prev = last.current
      if (prev && now - prev.at < QUIET_MS) {
        prev.at = now
        return
      }
      if (prev) notifyApi.dismiss(prev.id)
      const id = notifyApi.notify({
        severity: 'warning',
        message: 'The scene was not changed.',
        detail: 'A command or an AI agent turn is running on it. Edit again when it has finished, or stop it.',
      })
      last.current = { id, at: now }
    })
  }, [cm, notifyApi])

  return null
}
