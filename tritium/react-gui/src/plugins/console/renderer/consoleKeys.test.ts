/**
 * @file plugins/console/renderer/consoleKeys.test.ts
 * @description The prompt's rules where one key means different things: in
 * a search, on a menu, inside a pasted script, during an IME conversion.
 */

import { describe, expect, it } from 'vitest'
import { layoutSections } from '@cuemol/console-kit'
import { INITIAL_PROMPT, completionSpan, promptCompleted, promptEnter, promptKey } from './consoleKeys'
import type { PromptContext, PromptKey, PromptState } from './consoleKeys'

const HISTORY = ['list_cameras', 'get bgcolor', 'view']
const CANDIDATES = ['bg_color', 'bg_gradient'].map((c) => ({ label: c, replacement: `${c} `, kind: 'command' as const, group: 'commands' }))
const ctx: PromptContext = { history: HISTORY, sections: layoutSections(CANDIDATES, 80) }

/** A key at the end of `value`. */
function key(k: string, value = '', more: Partial<PromptKey> = {}): PromptKey {
  return { key: k, value, selStart: value.length, selEnd: value.length, ...more }
}

/** Press keys one after another, each on the text the last one left. */
function press(state: PromptState, value: string, keys: (string | [string, Partial<PromptKey>])[]) {
  let text = value
  let last = promptKey(state, key('Shift', text), ctx)
  for (const k of keys) {
    const [name, more] = typeof k === 'string' ? [k, {}] : k
    last = promptKey(last.state, key(name, text, more), ctx)
    for (const fx of last.effects) if (fx.type === 'text') text = fx.text
  }
  return { ...last, text }
}

describe('promptKey', () => {
  it('walks the history only from the first and the last line of a pasted script', () => {
    const up = promptKey(INITIAL_PROMPT, key('ArrowUp', 'draft'), ctx)
    expect(up.handled).toBe(true)
    expect(up.effects).toEqual([{ type: 'text', text: 'list_cameras', caret: 12 }])
    // Down from there brings the draft back.
    expect(promptKey(up.state, key('ArrowDown', 'list_cameras'), ctx).effects).toEqual([{ type: 'text', text: 'draft', caret: 5 }])

    // On the second line, Up moves the caret: the browser's business.
    expect(promptKey(INITIAL_PROMPT, key('ArrowUp', 'a\nb'), ctx)).toMatchObject({ handled: false, effects: [] })
    expect(promptKey(INITIAL_PROMPT, key('ArrowDown', 'a\nb', { selStart: 0, selEnd: 0 }), ctx).handled).toBe(false)
  })

  it('leaves every key to an IME that is converting', () => {
    for (const k of ['Tab', 'ArrowUp', 'Escape']) {
      expect(promptKey(INITIAL_PROMPT, key(k, 'x', { ime: true }), ctx)).toEqual({ state: INITIAL_PROMPT, effects: [], handled: false })
    }
  })

  it('searches on Ctrl-R, and Esc puts back what was typed and remembers the pattern', () => {
    const found = press(INITIAL_PROMPT, 'draft', [['r', { ctrl: true }], 'b', 'g'])
    expect(found.text).toBe('get bgcolor')
    // The match is selected, as zsh highlights it.
    expect(found.effects).toEqual([{ type: 'text', text: 'get bgcolor', caret: 4, select: 2 }])

    const esc = promptKey(found.state, key('Escape', found.text), ctx)
    expect(esc.effects).toEqual([{ type: 'text', text: 'draft', caret: 5 }])
    expect(esc.state).toMatchObject({ search: null, lastPattern: 'bg', recall: { index: null } })
  })

  it('ends a search on any other key, which then acts from the match', () => {
    const found = press(INITIAL_PROMPT, 'draft', [['r', { ctrl: true }], 'b', 'g'])
    // Up goes on from the match to the line before it; the caret drops the selection first.
    const up = promptKey(found.state, key('ArrowUp', found.text, { selStart: 4, selEnd: 6 }), ctx)
    expect(up.state.search).toBeNull()
    expect(up.effects).toEqual([
      { type: 'caret', caret: 4 },
      { type: 'text', text: 'view', caret: 4 },
    ])
    // Enter runs the match.
    expect(promptEnter(found.state, ctx)).toMatchObject({ run: true, state: { search: null } })
  })

  it('asks for a completion on Tab, then walks the candidates it listed', () => {
    const tab = promptKey(INITIAL_PROMPT, key('Tab', 'bg'), ctx)
    expect(tab).toMatchObject({ handled: true, effects: [{ type: 'complete' }] })
    // Shift+Tab with nothing listed is the way out of the prompt.
    expect(promptKey(INITIAL_PROMPT, key('Tab', 'bg', { shift: true }), ctx).handled).toBe(false)

    const listed = promptCompleted(INITIAL_PROMPT, completionSpan('bg', 2), { ok: true, replacement: 'bg_', messages: [], candidates: CANDIDATES })
    expect(listed.effects).toEqual([{ type: 'text', text: 'bg_', caret: 3 }])

    const second = press(listed.state, 'bg_', ['Tab', 'Tab'])
    expect(second.text).toBe('bg_gradient ')
    // Enter takes the selection and runs nothing.
    expect(promptEnter(second.state, ctx)).toMatchObject({ run: false, state: { menuView: null } })
    // Esc goes back to what the candidates share.
    const esc = promptKey(second.state, key('Escape', second.text), ctx)
    expect(esc.effects).toEqual([{ type: 'text', text: 'bg_', caret: 3 }])
    expect(esc.state.menuView).toBeNull()
    // Any other key accepts what is shown.
    expect(promptKey(second.state, key('x', second.text), ctx)).toMatchObject({ handled: false, state: { menuView: null } })
  })
})

describe('promptCompleted', () => {
  it('completes the word before the caret on its own line and keeps what follows', () => {
    const value = 'fetch 1crn\nload f, car, protein\nview'
    const span = completionSpan(value, 22) // after "car"
    expect(span.line).toBe('load f, car')
    const out = promptCompleted(INITIAL_PROMPT, span, { ok: true, replacement: 'load f, cartoon, ', messages: [] })
    // The `, ` the completion ends with is already there after the caret.
    expect(out.effects).toEqual([{ type: 'text', text: 'fetch 1crn\nload f, cartoon, protein\nview', caret: 26 }])
  })

  it('notes why nothing was found, and a failure', () => {
    const none = promptCompleted(INITIAL_PROMPT, completionSpan('zz', 2), { ok: true, replacement: null, messages: [{ kind: 'output', text: 'no match' }] })
    expect(none).toMatchObject({ effects: [], state: { notes: [{ text: 'no match' }] } })
    const failed = promptCompleted(INITIAL_PROMPT, completionSpan('zz', 2), { ok: false, error: 'boom' })
    expect(failed.state.notes).toEqual([{ kind: 'error', text: 'Error: boom' }])
  })
})
