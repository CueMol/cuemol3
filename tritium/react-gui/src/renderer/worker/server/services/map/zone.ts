/**
 * @file worker/server/services/map/zone.ts
 * @description A map renderer near a molecule, the ChimeraX way: draw only
 * the map near the atoms (`volume zone`: the renderer's molecule boundary
 * `bndry_molname` / `bndry_sel` / `bndry_rng`), and colour the surface by
 * the nearby atoms (`color zone`: `colormode molecule` with `target`, `sel`
 * and `colormol_range`, the colours copied from how the molecule is drawn).
 *
 * Runs in the Web Worker thread; C++ wrappers are called synchronously.
 */
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';
import type { PaintColoring } from '@cuemol/core/src/wrappers/PaintColoring';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel';
import { makeColor } from '@renderer/worker/server/services/helpers/makeColor';
import { parseGenericProps } from '@renderer/worker/server/services/helpers/parseGenericProps';
import { objectNodes, rendererNodesOf } from '@renderer/worker/server/catalog/refs';
import { undoTxnResult } from '../withUndoTxn';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { ok, fail } from '@renderer/worker/shared/result';
import type { SetMapZoneArgs, SetMapZoneResult, SetMapAtomColorArgs, SetMapAtomColorResult } from './types';

type PropRend = Renderer & {
    setProp: (name: string, v: unknown) => void;
    getProp: (name: string) => unknown;
};

/** The molecule object named `name` (a map of the same name is passed over, as C++ does). */
function molByName(ctx: WorkerContext, sceneId: number, scene: Scene, name: string): MolCoord | null {
    const node = objectNodes(ctx, sceneId).find((o) => o.className === 'MolCoord' && o.name === name);
    return node ? (scene.getObject(node.id) as unknown as MolCoord | null) : null;
}

/** The native object a wrapper holds: what `setProp` takes for an object-valued property. */
function nativeOf(w: unknown): unknown {
    return (w as { wrapped: unknown }).wrapped;
}

/** The molecule's current selection as a selection string; '' when nothing is selected. */
function molSelectionString(mol: MolCoord): string {
    try {
        const sel = (mol as unknown as { sel: { toString: () => string } | null }).sel;
        return sel ? sel.toString() : '';
    } catch {
        return '';
    }
}

/**
 * Draw only the map near a molecule's atoms, or the whole map again
 * (`molName` null). The selection is the given one, the molecule's current
 * selection (`fromMolSelection`), or kept as it is (neither given).
 */
export function setMapZone(ctx: WorkerContext, args: SetMapZoneArgs): SetMapZoneResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as PropRend | null;
    if (!rend) return fail('renderer not found', 'not-found');
    if (args.range != null && !(Number.isFinite(args.range) && args.range > 0)) return fail('the range must be greater than 0', 'invalid-args');

    let selStr: string | null = args.selection ?? null;
    if (args.molName !== null) {
        const mol = molByName(ctx, args.sceneId, scene as Scene, args.molName);
        if (!mol) return fail(`no molecule named "${args.molName}"`, 'not-found');
        if (args.fromMolSelection) {
            selStr = molSelectionString(mol);
            if (selStr === '') return fail(`nothing is selected in ${args.molName}`, 'invalid-args');
        }
    }
    let sel: unknown = null;
    if (selStr !== null) {
        sel = makeSel(ctx, selStr, args.sceneId);
        if (!sel) return fail(`invalid selection: ${selStr}`, 'invalid-args');
    }

    return undoTxnResult(scene as Scene, args.molName === null ? 'Show the map without a zone' : 'Show the map near a molecule', () => {
        recordOp(ctx, args.sceneId, 'set_map_zone', {
            rendId: args.rendId,
            molName: args.molName,
            selection: selStr,
            range: args.range ?? null,
        }, ['rendId']);
        if (args.molName === null) {
            // The boundary is off only with no molecule name (an empty selection is every atom).
            rend.setProp('bndry_molname', '');
            return ok();
        }
        if (sel) rend.setProp('bndry_sel', nativeOf(sel));
        if (args.range != null) rend.setProp('bndry_rng', args.range);
        rend.setProp('bndry_molname', args.molName);
        return ok();
    });
}

/** The renderer types whose colours a map should not take (they draw no atoms of their own colour). */
const NOT_A_COLOUR_SOURCE = /^\*|^(isosurf|contour|gpu_mapmesh|gpu_mapvol)$/;

/** A renderer's colouring class name; '' when it has none. */
function coloringClass(rend: Renderer): string {
    try {
        const c = (rend as unknown as { coloring: { getClassName: () => string } | null }).coloring;
        return c ? c.getClassName() : '';
    } catch {
        return '';
    }
}

/**
 * The renderer that shows how the molecule is coloured: the first shown one
 * coloured by paint (cartoon, ribbon, sticks), else the first shown one with
 * any colouring. Null when the molecule shows nothing coloured.
 */
