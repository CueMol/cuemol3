/**
 * @file plugins/console/shared/runSubmission.ts
 * @description Running one submission to the end, for the panel and for
 * the command line alike.
 *
 * Usually that is one worker call. A scene command splits it: the worker
 * stops there and hands the command back (`sceneRequest`), this does it on
 * the tab strip, and the rest goes to the worker again, against whatever
 * scene is active by then. So `create_scene; fetch 1crn` fetches into the new
 * scene, and each scene's commands are one undo transaction in that scene.
 *
 * What it needs of the app around it comes in as a `SubmissionHost`, so it
 * runs wherever there is a worker to call and scenes to switch between.
 */

import type { SceneTabs } from '@renderer/worker/shared/sceneTabOps'
import type { ConsoleEntry, DialectId, RunCommandArgs, RunCommandResult } from './consoleTypes'
import { doSceneRequest } from './sceneRequest'

/** What a submission needs of the app it runs in. */
export interface SubmissionHost {
  /** The worker's `runCommand`; `quiet` keeps it out of the busy indicator. */
  runCommand: (args: RunCommandArgs, opts?: { quiet: boolean }) => Promise<RunCommandResult>
  /** The scene and view to run in: the front molview, else the last one in front, else a new one. */
  ensureActiveScene: () => Promise<{ scene_uid: number; view_id: number } | undefined>
  tabs: SceneTabs
  /** Open a scene file the way File > Open does (`load x.qsc`), without an alert; the reason when it failed. */
  openScene: (filePath: string) => Promise<{ ok: true; warnings?: string[] } | { ok: false; error?: string }>
  /** Quit the app; `force` skips the save prompts. Returns at once, before it has quit. */
  quit: (force: boolean) => void
}

export interface SubmissionArgs {
  dialect: DialectId
  text: string
  runId: string
  /** The caller's own working directory (the command line); absent for the panel's. */
  cwd?: string
  /** Keep the worker calls out of the busy indicator (a script may run for minutes). */
  quiet?: boolean
  /** Whether Stop was pressed; checked between the parts of a split submission. */
  stopped: () => boolean
  /** A script file to run by its path, in place of `text` (`RunCommandArgs.scriptPath`). */
  scriptPath?: string
}

export interface SubmissionResult {
  entries: ConsoleEntry[]
  aborted: boolean
  interrupted: boolean
  /** Where `cd` left the caller's directory, when it passed one. */
  cwd?: string
}

export async function runSubmission(host: SubmissionHost, args: SubmissionArgs): Promise<SubmissionResult> {
  const entries: ConsoleEntry[] = []
  let cwd = args.cwd
  const failed = (text: string): SubmissionResult => {
    entries.push({ kind: 'error', text })
    return { entries, aborted: true, interrupted: false, cwd }
  }

  // The script file is sent until a call has read it. Once one has, what is
  // sent again after a scene command is the rest of its text: the worker
  // reads `scriptPath` in place of `text`, so sending the path again would
  // run the file from the top (and its scene commands) every time.
  let scriptPath = args.scriptPath
  const run = (target: { scene_uid: number; view_id: number }, text: string) =>
    host.runCommand(
      {
        dialect: args.dialect,
        sceneId: target.scene_uid,
        viewId: target.view_id,
        text,
        runId: args.runId,
        cwd,
        ...(scriptPath !== undefined ? { scriptPath } : {}),
      },
      args.quiet ? { quiet: true } : undefined,
    )

  let text = args.text
  for (;;) {
    // With no molview in front (no tab, or Settings), the worker is asked
    // first without a scene: a tab command (list_scenes) runs without one and
    // leaves the strip alone, and only a command that needs a scene gets one
    // resolved -- the molview last in front, or a new one.
    const noActive = !(await host.tabs.list()).some((sc) => sc.active)
    let res = noActive ? await run({ scene_uid: 0, view_id: 0 }, text) : null
    if (res === null || (!res.ok && res.code === 'not-found')) {
      const target = await host.ensureActiveScene()
      if (!target) return failed('Error: no scene to run against')
      res = await run(target, text)
    }
    if (!res.ok) return failed(`Error: ${res.error}`)
    scriptPath = undefined
    entries.push(...res.entries)
    cwd = res.cwd ?? cwd
    if (res.aborted) return { entries, aborted: true, interrupted: res.interrupted, cwd }

    // `load x.qsc`: always alone on its line, so nothing follows it.
    if (res.openScene) {
      const opened = await host.openScene(res.openScene)
      if (!opened.ok) return failed(`Error: could not open ${res.openScene}${opened.error ? `: ${opened.error}` : ''}`)
      for (const w of opened.warnings ?? []) entries.push({ kind: 'warning', text: w })
    }
    if (!res.sceneRequest) return { entries, aborted: false, interrupted: false, cwd }

    // `quit` / `exit`: the host runs the save prompts and quits. Not awaited, so
    // this run is answered (to the panel, or to tritium_cli) before the
    // window goes; whatever followed is dropped.
    if (res.sceneRequest.op === 'quit') {
      host.quit(res.sceneRequest.force)
      return { entries, aborted: false, interrupted: false, cwd }
    }

    const done = await doSceneRequest(host.tabs, res.sceneRequest)
    if (!done.ok) return failed(done.error)
    for (const line of done.lines) entries.push({ kind: 'output', text: line })
    if (!res.rest) return { entries, aborted: false, interrupted: false, cwd }
    if (args.stopped()) {
      entries.push({ kind: 'warning', text: 'Interrupted.' })
      return { entries, aborted: true, interrupted: true, cwd }
    }
    text = res.rest
  }
}
