/**
 * @file worker/server/services/map/props.ts
 * @description Writing a map renderer's settings.
 *
 * `redrawMapCenter` is here rather than in the panel because it is the same
 * edit seen from the other side: the displayed region follows the view, so
 * moving the camera has to move the map's centre for the contour to stay
 * where the user is looking.
 */
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { GUIView } from '@cuemol/core/src/wrappers/GUIView';
import type { Vector } from '@cuemol/core/src/wrappers/Vector';
import type { AbstractColor } from '@cuemol/core/src/wrappers/AbstractColor';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getSceneOrNull, getViewSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { undoTxnResult } from '../withUndoTxn';
import { refuseGuiEdit } from '@renderer/worker/server/actions/guiEdit';
import { recordOp, recordPropWrite } from '@renderer/worker/server/actions/serviceOps';
import { ok, fail, failFrom, type Result } from '@renderer/worker/shared/result';
import { withViewAnim } from '@renderer/worker/server/services/view/viewAnim';
import { makeColor } from '@renderer/worker/server/services/helpers/makeColor';
import { safeRead } from './state';
import type {
    RedrawMapCenterArgs,
    SetMapLevelByVolumeArgs,
    SetMapRendererPropArgs,
    SetMapRendererPropResult,
    ShowFullMapRegionArgs,
} from './types';
export function setMapRendererProp(
    ctx: WorkerContext,
    args: SetMapRendererPropArgs,
): SetMapRendererPropResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as Renderer | null;
    if (!rend) return fail('renderer not found', 'not-found');

    // `level` is the absolute-unit view of `siglevel` (nopersist, no default
    // of its own): the default flag that a restore has to put back is
    // siglevel's.
    const flagProp = args.propName === 'level' ? 'siglevel' : args.propName;

    // Live preview during a drag: numeric write without an undo txn (the view
    // still redraws via the prop-change event). `color` never previews.
    if (args.mode === 'preview' && args.propName !== 'color') {
        const refused = refuseGuiEdit(scene);
        if (refused) return refused;
        try {
            rend.setProp(args.propName, args.value);
        } catch (e) {
            return failFrom(e);
        }
        return ok();
    }

    // Drag cancelled: restore the pre-drag snapshot, txn-free. `resetProp`
    // reverts the default flag + value when the prop was default before the
    // drag, undoing the one-way flag flip a preview frame leaves behind.
    if (args.mode === 'abort' && args.propName !== 'color') {
        try {
            if (args.originalWasDefault) rend.resetProp(flagProp);
            else rend.setProp(args.propName, args.value);
        } catch (e) {
            return failFrom(e);
        }
        return ok();
    }

    // Realtime commit: restore the pre-drag state first (txn-free, not
    // recorded) so the single undo step is `originalValue -> value`. When the
    // prop was default, restore via `resetProp` (flag + value) so the in-txn
    // `setProp` re-trips the default -> non-default transition and undo reverts
    // the default state too.
    if (args.originalValue !== undefined && args.propName !== 'color') {
        try {
            if (args.originalWasDefault) rend.resetProp(flagProp);
            else rend.setProp(args.propName, args.originalValue);
        } catch (e) {
            return failFrom(e);
        }
    }
    // The in-txn write is a void mutation: a throw rolls back (no commit).
    return undoTxnResult(scene as Scene, 'Change map renderer prop', () => {
        recordPropWrite(ctx, scene.uid, { nodeType: 'renderer', nodeId: args.rendId, propName: args.propName, op: 'set', value: args.value });
        if (args.propName === 'color') {
            // Use the typed property setter (same path as
            // `setRendererDefaultColor`): the wrapper layer
            // unwraps the AbstractColor for the C++ side, which is
            // what triggers the renderer's PROPCHG -> redraw path.
            const color = makeColor(ctx, String(args.value), scene.uid);
            (rend as unknown as { color: AbstractColor }).color = color;
        } else {
            rend.setProp(args.propName, args.value);
        }
        return ok();
    });
}

/**
 * Set the level to the one that encloses a volume: the `level` write a typed
 * level makes, with the value found from the map's distribution.
 */
