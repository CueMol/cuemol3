/**
 * @file worker/server/services/helpers/wrapperCast.ts
 * @description Reading a wrapper as the C++ class it is at run time.
 *
 * `scene.getObject()` is typed `Object` and `scene.getRenderer()` `Renderer`,
 * whatever the object behind them is, so a service that needs the molecule's
 * or the molecular renderer's own members has to say which class it expects.
 * It says so here, in one place per class, instead of by an
 * `as unknown as` at each use.
 *
 * A real wrapper is checked against the class it is read as: it reports its
 * C++ class (`getClassName()`), and `WRAPPER_PARENT` says what that class
 * derives from. A value that reports no class -- null, or a test's plain
 * object -- is passed through unchecked.
 *
 * A mismatch throws for a class in `STRICT`. For the others it is reported
 * through `console.warn` and the value is returned as it is: a wrong
 * expectation there still surfaces where the missing member is used
 * ("Method not found").
 */
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';
import type { MolRenderer } from '@cuemol/core/src/wrappers/MolRenderer';
import type { MolSelection } from '@cuemol/core/src/wrappers/MolSelection';
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';

/** The classes a wrapper can be read as here. */
export type CastRoot = 'MolCoord' | 'Renderer' | 'MolRenderer' | 'MolSelection';

/**
 * Each class below a `CastRoot`, and the class it extends. Written out, not
 * read from the generated wrappers, because importing those as values pulls
 * the native addon in; `wrapperCast.itest.ts` holds it to their `extends`.
 */
export const WRAPPER_PARENT: Readonly<Record<string, string>> = {
  AnimMol: 'MolCoord',
  MorphMol: 'AnimMol',
  Trajectory: 'AnimMol',

  SelCommand: 'MolSelection',

  AtomIntrRenderer: 'Renderer',
  MapRenderer: 'Renderer',
  MolRenderer: 'Renderer',
  MolSurfRenderer: 'Renderer',
  NameLabelRenderer: 'Renderer',
  RendGroup: 'Renderer',
  SymmRenderer: 'Renderer',
  UnitCellRenderer: 'Renderer',

  GLSLMapMeshRenderer: 'MapRenderer',
  GLSLMapMeshRenderer2: 'MapRenderer',
  MapMeshRenderer: 'MapRenderer',
  MapSurfRenderer: 'MapRenderer',

  BallStickRenderer: 'MolRenderer',
  CPK2Renderer: 'MolRenderer',
  DirectSurfRendererBase: 'MolRenderer',
  DisoRenderer: 'MolRenderer',
  MainChainRenderer: 'MolRenderer',
  SelectionRenderer: 'MolRenderer',
  SimpleRenderer: 'MolRenderer',

  AnIsoURenderer: 'BallStickRenderer',
  DirectSurfRenderer: 'DirectSurfRendererBase',
  Ribbon2Renderer: 'MainChainRenderer',
  SplineRenderer: 'MainChainRenderer',
  TraceRenderer: 'MainChainRenderer',
  TraceStickRenderer: 'MainChainRenderer',
  RibbonRenderer: 'SplineRenderer',
  TubeRenderer: 'SplineRenderer',
  NARenderer: 'TubeRenderer',
};

/** The classes a mismatch throws for; the others only warn. */
const STRICT: ReadonlySet<CastRoot> = new Set<CastRoot>(['MolCoord', 'MolSelection', 'Renderer']);

/** The C++ class a wrapper reports, or undefined for a value that reports none. */
function classOf(v: unknown): string | undefined {
  if (v === null || typeof v !== 'object') return undefined;
  const get = (v as { getClassName?: unknown }).getClassName;
  if (typeof get !== 'function') return undefined;
  try {
    const name: unknown = get.call(v);
    return typeof name === 'string' ? name : undefined;
  } catch {
    return undefined;
  }
}

/** Whether class `name` is `root` or derives from it. */
export function derivesFrom(name: string, root: CastRoot): boolean {
  for (let c: string | undefined = name; c !== undefined; c = WRAPPER_PARENT[c]) {
    if (c === root) return true;
  }
  return false;
}

/** Read `v` as a `root`, refusing or reporting a wrapper that is not one. */
function cast<T>(v: unknown, root: CastRoot): T {
  const name = classOf(v);
  if (name !== undefined && !derivesFrom(name, root)) {
    const what = `wrapperCast: a ${name} was read as a ${root}`;
    if (STRICT.has(root)) throw new Error(what);
    console.warn(what);
  }
  return v as T;
}

/** A molecule (`MolCoord` or a subclass). */
export const asMolCoord = (v: unknown): MolCoord => cast(v, 'MolCoord');
/** A molecule, or null when there is no object. */
export const asMolCoordOrNull = (v: unknown): MolCoord | null => cast(v, 'MolCoord');

/** A renderer of any kind (a renderer group is one too). */
export const asRenderer = (v: unknown): Renderer => cast(v, 'Renderer');
/** A renderer, or null when there is none. */
export const asRendererOrNull = (v: unknown): Renderer | null => cast(v, 'Renderer');

/** A renderer of a molecule: one that has `sel` and `coloring`. */
export const asMolRenderer = (v: unknown): MolRenderer => cast(v, 'MolRenderer');

/** A selection (a compiled `SelCommand` is one). */
export const asMolSelection = (v: unknown): MolSelection => cast(v, 'MolSelection');
/** A selection, or null when it did not compile. */
export const asMolSelectionOrNull = (v: unknown): MolSelection | null => cast(v, 'MolSelection');
