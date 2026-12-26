/**
 * @file lineEditor.ts
 * @description Tab completion and Ctrl-R history search on readline's prompt.
 */

import * as readline from 'node:readline'
import {
  backspaceSearch,
  displayWidth,
  layoutSections,
  menuText,
  moveMenu,
  repeatSearch,
  searchLine,
  searchPrompt,
  sectionRows,
  startSearch,
  typeSearch,
} from '@cuemol/console-kit'
import type {
  CandidateKind,
  CompletionMenu,
  ConsoleCompleteResponse,
  ConsoleWireEntry,
  GridSection,
  HistorySearch,
  MenuMove,
} from '@cuemol/console-kit'
import { sgr, STYLE, visibleLength } from './terminal'

/** A candidate's colour, after ls: directories, programs, links. */
const KIND_STYLE: Partial<Record<CandidateKind, string>> = { dir: STYLE.dir, exec: STYLE.green, link: STYLE.cyan }

/** A readline Interface with the internals Tab's menu and Ctrl-R take over. */
export type MenuInterface = readline.Interface & {
  _ttyWrite(s: string | undefined, key: readline.Key | undefined): void
  line: string
  cursor: number
  /** The lines entered, newest first. */
  history: string[]
}

/**
 * Tab, as zsh does it (@cuemol/console-kit completion.ts, shared with the
 * panel): one candidate is written in, several are listed under the prompt,
 * and a second Tab walks them in a menu -- Tab / Shift-Tab and the arrows
 * move, Enter accepts, Esc or Ctrl-G puts back what was typed, any other key
 * accepts and goes on.
 *
 * The list is drawn under the prompt with the cursor left on the prompt
 * line, so the prompt never moves; a list taller than the screen shows the
 * rows around the selection. Keys reach readline through `_ttyWrite`, which
 * this wraps to see them first.
 *
 * Ctrl-R searches the history here too (@cuemol/console-kit historySearch.ts,
 * as the panel does), with its `bck-i-search:` line in the same place under
 * the prompt. Both live in this one wrapper: two wrappers each seeing keys
 * first would fight over Tab, the lines under the prompt and the keys this
 * writes itself. Ctrl-R closes a list; Tab in a search ends it and
 * completes; Ctrl-C in a search only ends it (on an empty prompt it would
 * otherwise quit). After a search Up does not go on from the match: Node's
 * readline starts its own prefix search on Up, which skips the older lines.
 */
