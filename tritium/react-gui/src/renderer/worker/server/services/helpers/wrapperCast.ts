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
 * Types only: nothing is checked. A wrong expectation surfaces where the
 * missing member is used ("Method not found"), as it did before.
 */
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';
import type { MolRenderer } from '@cuemol/core/src/wrappers/MolRenderer';
import type { MolSelection } from '@cuemol/core/src/wrappers/MolSelection';
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';

/** A molecule (`MolCoord` or a subclass). */
export const asMolCoord = (v: unknown): MolCoord => v as MolCoord;
/** A molecule, or null when there is no object. */
export const asMolCoordOrNull = (v: unknown): MolCoord | null => v as MolCoord | null;

/** A renderer of any kind (a renderer group is one too). */
export const asRenderer = (v: unknown): Renderer => v as Renderer;
/** A renderer, or null when there is none. */
export const asRendererOrNull = (v: unknown): Renderer | null => v as Renderer | null;

/** A renderer of a molecule: one that has `sel` and `coloring`. */
export const asMolRenderer = (v: unknown): MolRenderer => v as MolRenderer;

/** A selection (a compiled `SelCommand` is one). */
export const asMolSelection = (v: unknown): MolSelection => v as MolSelection;
/** A selection, or null when it did not compile. */
export const asMolSelectionOrNull = (v: unknown): MolSelection | null => v as MolSelection | null;
