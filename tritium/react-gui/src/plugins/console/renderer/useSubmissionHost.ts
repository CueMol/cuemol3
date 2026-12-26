/**
 * @file plugins/console/renderer/useSubmissionHost.ts
 * @description The app as `runSubmission` sees it: the worker client, the tab
 * strip, File > Open and quitting. Shared by the panel's runner and the
 * command line's endpoint.
 */

import { useMemo } from 'react'
import { useCueMol, useEnsureActiveScene, useOpenSceneFile, useSceneTabs } from '@renderer/plugin-host/api'
import { IPC } from '@shared/ipcChannels'
import { consoleServices } from '../calls'
import type { SubmissionHost } from '../shared/runSubmission'

/** The host for a submission, or null while CueMol is not ready. */
export function useSubmissionHost(): SubmissionHost | null {
  const { cm } = useCueMol()
  const ensureActiveScene = useEnsureActiveScene()
  const tabs = useSceneTabs()
  const openScene = useOpenSceneFile()
  return useMemo(
    () =>
      cm && {
        runCommand: (args, opts) => consoleServices.invoke(cm, 'runCommand', args, opts),
        ensureActiveScene,
        tabs,
        openScene,
        quit: (force) => { void window.electronAPI?.invoke(IPC.APP_QUIT, { force }) },
      },
    [cm, ensureActiveScene, tabs, openScene],
  )
}
