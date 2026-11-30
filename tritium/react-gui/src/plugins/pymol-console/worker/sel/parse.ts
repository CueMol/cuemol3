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
  /** `byobject X`: every atom of the objects X has atoms in. */
  | { kind: 'byobject'; operand: SelNode }
  /** `rep sticks+lines`: the atoms shown as those representations. */
  | { kind: 'rep'; reps: string[]; pos: number }
  /** `neighbor X` (bonded to X, X left out) and `bound_to X` (X included). */
  | { kind: 'bond'; op: 'neighbor' | 'bound_to'; operand: SelNode }
  /** `around` / `expand`, which take a distance, and `extend`, which takes a bond count. */
  | { kind: 'prox'; op: 'around' | 'expand' | 'extend'; operand: SelNode; distance: string }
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

/** A comparison operator with its value attached (`<0.50`). */
const ATTACHED_COMPARE = /^(<=|>=|!=|==|<|>|=)(.+)$/

/** PyMOL's dotted short forms of the stand-alone keywords. */
const MACRO_ABBREVIATIONS: Readonly<Record<string, string>> = {
  'pol.': 'polymer',
  'org.': 'organic',
  'sol.': 'solvent',
  'ino.': 'inorganic',
  'bb.': 'backbone',
  'sc.': 'sidechain',
  'h.': 'hydro',
}

/** Whether a parsed term is a bare name (or names joined by `or`). */
function endsWithName(node: SelNode): boolean {
  return node.kind === 'name' || (node.kind === 'or' && endsWithName(node.right))
}

/**
 * The keyword a word stands for. PyMOL takes any unambiguous prefix of a
 * keyword (`poly`, `org`, `solv`, `het`), as it does of command names; a
 * dotted short form is its own spelling. Three letters at least, so a short
 * object name is never read as a keyword by accident.
 */
function canonicalKeyword(key: string): string {
  if (PROP_KEYWORDS[key] !== undefined || COMPARE_KEYWORDS[key] !== undefined || MACRO_KEYWORDS.has(key)) return key
  const abbreviated = MACRO_ABBREVIATIONS[key]
  if (abbreviated !== undefined) return abbreviated
  if (key.length < 3 || !/^[a-z_]+$/.test(key)) return key
  const full = [...Object.keys(PROP_KEYWORDS), ...Object.keys(COMPARE_KEYWORDS), ...MACRO_KEYWORDS].filter(
    (k) => /^[a-z_]+$/.test(k) && k.startsWith(key),
  )
  return full.length === 1 ? full[0] : key
}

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
function proxOp(t: string): 'around' | 'expand' | 'extend' | null {
  if (t === 'around' || t === 'a.') return 'around'
  if (t === 'expand' || t === 'x.') return 'expand'
  if (t === 'extend' || t === 'xt.') return 'extend'
  return null
}

/** The bond operators PyMOL writes before their operand. */
function bondOp(t: string): 'neighbor' | 'bound_to' | null {
  if (t === 'neighbor' || t === 'nbr.') return 'neighbor'
  if (t === 'bound_to' || t === 'bto.') return 'bound_to'
  return null
}

function isByres(t: string): boolean {
  return t === 'byres' || t === 'br.'
}