function colourSource(ctx: WorkerContext, sceneId: number, scene: Scene, molName: string): Renderer | null {
    const obj = objectNodes(ctx, sceneId).find((o) => o.className === 'MolCoord' && o.name === molName);
    if (!obj) return null;
    const shown = rendererNodesOf(obj)
        .filter((n) => n.type === 'renderer' && n.visible && !NOT_A_COLOUR_SOURCE.test(n.className))
        .map((n) => scene.getRenderer(n.id) as Renderer | null)
        .filter((r): r is Renderer => !!r && coloringClass(r) !== '');
    const painted = shown.find((r) => {
        if (coloringClass(r) !== 'PaintColoring') return false;
        return ((r as unknown as { coloring: PaintColoring }).coloring.size ?? 0) > 0;
    });
    return painted ?? shown[0] ?? null;
}

/**
 * Give the map renderer a fresh copy of `src`'s colouring, so the map takes
 * the molecule's colours as drawn and later edits to either stay apart. A
 * paint table is copied row by row (its selections recompiled); another
 * scheme is the same class with the same writable properties.
 */
function copyColoring(ctx: WorkerContext, sceneId: number, src: Renderer, dst: PropRend): void {
    const cls = coloringClass(src);
    const from = (src as unknown as { coloring: PaintColoring }).coloring;
    const to = ctx.svc.createObj(cls) as unknown as PaintColoring & { setProp: (k: string, v: unknown) => void };
    if (cls === 'PaintColoring') {
        for (let i = 0; i < from.size; ++i) {
            const s = from.getSelAt(i);
            const c = from.getColorAt(i);
            if (!s || !c) continue;
            const sel = makeSel(ctx, s.toString(), sceneId);
            if (!sel) continue;
            to.append(sel as never, makeColor(ctx, c.toString(), sceneId) as never);
        }
    } else {
        const props = parseGenericProps(JSON.parse((from as unknown as { getPropsJSON: () => string }).getPropsJSON()));
        for (const p of props) {
            if (p.readonly || p.key.includes('.')) continue;
            try {
                const v = (from as unknown as { getProp: (k: string) => unknown }).getProp(p.key);
                to.setProp(p.key, v !== null && typeof v === 'object' && 'wrapped' in v ? nativeOf(v) : v);
            } catch {
                // a property the copy does not take keeps its default
            }
        }
    }
    dst.setProp('coloring', nativeOf(to));
}

/**
 * Colour a map surface by the atoms near it (ChimeraX `color zone`): each
 * vertex takes the colour of the nearest atom of `selection` within `range`;
 * farther vertices keep the renderer's own colour. The colours are copied
 * from how the molecule is drawn now. `molName` null goes back to the
 * renderer's own colour.
 */
export function setMapAtomColor(ctx: WorkerContext, args: SetMapAtomColorArgs): SetMapAtomColorResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as PropRend | null;
    if (!rend) return fail('renderer not found', 'not-found');
    let hasRange = false;
    try {
        hasRange = typeof rend.getProp('colormol_range') === 'number';
    } catch {
        hasRange = false;
    }
    if (!hasRange) return fail('only a map surface (isosurf) is coloured by atoms', 'unsupported');
    if (args.range != null && !(Number.isFinite(args.range) && args.range >= 0)) return fail('the distance must not be negative', 'invalid-args');

    let sel: unknown = null;
    let source: Renderer | null = null;
    if (args.molName !== null) {
        if (!molByName(ctx, args.sceneId, scene as Scene, args.molName)) return fail(`no molecule named "${args.molName}"`, 'not-found');
        if (args.selection != null) {
            sel = makeSel(ctx, args.selection, args.sceneId);
            if (!sel) return fail(`invalid selection: ${args.selection}`, 'invalid-args');
        }
        source = colourSource(ctx, args.sceneId, scene as Scene, args.molName);
    }

    return undoTxnResult(scene as Scene, args.molName === null ? 'Color the map by its own color' : 'Color the map by nearby atoms', () => {
        recordOp(ctx, args.sceneId, 'set_map_atom_color', {
            rendId: args.rendId,
            molName: args.molName,
            selection: args.selection ?? null,
            range: args.range ?? null,
        }, ['rendId']);
        if (args.molName === null) {
            rend.setProp('colormode', 'solid');
            return ok({ copiedFrom: null });
        }
        if (source) copyColoring(ctx, args.sceneId, source, rend);
        if (sel) rend.setProp('sel', nativeOf(sel));
        if (args.range != null) rend.setProp('colormol_range', args.range);
        rend.setProp('target', args.molName);
        rend.setProp('colormode', 'molecule');
        return ok({ copiedFrom: source ? (source as unknown as { name: string }).name : null });
    });
}
