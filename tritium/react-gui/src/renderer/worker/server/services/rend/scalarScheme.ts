/**
 * @file worker/server/services/rend/scalarScheme.ts
 * @description The scalar scheme of a renderer: the object that gives a
 * number (sphere radius, tube width) per atom, in place of the renderer's
 * numeric properties. Choosing the kind of scheme, and editing the
 * (selection, value) entries of a `PaintScalar`.
 *
 * Runs in the Web Worker thread; C++ wrappers are called synchronously.
 */
import { fail, ok, type Result } from '@renderer/worker/shared/result';
import type { MolSelection } from '@cuemol/core/src/wrappers/MolSelection';
import type { PaintScalar } from '@cuemol/core/src/wrappers/PaintScalar';
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { ScalarScheme } from '@cuemol/core/src/wrappers/ScalarScheme';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { undoTxnResult } from '@renderer/worker/server/services/withUndoTxn';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { makeSel } from '@renderer/worker/server/services/helpers/makeSel';
import { asMolCoord, asMolSelectionOrNull } from '@renderer/worker/server/services/helpers/wrapperCast';

/** The scheme property of a renderer; a renderer has one of them at most. */
const SCHEME_PROPS = ['sphr_scheme', 'vdwr_scheme', 'width_scheme'] as const;
type SchemeProp = (typeof SCHEME_PROPS)[number];

/** The kinds of scheme, by the id the ops take, and their C++ classes. */
export const SCALAR_SCHEMES = {
    default: 'DefaultScalar',
    uniform: 'UniformScalar',
    element: 'ElemScalar',
    paint: 'PaintScalar',
    bfac: 'BfacScalar',
    /** The same class, reading the occupancy. */
    occ: 'BfacScalar',
    dist: 'DistScalar',
    atomprop: 'AtomPropScalar',
} as const;
const DEFAULT_CLASS = SCALAR_SCHEMES.default;
const PAINT_CLASS = SCALAR_SCHEMES.paint;
export type ScalarSchemeId = keyof typeof SCALAR_SCHEMES;
export const SCALAR_SCHEME_IDS = Object.keys(SCALAR_SCHEMES) as [ScalarSchemeId, ...ScalarSchemeId[]];

const NOT_PAINT = 'the renderer has a scalar scheme of another kind; put a paint scheme on it first (it replaces that one)';

export interface ScalarPaintEntry {
    selStr: string;
    value: number;
}

export interface ScalarTargetArgs {
    sceneId: number;
    rendId: number;
}

interface ScalarTarget {
    scene: Scene;
    rend: Renderer;
    prop: SchemeProp;
    className: string;
}

function resolveTarget(ctx: WorkerContext, args: ScalarTargetArgs): Result<ScalarTarget> {
    const scene = getSceneOrNull(ctx, args.sceneId);
    const rend = scene?.getRenderer(args.rendId) as Renderer | null | undefined;
    if (!scene || !rend) return fail('renderer not found', 'not-found');
    const prop = SCHEME_PROPS.find((p) => rend.hasProp(p));
    if (prop === undefined) {
        return fail(`a ${rend.type_name} renderer has no radius or width per atom`, 'unsupported');
    }
    return ok({ scene, rend, prop, className: readScheme(rend, prop).getClassName() });
}

// Through the accessors of the wrapper class, which wrap and unwrap the object.
function readScheme(rend: Renderer, prop: SchemeProp): ScalarScheme {
    return (rend as unknown as Record<SchemeProp, ScalarScheme>)[prop];
}

function writeScheme(rend: Renderer, prop: SchemeProp, scheme: ScalarScheme): void {
    (rend as unknown as Record<SchemeProp, ScalarScheme>)[prop] = scheme;
}

export type SetScalarSchemeArgs = ScalarTargetArgs & { scheme: ScalarSchemeId };

/**
 * Put a new scheme of the given kind on the renderer, or, for `default`, go
 * back to its default (the numeric properties, unless a style says otherwise).
 */
export function setScalarScheme(
    ctx: WorkerContext,
    args: SetScalarSchemeArgs,
): Result<{ propName: string }> {
    const t = resolveTarget(ctx, args);
    if (!t.ok) return t;
    const { scene, rend, prop } = t;
    return undoTxnResult(scene, 'Change scalar scheme', () => {
        recordOp(ctx, scene.uid, 'set_scalar_scheme', { rendId: args.rendId, scheme: args.scheme }, ['rendId']);
        if (args.scheme === 'default') {
            rend.resetProp(prop);
        } else {
            const scheme = ctx.svc.createObj(SCALAR_SCHEMES[args.scheme]) as ScalarScheme;
            if (args.scheme === 'occ') scheme.setProp('source', 'occ');
            writeScheme(rend, prop, scheme);
        }
        return ok({ propName: prop });
    });
}

export type ListScalarPaintResult = Result<{ entries: ScalarPaintEntry[] }>;

