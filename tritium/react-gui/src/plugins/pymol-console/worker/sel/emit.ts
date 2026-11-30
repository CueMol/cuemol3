/**
 * @file plugins/pymol-console/worker/sel/emit.ts
 * @description Printing a parsed selection as a CueMol expression.
 *
 * Every operand is wrapped in its own parentheses. That is not tidiness: it
 * means the result carries its structure explicitly, so CueMol's parser
 * cannot re-associate it however its defaults happen to differ from PyMOL's.
 *
 * PyMOL's class macros are expanded inline here rather than registered as
 * named selections through `StyleManager.setStrData`. Registering them would
 * put worker start-up state into the scene -- definitions that outlive the
 * console, are saved into `.qsc` files, and can be shadowed by a user's own
 * name. An expression that spells itself out has none of that.
 */

import type { SelNode } from './parse'
import { SelParseError } from './parse'

/**
 * PyMOL class macros as CueMol expressions.
 *
 * The single-word ones resolve to selection aliases CueMol already defines
 * in `data/default_style.xml` (`protein`, `nucleic`, `water`, `ligand`,
 * `hydrogen`, `helix`, `sheet`, `coil`); the rest are spelled out.
 */
/** The elements PyMOL's `metals` covers: the alkali, alkaline-earth and transition metals, and the metallic p-block. */
const METAL_ELEMENTS = [
  'Li', 'Be', 'Na', 'Mg', 'Al', 'K', 'Ca', 'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga',
  'Rb', 'Sr', 'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd', 'In', 'Sn',
  'Cs', 'Ba', 'La', 'Ce', 'Pr', 'Nd', 'Pm', 'Sm', 'Eu', 'Gd', 'Tb', 'Dy', 'Ho', 'Er', 'Tm', 'Yb', 'Lu',
  'Hf', 'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Hg', 'Tl', 'Pb', 'Bi', 'Po',
  'Fr', 'Ra', 'Ac', 'Th', 'Pa', 'U', 'Np', 'Pu', 'Am', 'Cm',
].join(',')

const MACROS: Readonly<Record<string, string>> = {
  all: '*',
  '*': '*',
  none: 'none',
  protein: 'protein',
  'polymer.protein': 'protein',
  nucleic: 'nucleic',
  'polymer.nucleic': 'nucleic',
  polymer: '(protein) or (nucleic)',
  water: 'water',
  solvent: 'water',
  hydro: 'hydrogen',
  hydrogens: 'hydrogen',
  // PyMOL's hetatm is the PDB record type, which CueMol does not keep. Its
  // `ligand` alias -- not protein, not nucleic, not water -- is the same set
  // for ordinary structures and differs for modified residues.
  hetatm: 'ligand',
  // PyMOL splits the non-polymer residues by whether they contain carbon.
  organic: '(ligand) and byres (elem C)',
  inorganic: '(ligand) and not byres (elem C)',
  // PyMOL's metal elements (layer3/Selector.cpp), as an element list.
  metals: `elem ${METAL_ELEMENTS}`,
  // Backbone atom names, protein and nucleic. PyMOL derives these from its
  // own chemistry tables; naming them is the honest approximation.
  backbone:
    '((protein) and (name N,CA,C,O,OXT)) or ((nucleic) and (name P,OP1,OP2,O5*,C5*,C4*,C3*,O3*))',
  sidechain:
    '((protein) and not (name N,CA,C,O,OXT)) and not ((nucleic) and (name P,OP1,OP2,O5*,C5*,C4*,C3*,O3*))',
  guide: '(protein) and (name CA)',
}

/** Macros PyMOL has that this console cannot express. */
export const UNSUPPORTED_MACROS: Readonly<Record<string, string>> = {
  donors: 'donors: CueMol has no hydrogen-bond classes',
  acceptors: 'acceptors: CueMol has no hydrogen-bond classes',
  visible: 'visible: CueMol has no per-atom visibility selection',
  enabled: 'enabled: CueMol has no per-atom enabled flag',
  bonded: 'bonded: CueMol has no "bonded" class',
  masked: 'masked: CueMol has no atom flags',
  protected: 'protected: CueMol has no atom flags',
  center: 'center: CueMol has no pseudo-atom classes',
  origin: 'origin: CueMol has no pseudo-atom classes',
}

/** PyMOL's secondary-structure letters as CueMol's aliases. */
const SS_CLASSES: Readonly<Record<string, string>> = {
  h: 'helix',
  s: 'sheet',
  l: 'coil',
  // An empty class is every atom with no secondary structure: loops of a
  // structure read without loop records, and everything outside the polymer.
  '': '(coil) or not ((protein) or (nucleic))',
}

/**
 * A value list as CueMol writes it.
 *
 * PyMOL separates alternatives with `+` (and treats `,` the same way);
 * CueMol uses `,` only. This runs on the contents of one word, so a `+`
 * here is always a separator -- the case where it is a union operator never
 * reaches this function, having been a word of its own.
 */
