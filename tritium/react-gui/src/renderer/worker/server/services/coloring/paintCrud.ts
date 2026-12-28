/**
 * @file worker/server/services/coloring/paintCrud.ts
 * @description Paint-deck CRUD services: insert a paint entry from a current
 * selection (renderer / object), and add / remove / update / move entries in
 * a renderer's PaintColoring list.
 *
 * The four list mutations share `resolvePaintTarget` (scene + target +
 * live PaintColoring resolution) but each opens its own undo transaction
 * and calls `materializeColoringIfDefault` INSIDE that transaction.
 *
 * Runs in the Web Worker thread; C++ wrappers are called synchronously.
 */
import { fail } from '@renderer/worker/shared/result';
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { MolCoord } from '@cuemol/core/src/wrappers/MolCoord';
import type { PaintColoring } from '@cuemol/core/src/wrappers/PaintColoring';
import type { MolSelection } from '@cuemol/core/src/wrappers/MolSelection';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { undoTxnResult } from '@renderer/worker/server/services/withUndoTxn';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { makeColor } from '@renderer/worker/server/services/helpers/makeColor';
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel';
import {
    getMolFromRenderer,
    getMolSel,
    isSelEmpty,
    getColoringClassName,
    getObjectColoringClassName,
    materializeColoringIfDefault,
    coloringOpTarget,
    resolvePaintTarget,
    coloringHost,
} from './colorTargets';
import type {
    PaintRendererSelectionArgs,
    PaintRendererSelectionResult,
    PaintObjectSelectionArgs,
    PaintObjectSelectionResult,
    AddPaintEntryArgs,
    RemovePaintEntryArgs,
    UpdatePaintEntryArgs,
    MovePaintEntryArgs,
    PaintMutationResult,
} from './types';
import { asMolSelectionOrNull } from '@renderer/worker/server/services/helpers/wrapperCast';

/**
 * The atoms a paint call colours: `selStr` compiled when given (the molecule's
 * own selection is not touched), else the molecule's current selection.
 */
function paintSel(ctx: WorkerContext, sceneId: number, mol: MolCoord, selStr: string | undefined): MolSelection | null {
    if (selStr === undefined) return getMolSel(mol);
    return asMolSelectionOrNull(makeSel(ctx, selStr, sceneId));
}

/**
 * Insert a paint entry (color + selection) into a renderer's coloring.
 *
 * The selection is read from the renderer's parent MolCoord (not the
 * renderer's own display `sel`). Refuses unless the coloring is
 * `PaintColoring` and the mol has a non-empty selection; these are also
 * gated client-side by `getRendererPaintInfo` but re-checked here.
 */
export function paintRendererSelection(
    ctx: WorkerContext,
    args: PaintRendererSelectionArgs,
): PaintRendererSelectionResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as Renderer | null;
    if (!rend) return fail('renderer not found', 'not-found');
    const mol = getMolFromRenderer(rend);
    if (!mol) return fail('molecule not found', 'not-found');
    const sel = paintSel(ctx, scene.uid, mol, args.selStr);
    if (!sel || isSelEmpty(sel)) return fail('invalid or empty selection', 'invalid-args');

    if (getColoringClassName(rend) !== 'PaintColoring') return fail('the renderer is not coloured by painting', 'unsupported');
    const coloring = coloringHost(rend).coloring as PaintColoring;

    const color = makeColor(ctx, args.colorValue, scene.uid);
    return undoTxnResult(scene, 'Insert paint entry', () => {
        // add_paint paints the expression without touching the molecule's
        // selection; from the Paint menu, the expression is that selection.
        recordOp(ctx, scene.uid, 'add_paint', {
            nodeId: args.rendId,
            nodeType: 'renderer',
            selection: args.selStr ?? sel.toString(),
            color: args.colorValue,
        }, ['nodeId']);
        coloring.insertBefore(0, sel, color);
        return { ok: true };
    });
}

/**
 * Object-level paint: insert a paint entry into a MolCoord's own coloring
 * scheme. The object counterpart of `paintRendererSelection`. Refuses
 * unless the object's coloring is `PaintColoring` and its selection is
 * non-empty.
 */
export function paintObjectSelection(
    ctx: WorkerContext,
    args: PaintObjectSelectionArgs,
): PaintObjectSelectionResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const mol = scene.getObject(args.objId) as MolCoord | null;
    if (!mol) return fail('molecule not found', 'not-found');
    const sel = paintSel(ctx, scene.uid, mol, args.selStr);
    if (!sel || isSelEmpty(sel)) return fail('invalid or empty selection', 'invalid-args');
    if (getObjectColoringClassName(mol) !== 'PaintColoring') return fail('the molecule is not coloured by painting', 'unsupported');

    const coloring = (mol as unknown as { coloring: PaintColoring }).coloring;
    const color = makeColor(ctx, args.colorValue, scene.uid);
    return undoTxnResult(scene, 'Insert paint entry', () => {
        // As for a renderer.
        recordOp(ctx, scene.uid, 'add_paint', {
            nodeId: args.objId,
            nodeType: 'object',
            selection: args.selStr ?? sel.toString(),
            color: args.colorValue,
        }, ['nodeId']);
        coloring.insertBefore(0, sel, color);
        return { ok: true };
    });
}

/**
 * Add a paint entry. `idx === size` appends; otherwise inserts before idx.
 */
