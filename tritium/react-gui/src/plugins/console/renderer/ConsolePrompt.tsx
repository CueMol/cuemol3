/**
 * @file plugins/console/renderer/ConsolePrompt.tsx
 * @description The console's prompt, and the strip above it that lists a
 * Tab's candidates and shows a Ctrl-R search.
 *
 * The prompt is a `TextAreaField`, not a `TextField`, for two reasons. Only
 * the textarea has an IME-safe `onSubmit` -- typing Japanese into a field
 * with a hand-rolled Enter handler sends the line on every conversion. And a
 * console is where people paste multi-line scripts, which a single-line input
 * cannot hold. With `submitKey="enter"` it still behaves like a prompt:
 * Enter runs, Shift+Enter makes a new line.
 *
 * Up and Down walk the history, but only when the caret is on the first or
 * last line, so they keep meaning "move the caret" inside a pasted script.
 * Tab completes as zsh does (@cuemol/console-kit completion.ts, shared with
 * tritium_cli): several candidates are listed in a strip just above the
 * prompt, not the transcript; a second Tab starts a menu on them, which Tab,
 * Shift+Tab and the arrows walk, Enter accepts, Esc backs out of, and any
 * other key accepts and goes on. A click accepts one too.
 *
 * Ctrl-R searches the history as zsh's incremental search does
 * (@cuemol/console-kit historySearch.ts, shared with tritium_cli): typing
 * narrows, Ctrl-R again goes further back, Backspace undoes a step, Enter
 * runs the match, Esc / Ctrl-G go back to what was typed, and any other key
 * keeps the match and does what it does. The prompt's wrapper claims Ctrl-R
 * (`data-own-keys`) so that on Windows / Linux it is not Reload Scene here.
 *
 * What each key does is decided in `consoleKeys.ts`; this component holds
 * the state those rules work on and carries out their effects on the
 * textarea.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { layoutSections, searchPrompt } from '@cuemol/console-kit'
import { TextAreaField, isImeKey } from '@renderer/h3-kit/form'
import type { AsyncCueMol } from '@renderer/plugin-host/api'
import { IDLE } from '@renderer/utils/commandRecall'
import { consoleServices } from '../calls'
import type { DialectId } from '../shared/consoleTypes'
import { isDialectId } from '../shared/dialectMeta'
import type { DialectMeta } from '../shared/dialectMeta'
import { consoleSession, useConsoleSession } from './consoleSessionStore'
import { historyOf } from './commandHistory'
import {
  INITIAL_PROMPT,
  completionSpan,
  promptCompleted,
  promptEnter,
  promptKey,
  promptPick,
  promptSubmitted,
  promptTyped,
  restOfLine,
} from './consoleKeys'
import type { PromptEffect, PromptState } from './consoleKeys'

void React

/** Characters of the console font that fit across `el`. */
function cellsAcross(el: HTMLElement): number {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return 80
  const style = getComputedStyle(el)
  ctx.font = style.font
  const ch = ctx.measureText('0').width || 8
  const inner = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  return Math.max(1, Math.floor(inner / ch))
}

/** What the user types to switch: the dialect's id, alone on the line. */
function dialectNamedBy(metas: readonly DialectMeta[], text: string): DialectId | null {
  const word = text.trim().toLowerCase()
  return isDialectId(metas, word) ? word : null
}

/** The prompt's placeholder: `help`, and the words that switch to the other dialects. */
function placeholderFor(metas: readonly DialectMeta[], dialect: DialectId): string {
  const others = metas.filter((m) => m.id !== dialect).map((m) => `"${m.id}"`)
  return others.length === 0 ? 'help' : `help  (or ${others.join(' / ')} to switch)`
}

export interface ConsolePromptProps {
  cm: AsyncCueMol | null
  activeSceneId?: number
  activeMolViewId?: number
  /** The dialect being spoken, and all that can be. */
  meta: DialectMeta
  metas: readonly DialectMeta[]
  /** The textarea, for the panel to focus. */
  inputRef: React.RefObject<HTMLTextAreaElement>
  /** A line that is just a dialect's name was entered. */
  onSwitchDialect: (next: DialectId) => void
}

