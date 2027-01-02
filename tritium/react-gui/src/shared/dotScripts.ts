/**
 * @file shared/dotScripts.ts
 * @description Where the user's Python scripts are in the dot directory.
 * Apart from `dotDir.ts`, which needs Node, so that the renderer can use it.
 */

/** `<dot directory>/scripts`. */
export function dotScriptsDir(dotDir: string): string {
  return `${dotDir.replace(/[\\/]+$/, '')}/scripts`
}
