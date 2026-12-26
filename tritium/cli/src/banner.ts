/**
 * @file banner.ts
 * @description The banner at the top of an interactive session.
 */

import type { ConsoleInfoResponse } from '@cuemol/console-kit'
import type { Session } from './session'
import { colourOn, GLYPH, sgr, shortDir, STYLE, visibleLength } from './terminal'
import type { ConsoleTransport } from './transport'

/**
 * The app icon (a large dark sphere and two small pale ones) as pixels, two
 * per character cell with half blocks. Letters pick the 256-colour index in
 * ICON_COLOUR; `.` is transparent. Drawn by hand after build/icon.png.
 */
const ICON = [
  '................',
  '.......33322....',
  '.....33www322...',
  '...cc333333221..',
  '..cc33w3333221..',
  '.ccc3333332221..',
  '.ccc2333322211..',
  '.cccc222222111..',
  '..ccc22222111c..',
  '......111111ccc.',
  '........111cccc.',
  '.........cccccc.',
  '..........cccc..',
  '................',
]
const ICON_COLOUR: Record<string, number> = { 1: 240, 2: 242, 3: 245, w: 255, c: 152 }

/** ICON as terminal lines (colour required). */
function iconLines(): string[] {
  const fg = (n: number): string => `38;5;${n}`
  const lines: string[] = []
  for (let y = 0; y < ICON.length; y += 2) {
    let line = ''
    for (let x = 0; x < ICON[y].length; x++) {
      const top = ICON_COLOUR[ICON[y][x]]
      const bottom = ICON_COLOUR[ICON[y + 1][x]]
      if (top === undefined && bottom === undefined) line += ' '
      else if (top === undefined) line += sgr(fg(bottom), GLYPH.halfDown)
      else if (bottom === undefined || bottom === top) line += sgr(fg(top), bottom === top ? GLYPH.full : GLYPH.halfUp)
      else line += sgr(`${fg(top)};48;5;${bottom}`, GLYPH.halfUp)
    }
    lines.push(line)
  }
  return lines
}

/** The banner at the top of an interactive session. */
export function printBanner(transport: ConsoleTransport, appInfo: ConsoleInfoResponse | null, session: Session): void {
  const { where, warning } = transport.describe(appInfo)
  const key = (t: string): string => sgr(STYLE.accent, t)
  const dot = ` ${GLYPH.dot} `
  // `build` is the source revision; the build number is already in `version`.
  const version = appInfo ? `${appInfo.version}${appInfo.build ? ` ${key(appInfo.build)}` : ''}` : ''
  const title = `${sgr(STYLE.bold, 'CueMol3')} ${version}`
  const connection = ['tritium_cli', key(where[0]), ...where.slice(1)].join(dot)
  const hints = [
    [`${key('Tab')} completes`, `${key('Ctrl-C')} stops a run`, `${key('help')} lists commands`].join(dot),
    [`${session.dialects.list.map((d) => key(d.id)).join(' / ')} switch`, `${key('exit')} leaves`, `${key('quit')} quits CueMol`].join(dot),
  ]

  // The icon beside the details in a box, like Claude Code's; where it would
  // not fit or cannot be drawn without colour, the details alone.
  const icon = colourOn(process.stdout) ? iconLines() : []
  const details = ['', '', title, connection, `cwd ${key(shortDir(session.cwd))}`]
  const body = [...icon.map((l, i) => `${l}   ${details[i] ?? ''}`.trimEnd()), '', ...hints]
  const inner = Math.max(...body.map(visibleLength))
  let lines: string[]
  if (icon.length > 0 && inner + 4 <= (process.stdout.columns || 80)) {
    const frame = (t: string): string => key(t)
    lines = [
      frame(`${GLYPH.boxTL}${GLYPH.boxH.repeat(inner + 2)}${GLYPH.boxTR}`),
      ...body.map((l) => `${frame(GLYPH.boxSide)} ${l}${' '.repeat(inner - visibleLength(l))} ${frame(GLYPH.boxSide)}`),
      frame(`${GLYPH.boxBL}${GLYPH.boxH.repeat(inner + 2)}${GLYPH.boxBR}`),
    ]
  } else {
    lines = [
      `${GLYPH.boxTop} ${title}`,
      `${GLYPH.boxSide}  ${connection}`,
      `${GLYPH.boxBottom} ${hints.join(dot)}`,
    ]
  }
  process.stdout.write(`\n${lines.join('\n')}\n\n`)
  if (warning) process.stderr.write(`${sgr(STYLE.yellow, warning, process.stderr)}\n\n`)
}
