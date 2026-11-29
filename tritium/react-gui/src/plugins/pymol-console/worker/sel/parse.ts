/**
 * @file plugins/pymol-console/worker/sel/parse.ts
 * @description Reading a PyMOL selection expression into a tree.
 *
 * A recursive-descent parser at PyMOL's own operator priorities
 * (`layer3/Selector.cpp`, the low byte of each `SELE_*` code):
 *
 *   selectors 0x80  >  not 0x70  >  and / `-` 0x60  >  or / `+` / in 0x40
 *   >  around / expand 0x30  >  byres 0x20
 *
 * CueMol's grammar (`molstr/parser_sel.yxx`) declares the same order, so a
 * tree built here can be printed back out without reordering anything. What
 * the tree is for is the printing: emitting every operand in its own
 * parentheses means the result cannot be re-associated by the other parser,
 * whatever either side's defaults are.
 *
 * A rewrite done with regexes could not do that, and would also have to
 * decide what `-` means without knowing whether it stands alone -- which is
 * how `resi 1-10` quietly becomes a subtraction.
 */

import { tokenize } from './tokenize'
import type { Token } from './tokenize'

/** A parsed selection. */
export type SelNode =
  | { kind: 'and'; left: SelNode; right: SelNode }
  | { kind: 'or'; left: SelNode; right: SelNode }
  /** PyMOL's `-`: everything in `left` that is not in `right`. */
  | { kind: 'sub'; left: SelNode; right: SelNode }
  | { kind: 'not'; operand: SelNode }
  | { kind: 'byres'; operand: SelNode }
  /** `around` / `expand`, which take a distance. */
  | { kind: 'prox'; op: 'around' | 'expand'; operand: SelNode; distance: string }
  /** `within` / `near_to` / `beyond`: `left <op> D of right`. */
  | {
      kind: 'twoset'
      op: 'within' | 'near_to' | 'beyond'
      left: SelNode
      right: SelNode
      distance: string
    }
  /** A keyword taking one value list: `chain A,B`, `resi 1-10`. */
  | { kind: 'prop'; keyword: string; value: string; pos: number }
  /** A comparison: `b < 30`. */
  | { kind: 'compare'; keyword: string; op: string; value: string; pos: number }
  /** A keyword taking nothing: `polymer`, `all`. */
  | { kind: 'macro'; keyword: string; pos: number }
  /** A bare word: an object or a named selection. */
  | { kind: 'name'; name: string; pos: number }

/** Raised with a message that points at the offending word. */
export class SelParseError extends Error {
  constructor(
    message: string,
    readonly pos: number,
  ) {
    super(message)
  }
}

/** Keywords that take one value list. */
export const PROP_KEYWORDS: Readonly<Record<string, string>> = {
  name: 'name',
  'n.': 'name',
  elem: 'elem',
  'e.': 'elem',
  element: 'elem',
  symbol: 'elem',
  resn: 'resn',
  'r.': 'resn',
  resname: 'resn',
  resi: 'resi',
  'i.': 'resi',
  resid: 'resi',
  resv: 'resi',
  chain: 'chain',
  'c.': 'chain',
  alt: 'alt',
  altloc: 'alt',
  id: 'id',
  index: 'index',
  rank: 'rank',
  ss: 'ss',
}

/** Keywords that take a comparison operator and a number. */
export const COMPARE_KEYWORDS: Readonly<Record<string, string>> = {
  b: 'b',
  q: 'q',
  partial_charge: 'partial_charge',
  formal_charge: 'formal_charge',
}

/** Keywords that stand alone. */
export const MACRO_KEYWORDS = new Set([
  'all',
  '*',
  'none',
  'polymer',
  'polymer.protein',
  'polymer.nucleic',
  'protein',
  'nucleic',
  'water',
  'solvent',
  'hetatm',
  'organic',
  'inorganic',
  'hydro',
  'hydrogens',
  'backbone',
  'sidechain',
  'guide',
  'metals',
  'donors',
  'acceptors',
  'visible',
  'enabled',
  'bonded',
  'masked',
  'protected',
  'center',
  'origin',
])

const COMPARE_OPS = new Set(['<', '>', '=', '==', '<=', '>=', '!='])

function isAnd(t: string): boolean {
  return t === 'and' || t === '&'
}

function isOr(t: string): boolean {
  return t === 'or' || t === '|' || t === '+'
}

function isNot(t: string): boolean {
  return t === 'not' || t === '!'
}