function isByobject(t: string): boolean {
  return t === 'byobject' || t === 'bo.'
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
  first: 'first: CueMol has no "first" operator',
  last: 'last: CueMol has no "last" operator',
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
  // CueMol has no segment identifiers. Where the chain is given too (an
  // mmCIF's label_asym_id next to its auth chain, `/obj/C/A/SIA`), the chain
  // already places the atoms and the segi is left out; alone it is refused.
  if (field('segi') !== '' && field('chain') === '') throw new SelParseError(UNSUPPORTED_PROPS.segi, pos)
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
    if (w !== null && isByobject(w)) {
      this.take()
      return { kind: 'byobject', operand: this.parseByres() }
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
      if (op !== null) {
        const opToken = this.take()
        node = {
          kind: 'prox',
          op,
          operand: node,
          distance: this.distanceAfter(op, opToken.pos),
        }
        continue
      }

      // After a distance operator PyMOL goes on with what it made as the
      // left side: `active around 3.5 and resn FMT` is
      // `(active around 3.5) and resn FMT`.
      if (node.kind === 'prox' || node.kind === 'twoset') {
        if (isAnd(w) || isOr(w) || w === '-' || w === '&!') {
          this.take()
          const right = this.parseOr()
          node = isAnd(w)
            ? { kind: 'and', left: node, right }
            : isOr(w)
              ? { kind: 'or', left: node, right }
              : w === '-'
                ? { kind: 'sub', left: node, right }
                : { kind: 'and', left: node, right: { kind: 'not', operand: right } }
          continue
        }
      }
      break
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
      if (w !== null && isOr(w)) {
        this.take()
        node = { kind: 'or', left: node, right: this.parseAnd() }
        continue
      }
      // Two names side by side are both (`show sticks, nucleotide sidechains`):
      // PyMOL reads a list of names as their union.
      if (w !== null && endsWithName(node) && this.nextIsBareName()) {
        node = { kind: 'or', left: node, right: this.parseAnd() }
        continue
      }
      break
    }
    return node
  }

  /** Whether the next word would be read as a name: no keyword, operator or slash. */
  private nextIsBareName(): boolean {
    const t = this.peek()
    if (!t || t.kind !== 'word') return false
    const k = t.text.toLowerCase()
    if (!/^[a-z_][\w.+-]*$/i.test(t.text) || k.includes('/')) return false
    if (isAnd(k) || isOr(k) || isNot(k) || isByres(k) || isByobject(k) || k === 'rep' || bondOp(k) !== null || proxOp(k) !== null || twoSetOp(k) !== null) return false
    if (k === 'of' || k === '-' || k === '&!' || k === 'bycalpha' || k === 'model' || k === 'm.') return false
    const canon = canonicalKeyword(k)
    return !(MACRO_KEYWORDS.has(canon) || PROP_KEYWORDS[canon] !== undefined || COMPARE_KEYWORDS[canon] !== undefined
      || UNSUPPORTED_OPS[k] !== undefined || UNSUPPORTED_PROPS[k] !== undefined)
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
    const bond = w === null ? null : bondOp(w)
    if (bond !== null) {
      this.take()
      return { kind: 'bond', op: bond, operand: this.parseNot() }
    }
    // `byres` after an operator (`chain A and byres (...)`) takes the term
    // that follows, as `not` does; at the start it takes the whole rest.
    if (w !== null && isByres(w)) {
      this.take()
      return { kind: 'byres', operand: this.parseNot() }
    }
    if (w !== null && isByobject(w)) {
      this.take()
      return { kind: 'byobject', operand: this.parseNot() }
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

    // `rep sticks+lines`: what the molecule shows, which the emitter asks the console for.
    if (key === 'rep') {
      this.take()
      const valTok = this.peek()
      if (!valTok || valTok.kind !== 'word') throw new SelParseError('rep needs a representation', t.pos)
      this.take()
      const reps = valTok.text.toLowerCase().split('+').filter((r) => r !== '')
      return { kind: 'rep', reps, pos: valTok.pos }
    }

    // `b<20`: keyword, operator and value in one word.
    const oneWord = /^([a-z_]+)(<=|>=|!=|==|<|>|=)(.+)$/.exec(key)
    if (oneWord && COMPARE_KEYWORDS[oneWord[1]] !== undefined) {
      this.take()
      return {
        kind: 'compare',
        keyword: COMPARE_KEYWORDS[oneWord[1]],
        op: oneWord[2],
        value: raw.slice(oneWord[1].length + oneWord[2].length),
        pos: t.pos,
      }
    }

    const canon = canonicalKeyword(key)
    if (MACRO_KEYWORDS.has(canon)) {
      this.take()
      return { kind: 'macro', keyword: canon, pos: t.pos }
    }

    const compare = COMPARE_KEYWORDS[canon]
    if (compare !== undefined) {
      this.take()
      const opTok = this.peek()
      // `q <0.50`: the value attached to the operator.
      const attached = opTok && opTok.kind === 'word' && !COMPARE_OPS.has(opTok.text) ? ATTACHED_COMPARE.exec(opTok.text) : null
      if (attached) {
        this.take()
        return { kind: 'compare', keyword: compare, op: attached[1], value: attached[2], pos: t.pos }
      }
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

    const prop = PROP_KEYWORDS[canon]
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
