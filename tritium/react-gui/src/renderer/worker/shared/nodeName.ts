/**
 * @file worker/shared/nodeName.ts
 * @description What a name may hold: the name of a scene, object, renderer,
 * renderer group, camera, style set, or anything else a scene file stores by
 * name.
 *
 * A control character is refused. XML 1.0 cannot hold one (apart from tab, LF
 * and CR, not even as a character reference), so a name with one could not be
 * read back from a saved .qsc; and a name is shown on one line and typed at a
 * console. Quotes and backslashes are fine: the C++ side escapes them where a
 * name goes into JSON.
 *
 * Checked on the string as it was given, before any trim: `trim()` drops a
 * leading or trailing tab or line break, and whether such a name is refused
 * must not depend on which entry point it came through.
 */

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/

/** Why `name` cannot be used as a name, or null when it can. */
export function invalidNameReason(name: string): string | null {
  return CONTROL_CHAR.test(name)
    ? 'A name cannot hold a control character (a tab, a line break, ...).'
    : null
}
