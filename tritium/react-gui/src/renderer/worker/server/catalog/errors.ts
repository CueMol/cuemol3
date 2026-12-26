/**
 * @file worker/server/catalog/errors.ts
 * @description The failures many ops report, worded once.
 *
 * A model reads these to decide its next call, so the same fault reads the
 * same way whichever op met it.
 */

export const NO_OBJECT = 'No object with that id in this scene.'
export const NO_RENDERER = 'No renderer with that id in this scene.'
export const NO_NODE = 'No node with that id and type in this scene.'
export const NO_MOLCOORD = 'No MolCoord object with that id in this scene.'
export const VIEW_UNREADABLE = 'The view could not be read.'

/**
 * `text` with the reason the service gave, for a failure the op words
 * itself: "The renderer could not be created: <reason>". The op's sentence
 * says what was being done; only the service knows why it could not be.
 */
export function withReason(text: string, failed: { error: string }): string {
  const reason = failed.error.trim()
  return reason === '' ? text : `${text.replace(/[.\s]+$/, '')}: ${reason}`
}
