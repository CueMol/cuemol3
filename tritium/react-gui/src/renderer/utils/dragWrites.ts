/**
 * @file utils/dragWrites.ts
 * @description Turns the three callbacks of `useRealtimeDragProp` into
 * property writes with the options the worker's drag protocol wants
 * (`PropWriteOpts`: preview / commit / abort).
 */

import type { UseRealtimeDragPropOptions } from '@renderer/hooks/react/useRealtimeDragProp'

/** Options of one write; absent for a plain commit. */
export interface DragWriteOpts {
  mode: 'preview' | 'commit' | 'abort'
  originalValue?: number
  originalWasDefault?: boolean
}

/**
 * @param realtime - whether the drag previews. Without it the object never
 *   left its value, so the release is a plain write with no options.
 * @param write - writes one value; its promise paces the previews.
 */
export function dragWrites(
  realtime: boolean | undefined,
  write: (value: number, opts?: DragWriteOpts) => void | Promise<unknown>,
): Required<Pick<UseRealtimeDragPropOptions, 'onPreview' | 'onCommit' | 'onAbort'>> {
  const abort = (original: number, wasDefault: boolean): void => {
    void write(original, { mode: 'abort', originalWasDefault: wasDefault })
  }
  return {
    onPreview: (v) => write(v, { mode: 'preview' }),
    onCommit: (original, v, wasDefault, previewed) => {
      if (v === original) {
        // Back on the starting value: nothing to commit, but a previewed
        // object may still sit on an earlier frame.
        if (previewed) abort(original, wasDefault)
      } else if (realtime) {
        void write(v, { mode: 'commit', originalValue: original, originalWasDefault: wasDefault })
      } else {
        void write(v)
      }
    },
    onAbort: abort,
  }
}