export function ConsolePrompt({
  cm,
  activeSceneId,
  activeMolViewId,
  meta,
  metas,
  inputRef,
  onSwitchDialect,
}: ConsolePromptProps): React.ReactElement {
  const { running, draft, runner } = useConsoleSession()
  const dialect = meta.id
  const history = historyOf(meta)

  // The ref is what the handlers read: two keys can come before a render.
  const [state, setState] = useState<PromptState>(INITIAL_PROMPT)
  const stateRef = useRef(state)
  const commit = useCallback((next: PromptState) => {
    stateRef.current = next
    setState(next)
  }, [])
  const { menuView, notes, search } = state

  // The frame that will place the caret in a text just written; a later
  // write or caret move replaces it.
  const frameRef = useRef(0)
  const stripRef = useRef<HTMLDivElement>(null)
  // The strip's width in characters, for the grid.
  const [cells, setCells] = useState(80)

  const sections = useMemo(
    () => (menuView ? layoutSections(menuView.menu.candidates, cells) : []),
    [menuView, cells],
  )
  const sectionsRef = useRef(sections)
  sectionsRef.current = sections
  const context = useCallback(
    () => ({ history: history.getHistory(), sections: sectionsRef.current }),
    [history],
  )

  // Another dialect's history: its numbers mean nothing here.
  const firstDialectRef = useRef(dialect)
  useEffect(() => {
    if (firstDialectRef.current === dialect) return
    firstDialectRef.current = dialect
    commit({ ...stateRef.current, recall: IDLE, search: null })
  }, [dialect, commit])

  // Completing and carrying out effects call each other; the ref breaks the circle.
  const completeRef = useRef<() => void>(() => {})

  /**
   * Carry out what the rules asked for. The text is controlled through the
   * module store, so the DOM only has a new text after React commits -- hence
   * the frame's wait before the caret can be placed in it.
   */
  const perform = useCallback(
    (effects: readonly PromptEffect[]) => {
      for (const fx of effects) {
        if (fx.type === 'text') {
          consoleSession.setDraft(fx.text)
          cancelAnimationFrame(frameRef.current)
          frameRef.current = requestAnimationFrame(() => {
            inputRef.current?.setSelectionRange(fx.caret, fx.caret + (fx.select ?? 0))
          })
        } else if (fx.type === 'caret') {
          cancelAnimationFrame(frameRef.current)
          inputRef.current?.setSelectionRange(fx.caret, fx.caret)
        } else if (fx.type === 'complete') {
          completeRef.current()
        } else {
          inputRef.current?.focus()
        }
      }
    },
    [inputRef],
  )

  const completeAtCaret = useCallback(() => {
    const el = inputRef.current
    if (!cm || running || !el) return
    const span = completionSpan(el.value, el.selectionStart ?? el.value.length)
    consoleServices
      .invoke(
        cm,
        'complete',
        {
          dialect,
          // No scene yet is not a failure: a command name and a path can
          // still be completed, and the worker leaves the rest empty.
          sceneId: activeSceneId ?? 0,
          viewId: activeMolViewId ?? 0,
          line: span.line,
          // Only this line: a later line is another command, not more of this argument.
          rest: restOfLine(span.rest),
        },
        { quiet: true },
      )
      .then((res) => {
        const out = promptCompleted(stateRef.current, span, res)
        commit(out.state)
        perform(out.effects)
      })
      .catch((e: unknown) => {
        console.error('console: complete failed:', e)
      })
  }, [cm, running, activeSceneId, activeMolViewId, dialect, commit, perform, inputRef])
  completeRef.current = completeAtCaret

  // The grid follows the strip's width, measured while the strip is up.
  const listing = menuView !== null
  useLayoutEffect(() => {
    const el = stripRef.current
    if (!el) return
    setCells(cellsAcross(el))
    // Absent outside a browser (jsdom): the grid keeps its first measure.
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setCells(cellsAcross(el)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [listing])

  // Keep the selection in view in a list that scrolls.
  useLayoutEffect(() => {
    stripRef.current?.querySelector('.is-selected')?.scrollIntoView?.({ block: 'nearest' })
  }, [menuView])

  const submit = useCallback(() => {
    const entered = promptEnter(stateRef.current, context())
    commit(entered.state)
    perform(entered.effects)
    if (!entered.run) return
    const text = draft.trim()
    if (text === '' || running || !runner) return
    // Switching is the panel's business, not a command either dialect knows.
    const named = dialectNamedBy(metas, text)
    if (named) {
      consoleSession.setDraft('')
      onSwitchDialect(named)
      return
    }
    // Recorded before running: a line that failed is exactly the one worth
    // getting back.
    history.pushHistory(text)
    commit(promptSubmitted(stateRef.current))
    consoleSession.setDraft('')
    runner(text, dialect)
  }, [draft, running, runner, dialect, metas, history, onSwitchDialect, context, commit, perform])

  // Typing accepts what the menu shows and goes on from there.
  const handleChange = useCallback(
    (value: string) => {
      consoleSession.setDraft(value)
      commit(promptTyped(stateRef.current))
    },
    [commit],
  )

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      const el = e.currentTarget
      const out = promptKey(
        stateRef.current,
        {
          key: e.key,
          ctrl: e.ctrlKey,
          meta: e.metaKey,
          alt: e.altKey,
          shift: e.shiftKey,
          ime: isImeKey(e.nativeEvent),
          value: el.value,
          selStart: el.selectionStart ?? 0,
          selEnd: el.selectionEnd ?? 0,
        },
        context(),
      )
      if (out.handled) e.preventDefault()
      if (out.state !== stateRef.current) commit(out.state)
      perform(out.effects)
    },
    [context, commit, perform],
  )

  const pick = useCallback(
    (index: number) => {
      const out = promptPick(stateRef.current, index)
      commit(out.state)
      perform(out.effects)
    },
    [commit, perform],
  )

  return (
    <>
      {(menuView || notes || search) && (
        <div ref={stripRef} className="console-completions type-console" role="status" aria-label="Completions">
          {search && <div className="console-line console-line-search">{searchPrompt(search)}</div>}
          {notes?.map((line, i) => (
            <div key={i} className={`console-line console-line-${line.kind}`}>{line.text}</div>
          ))}
          {menuView && sections.map((sec) => (
            <div key={sec.start}>
              {sections.length > 1 && <div className="console-completion-heading">{sec.group}</div>}
              <div
                className="console-completion-grid"
                style={{
                  gridTemplateColumns: `repeat(${sec.columns}, ${sec.cellWidth}ch)`,
                  gridTemplateRows: `repeat(${sec.rows}, auto)`,
                }}
              >
                {menuView.menu.candidates.slice(sec.start, sec.start + sec.count).map((c, k) => (
                  <div
                    key={sec.start + k}
                    className={`console-completion console-completion-${c.kind}${
                      sec.start + k === menuView.menu.selected ? ' is-selected' : ''
                    }`}
                    // Keep the prompt focused through the click.
                    onMouseDown={(e) => {
                      e.preventDefault()
                      pick(sec.start + k)
                    }}
                  >
                    {c.label}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Ctrl-R is the history search here, not Reload Scene (Windows / Linux menu keys). */}
      <div className="console-prompt" data-own-keys="ctrl+r">
        <span className="console-prompt-symbol type-console" aria-hidden>
          {meta.prompt}
        </span>
        <TextAreaField
          ref={inputRef}
          value={draft}
          onChange={handleChange}
          onSubmit={submit}
          onKeyDown={handleKeyDown}
          submitKey="enter"
          consoleText
          minRows={1}
          maxRows={8}
          // Never disabled. Disabling a focused element makes the browser
          // drop focus and re-enabling it does not give focus back, so a
          // prompt that went disabled while a command ran left the user
          // clicking back into it after every line. `submit` declines
          // instead, which also keeps the half-typed next line rather than
          // throwing it away. A disabled prompt would additionally swallow
          // `autoFocus`, which fires once on mount and cannot retry.
          autoFocus
          placeholder={placeholderFor(metas, dialect)}
          ariaLabel={`${meta.prompt} command`}
        />
      </div>
    </>
  )
}
