/**
 * @file plugins/console/renderer/consoleKeys.ts
 * @description What a key does at the console's prompt, as a function of the
 * prompt's state: the next state, and what to do to the textarea.
 *
 * The prompt has four things going on at once -- the history being walked
 * (Up / Down), a Ctrl-R search, the candidates of the last Tab, and the notes
 * a Tab left -- and most keys mean something different in each. Everything
 * here is a pure function of the state and the key, so those rules can be
 * read and tried without a DOM. `ConsolePrompt` holds the state and carries
 * out the effects.
 */

import {
  backspaceSearch,
  menuText,
  moveMenu,
  repeatSearch,
  searchLine,
  startSearch,
  typeSearch,
} from '@cuemol/console-kit'
import type { CompletionCandidate, CompletionMenu, GridSection, HistorySearch, MenuMove } from '@cuemol/console-kit'
import { IDLE, recallDown, recallUp } from '@renderer/utils/commandRecall'
import type { RecallState } from '@renderer/utils/commandRecall'
import type { ConsoleEntry } from '../shared/consoleTypes'

const NEWLINE = '\n'

/** A menu over a Tab's candidates, and where in the prompt it writes. */
export interface MenuView {
  menu: CompletionMenu
  /** The prompt before the caret's line. */
  before: string
  /** The prompt after the caret. */
  rest: string
}

/** Everything the prompt remembers between keys, apart from its text. */
export interface PromptState {
  /** The history line Up / Down are on. */
  recall: RecallState
  /** Why the last Tab found nothing; null when nothing is shown. */
  notes: ConsoleEntry[] | null
  /** The last Tab's candidates, listed or walked; null when none are shown. */
  menuView: MenuView | null
  /** Ctrl-R in progress; null when not searching. */
  search: HistorySearch | null
  /** The pattern the last search ended with, for an empty Ctrl-R. */
  lastPattern: string
}

export const INITIAL_PROMPT: PromptState = { recall: IDLE, notes: null, menuView: null, search: null, lastPattern: '' }

/** What to do to the textarea, in order. */
export type PromptEffect =
  /** Replace the whole text; the caret (or a selection of `select` characters from it) is set once the text is in. */
  | { type: 'text'; text: string; caret: number; select?: number }
  /** Move the caret at once, dropping a selection still to come. */
  | { type: 'caret'; caret: number }
  /** Ask the worker to complete at the caret. */
  | { type: 'complete' }
  | { type: 'focus' }

/** A keydown as the rules need it. */
export interface PromptKey {
  key: string
  ctrl?: boolean
  meta?: boolean
  alt?: boolean
  shift?: boolean
  /** The key belongs to an IME that is converting. */
  ime?: boolean
  /** The textarea's text and selection when the key came. */
  value: string
  selStart: number
  selEnd: number
}

export interface PromptOutcome {
  state: PromptState
  effects: PromptEffect[]
  /** The key was taken: the browser must not also act on it. */
  handled: boolean
}

/** What the rules read besides the state. */
export interface PromptContext {
  /** The dialect's history, newest first. */
  history: readonly string[]
  /** The menu's grid as laid out on screen, for the arrows. */
  sections: readonly GridSection[]
}

const MODIFIERS = ['Shift', 'Control', 'Alt', 'Meta']

/** The keys that walk an open menu. */
const MENU_ARROWS: Record<string, MenuMove> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }

/** The text after the caret up to the end of its line. */
export function restOfLine(rest: string): string {
  const end = rest.indexOf(NEWLINE)
  return end < 0 ? rest : rest.slice(0, end)
}

/**
 * The completed text before the caret, without a separator the text after
 * the caret already starts with (`, ` before `,`, a space before a space).
 * Only the caret's line counts: the newline before the next line is not a
 * space that would make the one after `, ` redundant.
 */
export function joinBeforeCaret(completed: string, rest: string): string {
  const sameLine = restOfLine(rest)
  if (completed.endsWith(', ') && /^\s*,/.test(sameLine)) return completed.slice(0, -2)
  if (completed.endsWith(' ') && /^\s/.test(sameLine)) return completed.slice(0, -1)
  return completed
}

/** Writing what the menu stands for before the caret, keeping the rest. */
function menuEffect(view: MenuView): PromptEffect {
  const head = joinBeforeCaret(menuText(view.menu), view.rest)
  return { type: 'text', text: view.before + head + view.rest, caret: view.before.length + head.length }
}