/** `around` and its abbreviation, and the same for `expand`. */
function proxOp(t: string): 'around' | 'expand' | null {
  if (t === 'around' || t === 'a.') return 'around'
  if (t === 'expand' || t === 'x.') return 'expand'
  return null
}

function isByres(t: string): boolean {
  return t === 'byres' || t === 'br.'
}

/**
 * PyMOL's two-set operators and their abbreviations.
 *
 * They share `around`/`expand`'s priority (0x30 in `layer3/Selector.cpp`),
 * so they are parsed at the same level.
 */
function twoSetOp(t: string): 'within' | 'near_to' | 'beyond' | null {
  if (t === 'within' || t === 'w.') return 'within'
  if (t === 'near_to' || t === 'nto.') return 'near_to'
  if (t === 'beyond' || t === 'be.') return 'beyond'
  return null
}

/**
 * Two-set and neighbour operators PyMOL has and CueMol does not.
 *
 * Named here so they are rejected by name rather than read as an object
 * called `within`, which would look like it worked and select nothing.
 */
const UNSUPPORTED_OPS: Readonly<Record<string, string>> = {
  in: 'in: CueMol has no "in" operator',
  like: 'like: CueMol has no "like" operator',
  neighbor: 'neighbor: parsed by CueMol but never implemented, so it would select nothing',
  'nbr.': 'neighbor: parsed by CueMol but never implemented, so it would select nothing',
  extend: 'extend: parsed by CueMol but never implemented, so it would select nothing',
  first: 'first: CueMol has no "first" operator',
  last: 'last: CueMol has no "last" operator',
  bound_to: 'bound_to: CueMol has no "bound_to" operator',
  byobject: 'byobject: CueMol has no "byobject" operator',
  bysegi: 'bysegi: CueMol has no segment identifiers',
  bychain: 'bychain: CueMol has no "bychain" operator',
  bymolecule: 'bymolecule: CueMol has no "bymolecule" operator',
  gap: 'gap: CueMol has no "gap" operator',
}

/** Properties PyMOL has that CueMol's selection language does not. */
const UNSUPPORTED_PROPS: Readonly<Record<string, string>> = {
  segi: 'segi: CueMol has no segment identifiers',
  's.': 'segi: CueMol has no segment identifiers',
  x: 'x: CueMol cannot select on coordinates',
  y: 'y: CueMol cannot select on coordinates',
  z: 'z: CueMol cannot select on coordinates',
  flag: 'flag: CueMol has no atom flags',
  f: 'flag: CueMol has no atom flags',
  rep: 'rep: CueMol has no per-atom representation flags',
  color: 'color: CueMol cannot select on colour',
  pepseq: 'pepseq: CueMol has no sequence selection',
  ps: 'pepseq: CueMol has no sequence selection',
  text_type: 'text_type: CueMol has no text type',
  numeric_type: 'numeric_type: CueMol has no numeric type',
  stereo: 'stereo: CueMol has no stereo selection',
}

/**
 * PyMOL's slash notation as the selection it abbreviates.
 *
 * The fields are object / segi / chain / residue / name. With a leading `/`
 * they count from the object (`/1abc//A/10`); without one, from the atom
 * name (`A/10/CA` is chain / residue / name, `10/CA` is residue / name). An
 * empty field matches anything. The residue field is `resn`resi`, or a
 * residue number (it starts with a digit or a minus sign), or a residue
 * name. Each field keeps PyMOL's own value syntax (`+` lists, `-` ranges,
 * `*` wildcards), which the emitter reads as it reads `resi 1-10`.
 */
export function slashNode(raw: string, pos: number): SelNode {
  const lead = raw.startsWith('/')
  let parts = (lead ? raw.slice(1) : raw).split('/')
  if (parts.length > 5) throw new SelParseError(`"${raw}" has more than 5 fields`, pos)
  const names = ['object', 'segi', 'chain', 'residue', 'name']
  // Without the leading slash the fields line up from the right.
  if (!lead) parts = [...Array(5 - parts.length).fill(''), ...parts]
  const field = (n: string): string => parts[names.indexOf(n)]?.trim() ?? ''

  const terms: SelNode[] = []
  if (field('object') !== '') terms.push({ kind: 'name', name: field('object'), pos })
  if (field('segi') !== '') throw new SelParseError(UNSUPPORTED_PROPS.segi, pos)
  if (field('chain') !== '') terms.push({ kind: 'prop', keyword: 'chain', value: field('chain'), pos })
  const residue = field('residue')
  if (residue !== '') {
    const tick = residue.indexOf('`')
    if (tick >= 0) {
      const resn = residue.slice(0, tick)
      const resi = residue.slice(tick + 1)
      if (resn !== '') terms.push({ kind: 'prop', keyword: 'resn', value: resn, pos })
      if (resi !== '') terms.push({ kind: 'prop', keyword: 'resi', value: resi, pos })
    } else {
      const keyword = /^-?\d/.test(residue) ? 'resi' : 'resn'
      terms.push({ kind: 'prop', keyword, value: residue, pos })
    }
  }
  if (field('name') !== '') terms.push({ kind: 'prop', keyword: 'name', value: field('name'), pos })
  if (terms.length === 0) return { kind: 'macro', keyword: 'all', pos }
  return terms.reduce((left, right) => ({ kind: 'and', left, right }))
}