/** `1+5`, `10-20` as CueMol's `aid` list (`1,5`, `10:20`), each number moved by `shift`. */
function atomIndexList(value: string, pos: number, shift: number): string {
  return value
    .split(/[+,]/)
    .map((v) => v.trim())
    .filter((v) => v !== '')
    .map((v) => {
      const m = /^(\d+)(?:[-:](\d+))?$/.exec(v)
      if (!m) throw new SelParseError(`"${v}" is not an atom number or range`, pos)
      const lo = Number(m[1]) + shift
      return m[2] === undefined ? String(lo) : `${lo}:${Number(m[2]) + shift}`
    })
    .join(',')
}

function valueList(value: string): string {
  return value
    .split(/[+,]/)
    .map((v) => v.trim())
    .filter((v) => v !== '')
    .map(wildcard)
    .join(',')
}

/**
 * A value with PyMOL's `*` wildcard as a CueMol regular expression.
 *
 * CueMol takes `*` in a name literally (old nucleic acid names are `O5*`),
 * so `name C*` would match no atom. PyMOL's match is case-insensitive and
 * covers the whole value, so the pattern is anchored and caseless:
 * `C*` -> `/(?i)^C.*$/`.
 */
function wildcard(v: string): string {
  // `C\*` is a literal star in PyMOL, as CueMol reads one anyway (`O5*`).
  if (v.includes('\\*') && !/(^|[^\\])\*/.test(v)) return v.replace(/\\\*/g, '*')
  if (!v.includes('*') || v === '*') return v
  const body = v
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, '\\$&'))
    .join('.*')
  return `/(?i)^${body}$/`
}

/**
 * A residue value list, with PyMOL's `-` ranges rewritten to CueMol's `:`.
 *
 * The dash is only a range between two residue numbers. A leading dash is a
 * negative residue number, which crystallographic numbering really does use,
 * so `resi -5--1` means -5 through -1.
 */
function residList(value: string, pos: number): string {
  return value
    .split(/[+,]/)
    .map((part) => {
      const v = part.trim()
      if (v === '') return ''
      const range = /^(-?\w+)-(-?\w+)$/.exec(v)
      if (range) return `${range[1]}:${range[2]}`
      if (/^-?\w+$/.test(v)) return v
      throw new SelParseError(`"${v}" is not a residue number or range`, pos)
    })
    .filter((v) => v !== '')
    .join(',')
}

/** A comparison, in the three operators CueMol's grammar has. */
function comparison(node: Extract<SelNode, { kind: 'compare' }>): string {
  const prop = node.keyword === 'b' ? 'bfac' : node.keyword === 'q' ? 'occ' : null
  if (prop === null) {
    throw new SelParseError(`${node.keyword}: CueMol cannot select on it`, node.pos)
  }
  // CueMol has `<`, `>` and `=`; the others are their negations.
  const op = node.op === '==' ? '=' : node.op
  if (op === '<' || op === '>' || op === '=') return `${prop} ${op} ${node.value}`
  const negated = { '<=': '>', '>=': '<', '!=': '=' }[op]
  if (negated === undefined) throw new SelParseError(`${node.op}: not a comparison`, node.pos)
  return `not (${prop} ${negated} ${node.value})`
}