/** A search's line, its match selected (zsh highlights it). */
function searchEffect(s: HistorySearch, history: readonly string[]): PromptEffect {
  const { line, caret, matchLength } = searchLine(s, history)
  return { type: 'text', text: line, caret, select: matchLength }
}

function closeMenu(state: PromptState): PromptState {
  return { ...state, menuView: null, notes: null }
}

/** The search over, its line kept, with Up / Down to go on from the match. */
function endSearch(state: PromptState, s: HistorySearch): PromptState {
  return {
    ...state,
    search: null,
    lastPattern: s.pattern !== '' ? s.pattern : state.lastPattern,
    recall: s.index === null ? IDLE : { index: s.index, stashedDraft: s.original },
  }
}

/** Move the menu (starting it on a listed one) and show the selection. */
function walkMenu(state: PromptState, view: MenuView, move: MenuMove, ctx: PromptContext): PromptOutcome {
  const next = { ...view, menu: moveMenu(view.menu, move, ctx.sections) }
  return { state: { ...state, menuView: next, recall: IDLE }, effects: [menuEffect(next)], handled: true }
}

/**
 * What a keydown in the prompt does. Enter is not here: the textarea takes
 * it before its key handler (`promptEnter`).
 */
export function promptKey(state: PromptState, k: PromptKey, ctx: PromptContext): PromptOutcome {
  const pass: PromptOutcome = { state, effects: [], handled: false }
  // While converting, these keys belong to the IME: the arrows pick a
  // candidate and Tab accepts one.
  if (k.ime) return pass

  const anyMod = Boolean(k.ctrl || k.meta || k.alt)
  const plainCtrl = Boolean(k.ctrl) && !k.meta && !k.alt && !k.shift
  const lower = k.key.toLowerCase()
  const effects: PromptEffect[] = []
  let selStart = k.selStart
  let selEnd = k.selEnd

  const { search } = state
  if (search) {
    if (plainCtrl && lower === 'r') {
      const next = repeatSearch(search, ctx.history, state.lastPattern)
      return { state: { ...state, search: next }, effects: [searchEffect(next, ctx.history)], handled: true }
    }
    if (k.key === 'Escape' || (plainCtrl && lower === 'g')) {
      // Back to what was typed.
      return {
        state: { ...endSearch(state, search), recall: IDLE },
        effects: [{ type: 'text', text: search.original, caret: search.original.length }],
        handled: true,
      }
    }
    if (k.key === 'Backspace' && !anyMod) {
      const next = backspaceSearch(search)
      return { state: { ...state, search: next }, effects: [searchEffect(next, ctx.history)], handled: true }
    }
    if (k.key.length === 1 && !anyMod) {
      const next = typeSearch(search, k.key, ctx.history)
      return { state: { ...state, search: next }, effects: [searchEffect(next, ctx.history)], handled: true }
    }
    if (MODIFIERS.includes(k.key)) return pass
    // Any other key keeps the match and does what it does. The selection is
    // dropped at once: the key about to be handled reads or moves the caret.
    state = endSearch(state, search)
    const { caret } = searchLine(search, ctx.history)
    effects.push({ type: 'caret', caret })
    selStart = caret
    selEnd = caret
  } else if (plainCtrl && lower === 'r') {
    const next = startSearch(k.value)
    return { state: { ...closeMenu(state), search: next }, effects: [searchEffect(next, ctx.history)], handled: true }
  }

  const { menuView } = state
  const walking = menuView !== null && menuView.menu.selected >= 0
  if (k.key === 'Escape' && (menuView || state.notes)) {
    // Out of a menu, back to what was typed.
    if (menuView && walking) effects.push(menuEffect({ ...menuView, menu: { ...menuView.menu, selected: -1 } }))
    return { state: closeMenu(state), effects, handled: true }
  }

  if (k.key === 'Tab') {
    if (anyMod) return { state, effects, handled: false }
    // Shift+Tab steps back in a list; elsewhere it is left alone as the
    // way out of the prompt by keyboard. Plain Tab never moves focus.
    if (k.shift && !menuView) return { state, effects, handled: false }
    if (menuView) {
      const out = walkMenu(state, menuView, k.shift ? 'prev' : 'next', ctx)
      return { ...out, effects: [...effects, ...out.effects] }
    }
    return { state, effects: [...effects, { type: 'complete' }], handled: true }
  }

  const arrow = MENU_ARROWS[k.key]
  if (menuView && walking && arrow && !anyMod && !k.shift) {
    const out = walkMenu(state, menuView, arrow, ctx)
    return { ...out, effects: [...effects, ...out.effects] }
  }
  // Any other key accepts the menu and does what it does.
  if (menuView && !MODIFIERS.includes(k.key)) state = closeMenu(state)

  const unhandled: PromptOutcome = { state, effects, handled: false }
  if (k.key !== 'ArrowUp' && k.key !== 'ArrowDown') return unhandled
  if (anyMod || k.shift) return unhandled

  // Up and Down walk the history only from the first or the last line, so
  // they keep meaning "move the caret" inside a pasted script.
  const onFirstLine = !k.value.slice(0, selStart).includes(NEWLINE)
  const onLastLine = !k.value.slice(selEnd).includes(NEWLINE)
  let step
  if (k.key === 'ArrowUp') {
    if (!onFirstLine) return unhandled
    step = recallUp(state.recall, k.value, ctx.history)
  } else {
    if (!onLastLine) return unhandled
    step = recallDown(state.recall, ctx.history)
  }
  if (!step) return unhandled
  return {
    state: { ...state, recall: step.state },
    effects: [...effects, { type: 'text', text: step.draft, caret: step.draft.length }],
    handled: true,
  }
}