/** The entries of the renderer's `PaintScalar`; none on the default scheme. */
export function listScalarPaint(ctx: WorkerContext, args: ScalarTargetArgs): ListScalarPaintResult {
    const t = resolveTarget(ctx, args);
    if (!t.ok) return t;
    if (t.className === DEFAULT_CLASS) return ok({ entries: [] });
    if (t.className !== PAINT_CLASS) return fail(NOT_PAINT, 'unsupported');
    const paint = readScheme(t.rend, t.prop) as PaintScalar;
    const entries: ScalarPaintEntry[] = [];
    for (let i = 0; i < paint.size; i++) {
        entries.push({ selStr: paint.getSelAt(i).toString(), value: paint.getValueAt(i) });
    }
    return ok({ entries });
}

export type CheckScalarAtomPropArgs = ScalarTargetArgs & { name: string };

/** Whether any atom of the renderer's molecule has a number in the atom property. */
export function checkScalarAtomProp(ctx: WorkerContext, args: CheckScalarAtomPropArgs): Result<{ found: boolean }> {
    const t = resolveTarget(ctx, args);
    if (!t.ok) return t;
    const mol = asMolCoord(t.rend.getClientObj());
    return ok({ found: mol.hasNumericAtomProp(args.name) });
}

/** One edit of the entry list. Every index is zero-based. */
export type ScalarPaintEdit =
    /** Insert before `idx`; the number of entries appends. */
    | { kind: 'add'; idx: number; selStr: string; value: number }
    | { kind: 'update'; idx: number; selStr: string; value: number }
    /** `toIdx` is the index after the move. */
    | { kind: 'move'; idx: number; toIdx: number }
    | { kind: 'remove'; idxs: number[] };

const EDIT_LABELS = {
    add: 'Add scalar entry',
    update: 'Change scalar entry',
    move: 'Move scalar entry',
    remove: 'Delete scalar entry',
} as const;

export type EditScalarPaintArgs = ScalarTargetArgs & { edit: ScalarPaintEdit };

/**
 * Edit the entries. Adding to a renderer on the default scheme puts a
 * `PaintScalar` on it in the same undo step.
 */
export function editScalarPaint(ctx: WorkerContext, args: EditScalarPaintArgs): Result {
    const { edit, rendId } = args;
    const t = resolveTarget(ctx, args);
    if (!t.ok) return t;
    const { scene, rend, prop, className } = t;
    const isNew = className === DEFAULT_CLASS && edit.kind === 'add';
    if (!isNew && className !== PAINT_CLASS) return fail(NOT_PAINT, 'unsupported');

    const size = isNew ? 0 : (readScheme(rend, prop) as PaintScalar).size;
    const has = (idx: number): boolean => Number.isInteger(idx) && idx >= 0 && idx < size;
    const inRange =
        edit.kind === 'add' ? edit.idx === size || has(edit.idx)
        : edit.kind === 'remove' ? edit.idxs.length > 0 && edit.idxs.every(has)
        : edit.kind === 'move' ? has(edit.idx) && has(edit.toIdx)
        : has(edit.idx);
    if (!inRange) return fail('no entry with that number', 'invalid-args');

    // Checked before the transaction, so that a bad entry changes nothing.
    let sel: MolSelection | null = null;
    if (edit.kind === 'add' || edit.kind === 'update') {
        sel = edit.selStr.trim() === '' ? null : asMolSelectionOrNull(makeSel(ctx, edit.selStr, scene.uid));
        if (!sel) return fail('invalid or empty selection', 'invalid-args');
        if (!Number.isFinite(edit.value) || edit.value < 0) return fail('the value must be 0 or more', 'invalid-args');
    }

    return undoTxnResult(scene, EDIT_LABELS[edit.kind], () => {
        if (isNew) writeScheme(rend, prop, ctx.svc.createObj(PAINT_CLASS) as ScalarScheme);
        // A scheme that comes from a style is shared: the renderer gets its own.
        else if (rend.hasPropDefault(prop)) writeScheme(rend, prop, readScheme(rend, prop));
        const paint = readScheme(rend, prop) as PaintScalar;
        const insert = (idx: number, s: MolSelection, value: number): void => {
            recordOp(ctx, scene.uid, 'add_scalar_paint', { rendId, selection: s.toString(), value, at: idx + 1 }, ['rendId']);
            if (idx >= paint.size) paint.append(s, value);
            else paint.insertBefore(idx, s, value);
        };
        const remove = (idx: number): void => {
            recordOp(ctx, scene.uid, 'remove_scalar_paint', { rendId, number: idx + 1 }, ['rendId']);
            paint.removeAt(idx);
        };
        switch (edit.kind) {
            case 'add':
                insert(edit.idx, sel!, edit.value);
                break;
            case 'update':
                recordOp(ctx, scene.uid, 'set_scalar_paint', { rendId, number: edit.idx + 1, selection: edit.selStr, value: edit.value }, ['rendId']);
                paint.changeAt(edit.idx, sel!, edit.value);
                break;
            case 'move': {
                const moved = paint.getSelAt(edit.idx);
                const value = paint.getValueAt(edit.idx);
                remove(edit.idx);
                insert(edit.toIdx, moved, value);
                break;
            }
            case 'remove':
                // From the last one, so that the numbers of the others hold.
                for (const idx of [...new Set(edit.idxs)].sort((a, b) => b - a)) remove(idx);
                break;
        }
        return ok();
    });
}