export function addPaintEntry(
    ctx: WorkerContext,
    args: AddPaintEntryArgs,
): PaintMutationResult {
    const target = resolvePaintTarget(ctx, args);
    if (!target) return fail('the target is gone or is not coloured by painting', 'not-found');
    const { scene, rend, coloring } = target;

    // Insert position: `size` is legal and means append (see below).
    if (args.idx < 0 || args.idx > coloring.size) return fail('no painted region with that number', 'invalid-args');

    const sel = makeSel(ctx, args.selStr, scene.uid);
    if (!sel) return fail('invalid or empty selection', 'invalid-args');
    const color = makeColor(ctx, args.colorValue, scene.uid);

    return undoTxnResult(scene, 'Add paint entry', () => {
        recordOp(ctx, scene.uid, 'add_paint_at', {
            ...coloringOpTarget(args),
            selection: args.selStr,
            color: args.colorValue,
            at: args.idx >= coloring.size ? null : args.idx + 1,
        }, ['nodeId']);
        materializeColoringIfDefault(rend);
        const live = coloringHost(rend).coloring as PaintColoring;
        if (args.idx >= live.size) {
            live.append(sel, color);
        } else {
            live.insertBefore(args.idx, sel, color);
        }
        return { ok: true };
    });
}

export function removePaintEntry(
    ctx: WorkerContext,
    args: RemovePaintEntryArgs,
): PaintMutationResult {
    const target = resolvePaintTarget(ctx, args);
    if (!target) return fail('the target is gone or is not coloured by painting', 'not-found');
    const { scene, rend, coloring } = target;

    // A stale deck index (the row was deleted by another panel, or by an undo,
    // between the panel's refetch and the click) makes C++ return false and
    // mutate nothing -- but the service reported ok, so the row appeared to
    // survive a successful delete, and the empty commit cleared the redo stack.
    if (args.idx < 0 || args.idx >= coloring.size) return fail('no painted region with that number', 'invalid-args');

    return undoTxnResult(scene, 'Delete paint entry', () => {
        recordOp(ctx, scene.uid, 'remove_paint', { ...coloringOpTarget(args), number: args.idx + 1 }, ['nodeId']);
        materializeColoringIfDefault(rend);
        const live = coloringHost(rend).coloring as PaintColoring;
        live.removeAt(args.idx);
        return { ok: true };
    });
}

export function updatePaintEntry(
    ctx: WorkerContext,
    args: UpdatePaintEntryArgs,
): PaintMutationResult {
    const target = resolvePaintTarget(ctx, args);
    if (!target) return fail('the target is gone or is not coloured by painting', 'not-found');
    const { scene, rend, coloring } = target;

    // A stale deck index makes C++ return false and mutate nothing, but the
    // service reported ok -- the row appeared to change and did not, and the
    // empty commit cleared the redo stack.
    if (args.idx < 0 || args.idx >= coloring.size) return fail('no painted region with that number', 'invalid-args');

    const sel = makeSel(ctx, args.selStr, scene.uid);
    if (!sel) return fail('invalid or empty selection', 'invalid-args');
    const color = makeColor(ctx, args.colorValue, scene.uid);

    return undoTxnResult(scene, 'Change paint entry', () => {
        recordOp(ctx, scene.uid, 'set_paint', {
            ...coloringOpTarget(args),
            number: args.idx + 1,
            selection: args.selStr,
            color: args.colorValue,
        }, ['nodeId']);
        materializeColoringIfDefault(rend);
        const live = coloringHost(rend).coloring as PaintColoring;
        live.changeAt(args.idx, sel, color);
        return { ok: true };
    });
}

/**
 * Move a paint entry from `fromIdx` to `toIdx`.
 *
 * Mirrors UXP `_moveUpDownImpl`: snapshot (sel, color) -> removeAt -> reinsert.
 */
export function movePaintEntry(
    ctx: WorkerContext,
    args: MovePaintEntryArgs,
): PaintMutationResult {
    const target = resolvePaintTarget(ctx, args);
    if (!target) return fail('the target is gone or is not coloured by painting', 'not-found');
    const { scene, rend, coloring } = target;

    const { fromIdx, toIdx } = args;
    if (fromIdx === toIdx) return { ok: true };
    const size = coloring.size;
    if (fromIdx < 0 || fromIdx >= size) return fail('no painted region with that number', 'invalid-args');
    if (toIdx < 0 || toIdx > size - 1) return fail('no painted region with that number', 'invalid-args');

    return undoTxnResult(scene, 'Move paint entry', () => {
        recordOp(ctx, scene.uid, 'move_paint', { ...coloringOpTarget(args), number: fromIdx + 1, by: toIdx - fromIdx, to: null, end: null }, ['nodeId']);
        materializeColoringIfDefault(rend);
        // After materialize, refetch the (possibly new) coloring instance.
        const live = coloringHost(rend).coloring as PaintColoring;
        const sel = live.getSelAt(fromIdx);
        const col = live.getColorAt(fromIdx);
        live.removeAt(fromIdx);
        // toIdx is the target index in the post-remove array; covers both
        // move-up (toIdx < fromIdx) and move-down (toIdx > fromIdx).
        if (toIdx >= live.size) {
            live.append(sel, col);
        } else {
            live.insertBefore(toIdx, sel, col);
        }
        return { ok: true };
    });
}