export function setMapLevelByVolume(
    ctx: WorkerContext,
    args: SetMapLevelByVolumeArgs,
): SetMapRendererPropResult {
    const rend = getSceneOrNull(ctx, args.sceneId)?.getRenderer(args.rendId) as Renderer | null | undefined;
    if (!rend) return fail('renderer not found', 'not-found');
    if (!(args.volume > 0)) return fail('the volume must be greater than 0', 'invalid-args');
    let level: number;
    try {
        const map = rend.getClientObj() as unknown as { getLevelForEnclosedVolume: (volume: number) => number };
        level = map.getLevelForEnclosedVolume(args.volume);
    } catch (e) {
        return failFrom(e);
    }
    return setMapRendererProp(ctx, { sceneId: args.sceneId, rendId: args.rendId, propName: 'level', value: level });
}

/**
 * Show the whole map (ChimeraX "Show Full Region"): draw the full region, drop
 * the limit to nearby atoms, and fit the view to the map's whole data block --
 * not to the drawn contour as Focus does, so the frame is the same whatever
 * the level. The two settings are one undo step, and none when the map is
 * already shown that way; the view move is never part of it.
 */
export function showFullMapRegion(ctx: WorkerContext, args: ShowFullMapRegionArgs): Result {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as Renderer | null;
    if (!rend) return fail('renderer not found', 'not-found');
    const vs = getViewSceneOrNull(ctx, args.viewId);
    if (!vs) return fail('view not found', 'not-found');

    const record = () => recordOp(ctx, args.sceneId, 'show_full_map', { rendId: args.rendId }, ['rendId']);
    const r = rend as unknown as { region_mode_resolved: string; bndry_molname: string };
    if (safeRead(() => r.region_mode_resolved, '') === 'full' && safeRead(() => r.bndry_molname, '') === '') {
        record();
    } else {
        const res = undoTxnResult(scene as Scene, 'Show the whole map', () => {
            rend.setProp('region_mode', 'full');
            rend.setProp('bndry_molname', '');
            record();
            return ok();
        });
        if (!res.ok) return res;
    }
    try {
        const view = vs.view as GUIView;
        const map = rend.getClientObj() as unknown as { fitView: (view: GUIView, dummy: boolean) => void };
        withViewAnim(ctx, view, args.animate, () => map.fitView(view, false));
    } catch (e) {
        return failFrom(e);
    }
    return ok();
}

export type RedrawMapCenterResult = Result<{
    /** True iff a center change was actually applied (false on small-movement guard). */
    moved: boolean;
}>;

/**
 * Set the map renderer's `center` to the current view center, unless
 * the new center is within 0.1 A of the existing one (UXP small-movement
 * guard from `denmap.onRedraw`).
 */
export function redrawMapCenter(
    ctx: WorkerContext,
    args: RedrawMapCenterArgs,
): RedrawMapCenterResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as Renderer | null;
    if (!rend) return fail('renderer not found', 'not-found');

    const vs = getViewSceneOrNull(ctx, args.viewId);
    if (!vs) return fail('view not found', 'not-found');

    let viewCenter: Vector | null = null;
    try {
        viewCenter = vs.view.getViewCenter() as Vector;
    } catch {
        return fail('view center unavailable', 'native');
    }
    if (!viewCenter) return fail('view center unavailable', 'native');

    const r = rend as unknown as { center: Vector };
    const distance = safeRead<number>(() => {
        const cur = r.center;
        return cur.sub(viewCenter as Vector).length();
    }, Number.POSITIVE_INFINITY);
    if (distance < 0.1) {
        return ok({ moved: false });
    }

    // Center assignment is a void mutation: a throw rolls back (no commit),
    // so `moved: true` only ever reports a committed center.
    return undoTxnResult(scene as Scene, 'Change map renderer center', () => {
        // Typed setter: pass the wrapper itself (wrapper layer
        // unwraps for the C++ side and fires the PROPCHG that
        // triggers map redraw).
        r.center = viewCenter as Vector;
        // The centre is the view's, as the op takes it when it runs again.
        recordOp(ctx, args.sceneId, 'recenter_map', { rendId: args.rendId }, ['rendId']);
        return ok({ moved: true });
    });
}
