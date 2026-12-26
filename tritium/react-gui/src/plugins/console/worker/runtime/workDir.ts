/**
 * @file plugins/console/worker/runtime/workDir.ts
 * @description The directory a submission's relative paths are read against:
 * the panel's own, kept between submissions, or the one a caller (the command
 * line) passes with each.
 */


/**
 * The working directory relative paths are read from.
 *
 * The one piece of state the worker half keeps. Everything else the console
 * knows -- what is loaded, what is selected, what is visible -- belongs to the
 * C++ scene, which is what makes a second window or a script see the same
 * thing the console does.
 */
let workingDir = ''

/** The directory a relative path is read from. Shared with completion. */
export function currentDir(): string {
  if (workingDir === '') {
    try {
      workingDir = process.cwd()
    } catch {
      workingDir = '/'
    }
  }
  return workingDir
}

/** A working directory a run reads and `cd` moves. */
export interface WorkDir {
  get(): string
  set(dir: string): void
}

/**
 * The panel's directory, or the caller's own when it passed one. A caller
 * with its own (the command-line client, one per terminal) gets the result
 * back in the outcome, so the worker keeps nothing for it between runs.
 */
export function workDirFor(args: { cwd?: string }): WorkDir {
  if (args.cwd === undefined) {
    return { get: currentDir, set: (dir) => { workingDir = dir } }
  }
  let dir = args.cwd
  return { get: () => dir, set: (d) => { dir = d } }
}