/**
 * Enter at the prompt. In a menu it takes the selection and runs nothing;
 * in a search it runs the match.
 *
 * @returns `run`: whether the line is now to be submitted.
 */
export function promptEnter(state: PromptState, ctx: PromptContext): { state: PromptState; effects: PromptEffect[]; run: boolean } {
  if (state.menuView && state.menuView.menu.selected >= 0) {
    return { state: closeMenu(state), effects: [{ type: 'focus' }], run: false }
  }
  if (state.search) {
    const { caret } = searchLine(state.search, ctx.history)
    return { state: endSearch(state, state.search), effects: [{ type: 'caret', caret }], run: true }
  }
  return { state, effects: [], run: true }
}

/** A click on a candidate: it is written to the prompt and the menu closes. */
export function promptPick(state: PromptState, index: number): { state: PromptState; effects: PromptEffect[] } {
  const view = state.menuView
  if (!view) return { state, effects: [] }
  return {
    state: closeMenu(state),
    effects: [menuEffect({ ...view, menu: { ...view.menu, selected: index } }), { type: 'focus' }],
  }
}

/** The text changed under the prompt (typing, a paste, an IME's text): whatever was going on is over. */
export function promptTyped(state: PromptState): PromptState {
  return { ...closeMenu(state), recall: IDLE, search: null }
}

/** A line was sent to run. */
export function promptSubmitted(state: PromptState): PromptState {
  return { ...closeMenu(state), recall: IDLE }
}

/** The part of the prompt a completion is asked for. */
export interface CompletionSpan {
  /** The prompt before the caret's line. */
  before: string
  /** The caret's line up to the caret: what is completed. */
  line: string
  /** The prompt after the caret. */
  rest: string
}

/**
 * The span to complete, as bash and zsh do: only the line's text before the
 * caret is sent, so what is completed is the word just before it. A pasted
 * script is several lines in one prompt, so only the caret's line is involved.
 */
export function completionSpan(value: string, caret: number): CompletionSpan {
  const start = value.lastIndexOf(NEWLINE, caret - 1) + 1
  return { before: value.slice(0, start), line: value.slice(start, caret), rest: value.slice(caret) }
}

/** The worker's answer to a completion, as the prompt reads it. */
export type CompletionAnswer =
  | { ok: false; error: string }
  | { ok: true; replacement: string | null; messages: ConsoleEntry[]; candidates?: CompletionCandidate[] }

/**
 * Apply the worker's answer: the span rewritten with the text after the caret
 * kept as it was, several candidates listed, and what it had to say noted.
 */
export function promptCompleted(
  state: PromptState,
  span: CompletionSpan,
  res: CompletionAnswer,
): { state: PromptState; effects: PromptEffect[] } {
  if (!res.ok) {
    return { state: { ...state, menuView: null, notes: [{ kind: 'error', text: `Error: ${res.error}` }] }, effects: [] }
  }
  const head = res.replacement === null ? span.line : joinBeforeCaret(res.replacement, span.rest)
  const menuView: MenuView | null =
    res.candidates && res.candidates.length > 1
      ? { menu: { candidates: res.candidates, original: head, selected: -1 }, before: span.before, rest: span.rest }
      : null
  const next: PromptState = { ...state, menuView, notes: res.messages.length > 0 ? res.messages : null }
  if (res.replacement === null) return { state: next, effects: [] }
  return {
    state: { ...next, recall: IDLE },
    effects: [{ type: 'text', text: span.before + head + span.rest, caret: span.before.length + head.length }],
  }
}