/** One property term. */
function property(node: Extract<SelNode, { kind: 'prop' }>): string {
  switch (node.keyword) {
    case 'resi':
      return `resi ${residList(node.value, node.pos)}`
    case 'id':
      // PyMOL's `id` is the file's atom serial; CueMol's nearest is `aid`,
      // the atom's place in load order (the same for a file numbered from 1).
      return `aid ${atomIndexList(node.value, node.pos, 0)}`
    case 'index':
      // PyMOL's `index` counts the object's atoms from 1; CueMol's `aid` from 0.
      return `aid ${atomIndexList(node.value, node.pos, -1)}`
    case 'rank':
      throw new SelParseError('rank: CueMol has no atom rank', node.pos)
    case 'ss': {
      // `ss ''` (and `ss l+''`) names the empty class; the quotes are PyMOL's.
      const parts = node.value.split(/[+,]/).map((v) => v.trim().toLowerCase().replace(/^(['"])(.*)\1$/, '$2'))
      const classes = parts.map((p) => {
        const cls = SS_CLASSES[p]
        if (cls === undefined) {
          throw new SelParseError(`ss ${p}: expected H, S or L`, node.pos)
        }
        return `(${cls})`
      })
      return classes.length === 1 ? classes[0] : classes.join(' or ')
    }
    default:
      return `${node.keyword} ${valueList(node.value)}`
  }
}

/** The CueMol expression for a parsed selection. */
/**
 * What a bare name becomes, or undefined to leave it as a named-selection
 * reference. Used to turn object names into `all` / `none` per molecule.
 */
export type NameResolver = (name: string) => string | undefined

/**
 * The other molecules of the scene, for the distance operators: their names
 * and how a name reads inside each.
 */
/**
 * What only the molecule a selection is read in can answer: whether an
 * expression has atoms there (`byobject`), and the atoms it shows as some
 * representations (`rep`). Without it those two are refused.
 */
export interface MoleculeContext {
  matches?: (expr: string) => boolean
  /** A CueMol expression of the atoms shown as any of `reps` (PyMOL's names). */
  rep?: (reps: readonly string[]) => string
}

export interface OtherMolecule extends MoleculeContext {
  name: string
  names: NameResolver
  /**
   * Whether a CueMol expression matches atoms in that molecule; when given,
   * a molecule the reference misses is left out of the ball (each term is
   * one more selection cache entry for C++ to keep while it draws).
   */
  matches?: (expr: string) => boolean
}

/** A molecule name as CueMol's `around ... ["mol"]` takes it. */
function quoteMol(name: string): string {
  return `"${name.replace(/"/g, '\\"')}"`
}

/**
 * The atoms within `distance` of `ref` (`expand` keeps `ref`'s own atoms,
 * `around` leaves them out). PyMOL measures across the whole scene, so the
 * reference atoms in the other molecules count too: CueMol's
 * `(X) around D ["mol"]` evaluates X inside molecule mol, and since none of
 * those atoms is in this molecule, `around` and `expand` agree there.
 */
function ball(ref: SelNode, op: 'around' | 'expand' | 'extend', distance: string, names?: NameResolver, others?: readonly OtherMolecule[], here?: MoleculeContext): string {
  const own = `(${emitSelection(ref, names, undefined, here)}) ${op} ${distance}`
  // Bonds stay inside a molecule.
  if (op === 'extend') return own
  const parts = [own]
  for (const m of others ?? []) {
    const x = emitSelection(ref, m.names, undefined, m)
    if (x === 'none' || (m.matches && !m.matches(x))) continue
    parts.push(`(${x}) around ${distance} [${quoteMol(m.name)}]`)
  }
  return parts.length === 1 ? own : parts.map((p) => `(${p})`).join(' or ')
}

export function emitSelection(node: SelNode, names?: NameResolver, others?: readonly OtherMolecule[], here?: MoleculeContext): string {
  const emit = (n: SelNode): string => emitSelection(n, names, others, here)
  switch (node.kind) {
    case 'and':
      return `(${emit(node.left)}) and (${emit(node.right)})`
    case 'or':
      return `(${emit(node.left)}) or (${emit(node.right)})`
    case 'sub':
      // PyMOL's `-`: CueMol has no subtraction, so it is spelled out.
      return `(${emit(node.left)}) and not (${emit(node.right)})`
    case 'not':
      return `not (${emit(node.operand)})`
    case 'bond': {
      // CueMol's `neighbor` follows the bonds (SelOpNode::chkBondNode).
      const x = emit(node.operand)
      return node.op === 'neighbor' ? `(${x}) neighbor 1` : `(${x}) or ((${x}) neighbor 1)`
    }
    case 'byres':
      return `byres (${emit(node.operand)})`
    case 'byobject': {
      if (!here?.matches) throw new SelParseError('byobject: not available here', 0)
      return here.matches(emit(node.operand)) ? 'all' : 'none'
    }
    case 'rep':
      if (!here?.rep) throw new SelParseError('rep: not available here', node.pos)
      return here.rep(node.reps)
    case 'prox':
      return ball(node.operand, node.op, node.distance, names, others, here)
    case 'twoset': {
      // PyMOL's two-set operators have no CueMol counterpart as operators,
      // but they are exactly an intersection with a proximity selection:
      // `expand` is the ball around a selection including it, `around` is
      // the same ball without it, and both programs agree on that
      // (`SelAroundImpl2.cpp` returns true for expand and false for around
      // on the child's own atoms; `Selector.cpp` skips base[4] only for
      // near_to). So:
      //
      //   s1 within  D of s2  ->  (s1) and ((s2) expand D)
      //   s1 near_to D of s2  ->  (s1) and ((s2) around D)
      //   s1 beyond  D of s2  ->  (s1) and not ((s2) expand D)
      //
      // The ball reaches into the other molecules as `ball` describes.
      const near = ball(node.right, node.op === 'near_to' ? 'around' : 'expand', node.distance, names, others, here)
      const left = `(${emit(node.left)})`
      return node.op === 'beyond' ? `${left} and not (${near})` : `${left} and (${near})`
    }
    case 'prop':
      return property(node)
    case 'compare':
      return comparison(node)
    case 'macro': {
      const reason = UNSUPPORTED_MACROS[node.keyword]
      if (reason !== undefined) throw new SelParseError(reason, node.pos)
      const expr = MACROS[node.keyword]
      if (expr === undefined) {
        throw new SelParseError(`${node.keyword}: not supported`, node.pos)
      }
      return expr
    }
    case 'name':
      return names?.(node.name) ?? node.name
  }
}