class Parser {
  private at = 0

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.at]
  }

  private word(): string | null {
    const t = this.peek()
    return t && t.kind === 'word' ? t.text.toLowerCase() : null
  }

  private take(): Token {
    const t = this.tokens[this.at]
    this.at += 1
    return t
  }

  private end(): number {
    const last = this.tokens[this.tokens.length - 1]
    return last ? last.pos + last.text.length : 0
  }

  /** The whole expression. */
  parse(): SelNode {
    const node = this.parseByres()
    const rest = this.peek()
    if (rest) {
      // An operator with no CueMol counterpart stops here rather than in
      // parsePrimary, because it sits where an operator goes. Naming it beats
      // "unexpected", which would leave the user guessing whether they had
      // mistyped it.
      const reason = rest.kind === 'word' ? UNSUPPORTED_OPS[rest.text.toLowerCase()] : undefined
      throw new SelParseError(reason ?? `unexpected "${rest.text}"`, rest.pos)
    }
    return node
  }

  private parseByres(): SelNode {
    const w = this.word()
    if (w !== null && isByres(w)) {
      this.take()
      return { kind: 'byres', operand: this.parseByres() }
    }
    // `bycalpha X`: the CA atoms of the residues X touches.
    if (w === 'bycalpha' || w === 'bca.') {
      const t = this.take()
      const ca: SelNode = { kind: 'prop', keyword: 'name', value: 'CA', pos: t.pos }
      return { kind: 'and', left: { kind: 'byres', operand: this.parseByres() }, right: ca }
    }
    return this.parseProx()
  }

  private parseProx(): SelNode {
    let node = this.parseOr()
    for (;;) {
      const w = this.word()
      if (w === null) break

      const two = twoSetOp(w)
      if (two !== null) {
        const opToken = this.take()
        const distance = this.distanceAfter(two, opToken.pos)
        // PyMOL's syntax is `s1 within D of s2`; the `of` is part of it.
        if (this.word() !== 'of') {
          throw new SelParseError(`${two} needs "of", as in "${two} 5 of chain A"`, opToken.pos)
        }
        this.take()
        node = { kind: 'twoset', op: two, left: node, right: this.parseOr(), distance }
        continue
      }

      const op = proxOp(w)
      if (op === null) break
      const opToken = this.take()
      node = {
        kind: 'prox',
        op,
        operand: node,
        distance: this.distanceAfter(op, opToken.pos),
      }
    }
    return node
  }

  /** The number an operator takes, consumed. */
  private distanceAfter(op: string, opPos: number): string {
    const distance = this.peek()
    if (!distance || distance.kind !== 'word' || !/^-?\d+(\.\d+)?$/.test(distance.text)) {
      throw new SelParseError(`${op} needs a distance`, opPos)
    }
    this.take()
    return distance.text
  }

  private parseOr(): SelNode {
    let node = this.parseAnd()
    for (;;) {
      const w = this.word()
      if (w === null || !isOr(w)) break
      this.take()
      node = { kind: 'or', left: node, right: this.parseAnd() }
    }
    return node
  }

  private parseAnd(): SelNode {
    let node = this.parseNot()
    for (;;) {
      const w = this.word()
      if (w === null) break
      if (isAnd(w)) {
        this.take()
        node = { kind: 'and', left: node, right: this.parseNot() }
        continue
      }
      // A lone `-` subtracts, at the same priority as `and`. Inside a word it
      // is a range or a sign, and never reaches here.
      if (w === '-') {
        this.take()
        node = { kind: 'sub', left: node, right: this.parseNot() }
        continue
      }
      // `&!` written as one word is "and not" (`chain C &! resn SO4`).
      if (w === '&!') {
        this.take()
        node = { kind: 'and', left: node, right: { kind: 'not', operand: this.parseNot() } }
        continue
      }
      break
    }
    return node
  }

  private parseNot(): SelNode {
    const w = this.word()
    if (w !== null && isNot(w)) {
      this.take()
      return { kind: 'not', operand: this.parseNot() }
    }
    // `!` written against the next word (`remove !resi 63+56`): the rest of
    // the word is the operand.
    if (w !== null && w.length > 1 && w.startsWith('!') && w !== '!=') {
      const t = this.tokens[this.at]
      this.tokens[this.at] = { kind: 'word', text: t.text.slice(1), pos: t.pos + 1 }
      return { kind: 'not', operand: this.parseNot() }
    }
    return this.parsePrimary()
  }

  private parsePrimary(): SelNode {
    const t = this.peek()
    if (!t) throw new SelParseError('the expression ends early', this.end())

    if (t.kind === 'lparen') {
      this.take()
      const inner = this.parseByres()
      const close = this.peek()
      if (!close || close.kind !== 'rparen') {
        throw new SelParseError('missing ")"', t.pos)
      }
      this.take()
      return inner
    }
    if (t.kind === 'rparen') throw new SelParseError('unexpected ")"', t.pos)

    const raw = t.text
    const key = raw.toLowerCase()

    const opReason = UNSUPPORTED_OPS[key]
    if (opReason !== undefined) throw new SelParseError(opReason, t.pos)

    // `within 5 of resi 10` with nothing on its left. PyMOL needs the left
    // side too, but reading the word as an object name would turn this into
    // "unexpected 5", which does not say what is missing.
    const twoHere = twoSetOp(key)
    if (twoHere !== null) {
      throw new SelParseError(
        `${twoHere} needs a selection on its left, as in "chain A ${twoHere} 5 of resi 10"`,
        t.pos,
      )
    }
    const propReason = UNSUPPORTED_PROPS[key]
    if (propReason !== undefined) throw new SelParseError(propReason, t.pos)

    if (MACRO_KEYWORDS.has(key)) {
      this.take()
      return { kind: 'macro', keyword: key, pos: t.pos }
    }

    const compare = COMPARE_KEYWORDS[key]
    if (compare !== undefined) {
      this.take()
      const opTok = this.peek()
      if (!opTok || opTok.kind !== 'word' || !COMPARE_OPS.has(opTok.text)) {
        throw new SelParseError(`${key} needs a comparison, e.g. "${key} < 30"`, t.pos)
      }
      this.take()
      const valTok = this.peek()
      if (!valTok || valTok.kind !== 'word') {
        throw new SelParseError(`${key} needs a value`, opTok.pos)
      }
      this.take()
      return {
        kind: 'compare',
        keyword: compare,
        op: opTok.text,
        value: valTok.text,
        pos: t.pos,
      }
    }

    // `model 1abc` / `m. 1abc+2xyz`: objects by name, as a bare object name reads.
    if (key === 'model' || key === 'm.') {
      this.take()
      const valTok = this.peek()
      if (!valTok || valTok.kind !== 'word') throw new SelParseError(`${key} needs an object name`, t.pos)
      this.take()
      const names = valTok.text.split('+').filter((n) => n !== '')
      return names
        .map((name): SelNode => ({ kind: 'name', name, pos: valTok.pos }))
        .reduce((left, right) => ({ kind: 'or', left, right }))
    }

    const prop = PROP_KEYWORDS[key]
    if (prop !== undefined) {
      this.take()
      const valTok = this.peek()
      if (!valTok || valTok.kind !== 'word') {
        throw new SelParseError(`${key} needs a value`, t.pos)
      }
      this.take()
      return { kind: 'prop', keyword: prop, value: valTok.text, pos: valTok.pos }
    }

    if (raw.includes('/')) {
      this.take()
      return slashNode(raw, t.pos)
    }

    this.take()
    // PyMOL's `%name` forces the name reading; CueMol takes the bare name.
    return { kind: 'name', name: raw.startsWith('%') ? raw.slice(1) : raw, pos: t.pos }
  }
}

/** Parse a PyMOL selection expression. Throws `SelParseError`. */
export function parseSelection(expr: string): SelNode {
  // A `#` after a space starts a comment, as PyMOL scripts write one at the
  // end of a line (`select nz, resn lys and name NZ # the amines`); no
  // selection word starts with it.
  const tokens = tokenize(expr.replace(/\s#.*$/s, ''))
  if (tokens.length === 0) throw new SelParseError('the selection is empty', 0)
  return new Parser(tokens).parse()
}