export function installCompletion(rl: MenuInterface, complete: (line: string, rest: string) => Promise<ConsoleCompleteResponse>): void {
  const out = process.stdout
  const ttyWrite = rl._ttyWrite.bind(rl)
  /** Lines drawn under the prompt. */
  let rows = 0
  let notes: readonly ConsoleWireEntry[] = []
  let menu: { view: CompletionMenu; rest: string; sections: GridSection[] } | null = null
  /** Set while this writes the line itself, so those keys go straight to readline. */
  let writing = false
  /** Ctrl-R in progress, and the pattern the last one ended with. */
  let search: HistorySearch | null = null
  let lastPattern = ''

  const clear = () => {
    if (rows === 0) return
    // Save the cursor, step to the line under the prompt, erase to the end
    // of the screen, and come back.
    out.write('\x1b7\x1b[1B\r\x1b[J\x1b8')
    rows = 0
  }

  const close = () => {
    clear()
    menu = null
    notes = []
  }

  /** Replace the text before the cursor, keeping what follows it. */
  const setHead = (head: string, rest: string) => {
    if (head.endsWith(', ') && /^\s*,/.test(rest)) head = head.slice(0, -2)
    else if (head.endsWith(' ') && /^\s/.test(rest)) head = head.slice(0, -1)
    setLine(head, rest)
  }

  /** Make the line `head + rest`, with the cursor between them. */
  const setLine = (head: string, rest: string) => {
    if (head + rest === rl.line && rl.cursor === head.length) return
    writing = true
    try {
      rl.write(null, { ctrl: true, name: 'e' })
      rl.write(null, { ctrl: true, name: 'u' })
      rl.write(head + rest)
      for (let i = 0; i < rest.length; i++) rl.write(null, { name: 'left' })
    } finally {
      writing = false
    }
  }

  /** The list as screen lines, and which one holds the selection. */
  const listLines = (): { lines: string[]; at: number } => {
    const lines = search ? [searchPrompt(search)] : []
    lines.push(...notes.map((e) =>
      e.kind === 'error' ? sgr(STYLE.red, e.text) : e.kind === 'warning' ? sgr(STYLE.yellow, e.text) : e.text,
    ))
    let at = -1
    if (menu) {
      const { view, sections } = menu
      for (const sec of sections) {
        if (sections.length > 1) lines.push(sgr(STYLE.accent, sec.group))
        for (const row of sectionRows(sec)) {
          if (row.includes(view.selected)) at = lines.length
          const cells = row.map((i) => {
            const c = view.candidates[i]
            const padded = c.label + ' '.repeat(Math.max(0, sec.cellWidth - displayWidth(c.label)))
            // Reverse video marks the selection even without colour.
            if (i === view.selected) return `\x1b[7m${padded}\x1b[27m`
            const style = KIND_STYLE[c.kind]
            return style ? sgr(style, padded) : padded
          })
          lines.push(cells.join('  ').trimEnd())
        }
      }
    }
    return { lines, at }
  }

  const draw = () => {
    clear()
    const width = (out.columns || 80) - 1
    const { lines, at } = listLines()
    if (lines.length === 0) return
    // The prompt line stays on screen: show a window of rows around the selection.
    const room = Math.max(2, (out.rows || 24) - 2)
    let shown = lines
    if (lines.length > room) {
      const top = Math.min(Math.max(0, at - Math.floor((room - 1) / 2)), lines.length - (room - 1))
      shown = [...lines.slice(top, top + room - 1), sgr(STYLE.accent, `rows ${top + 1}-${top + room - 1} of ${lines.length}`)]
    }
    let count = 0
    let text = ''
    for (const l of shown) {
      text += `\n\r\x1b[K${l}`
      count += Math.max(1, Math.ceil(visibleLength(l) / (width + 1)))
    }
    // Back up to the prompt line, to the column readline left the cursor at.
    const col = rl.getCursorPos().cols
    out.write(`${text}\x1b[${count}A\r${col > 0 ? `\x1b[${col}C` : ''}`)
    rows = count
  }

  const walk = (move: MenuMove) => {
    if (!menu) return
    menu.view = moveMenu(menu.view, move, menu.sections)
    setHead(menuText(menu.view), menu.rest)
    draw()
  }

  const tab = () => {
    const line = rl.line.slice(0, rl.cursor)
    const rest = rl.line.slice(rl.cursor)
    complete(line, rest)
      .then((res) => {
        // Typed on while asking: the answer is for a line that is gone.
        if (rl.line.slice(0, rl.cursor) !== line) return
        notes = res.messages ?? []
        const head = res.replacement ?? line
        if (res.replacement !== null && res.replacement !== undefined) setHead(head, rest)
        const candidates = res.candidates ?? []
        menu =
          candidates.length > 1
            ? {
                view: { candidates, original: head, selected: -1 },
                rest,
                sections: layoutSections(candidates, (out.columns || 80) - 1),
              }
            : null
        draw()
      })
      .catch(() => {})
  }

  /** Show a search's line, the cursor at its match, and its status line. */
  const showSearch = (next: HistorySearch) => {
    search = next
    const { line, caret } = searchLine(next, rl.history)
    setLine(line.slice(0, caret), line.slice(caret))
    draw()
  }

  /** End the search; `keep` leaves its line, else the line it started from comes back. */
  const endSearch = (keep: boolean) => {
    if (!search) return
    if (search.pattern !== '') lastPattern = search.pattern
    const original = search.original
    search = null
    if (!keep) setLine(original, '')
    close()
  }

  const ARROWS: Record<string, MenuMove> = { up: 'up', down: 'down', left: 'left', right: 'right' }

  rl._ttyWrite = (str, key) => {
    if (writing || !key) return ttyWrite(str, key)
    const plain = !key.ctrl && !key.meta
    if (search) {
      if (key.ctrl && !key.meta && key.name === 'r') return showSearch(repeatSearch(search, rl.history, lastPattern))
      if (key.name === 'escape' || (key.ctrl && (key.name === 'g' || key.name === 'c'))) return endSearch(false)
      if (key.name === 'backspace' && plain) return showSearch(backspaceSearch(search))
      if (plain && typeof str === 'string' && str.length === 1 && str >= ' ') return showSearch(typeSearch(search, str, rl.history))
      // Any other key keeps the match and does what it does (Tab completes, Enter runs).
      endSearch(true)
    } else if (key.ctrl && !key.meta && key.name === 'r') {
      close()
      search = startSearch(rl.line)
      draw()
      return
    }
    if (key.name === 'tab' && plain) {
      if (menu) walk(key.shift ? 'prev' : 'next')
      else if (!key.shift) tab()
      return
    }
    const cancel = key.name === 'escape' || (key.ctrl && key.name === 'g')
    if (menu && menu.view.selected >= 0) {
      const arrow = key.name ? ARROWS[key.name] : undefined
      if (arrow && plain && !key.shift) return walk(arrow)
      if (key.name === 'return' || key.name === 'enter') return close()
      if (cancel) {
        setHead(menu.view.original, menu.rest)
        return close()
      }
    }
    if (cancel && (menu || notes.length > 0)) return close()
    // Anything else accepts what is shown and does what it does.
    if (rows > 0 || menu) close()
    ttyWrite(str, key)
  }
}
