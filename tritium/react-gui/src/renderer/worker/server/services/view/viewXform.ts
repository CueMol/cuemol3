/**
 * @file worker/server/services/viewXform.service.ts
 * @description Read/write of the active view's camera transform: zoom, slab,
 * view distance, view center, and incremental rotation. Backs the View pane
 * (`ViewPane`, UXP `panel.fakedial`).
 *
 * Runs in the Web Worker thread; wrappers are synchronous (no await).
 *
 * Like `viewProjection.service`, the transform setters are NOT wrapped in an
 * undo transaction: camera manipulation is transient view state (the same as
 * mouse navigation) and is intentionally not pushed onto the undo stack.
 * Rotation is applied relatively via `view.rotateView` (degrees); there is no
 * absolute rotation scalar -- see ADR-0025.
 */
import { fail, type Result } from '@renderer/worker/shared/result';
import type { GUIView } from '@cuemol/core/src/wrappers/GUIView';
import type { Vector } from '@cuemol/core/src/wrappers/Vector';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { settleViewAnim } from './viewAnim';

/**
 * Transform-related `qsys::View` props this service touches. The generated
 * `GUIView` wrapper type does not surface these base-class props, so they are
 * reached through a narrow structural type (they exist at runtime).
 */
interface ViewXformAccess {
    zoom: number;
    slab: number;
    distance: number;
    center: Vector;
    rotateView(rotX: number, rotY: number, rotZ: number): void;
    /** Camera-relative pan, committing a normal (non-drag) property event. */
    translateView(x: number, y: number, z: number): void;
    /** Camera-relative pan, firing a transient drag event (mid-drag frames). */
    translateViewDrag(x: number, y: number, z: number): void;
    /** Absolute camera rotation. */
    setRotQuat(q: unknown): void;
}

export interface GetViewXformArgs {
    viewId: number;
}

export type ViewXformResult = Result<{
    zoom: number;
    slab: number;
    distance: number;
    centerX: number;
    centerY: number;
    centerZ: number;
}>;

export interface SetViewXformArgs {
    viewId: number;
    /** Absolute zoom (clamped to >= ZOOM_MIN). */
    zoom?: number;
    /** Absolute slab depth (clamped to >= 0). */
    slab?: number;
    /** Absolute view distance (clamped to >= 0). */
    distance?: number;
    /** Absolute world-space view center. */
    center?: { x: number; y: number; z: number };
    /** Absolute camera rotation, as a quaternion (a the scalar part). */
    rotation?: { a: number; x: number; y: number; z: number };
}

export type SetViewXformResult = Result;

export interface NudgeViewXformArgs {
    viewId: number;
    /** Amount to add to the zoom the view has now. */
    zoom?: number;
    /** Amount to add to the slab depth the view has now. */
    slab?: number;
    /** Amount to add to the view distance the view has now. */
    distance?: number;
}

export type NudgeViewXformResult = Result<{
    /** The values the view holds after the write (limits applied). */
    zoom: number;
    slab: number;
    distance: number;
}>;

export interface RotateViewArgs {
    viewId: number;
    rotX: number;
    rotY: number;
    rotZ: number;
}

export type RotateViewResult = Result;

export interface TranslateViewArgs {
    viewId: number;
    /** Camera-relative pan deltas (screen-space units, as the UXP wheel passes). */
    dx: number;
    dy: number;
    dz: number;
    /**
     * Mid-drag frame: use the drag variant (transient event). On the final
     * commit pass `false` for a normal property-change event. Defaults true.
     */
    dragging?: boolean;
}

export type TranslateViewResult = Result<{
    /** Resulting absolute world-space view center after the pan (live display). */
    centerX: number;
    centerY: number;
    centerZ: number;
}>;

/** Minimum allowed zoom (matches the UXP fakedial-panel lower bound). */
const ZOOM_MIN = 0.01;

function getViewAccess(ctx: WorkerContext, viewId: number): ViewXformAccess | null {
    const view = ctx.sceMgr.getView(viewId) as GUIView | null;
    if (!view) return null;
    return view as unknown as ViewXformAccess;
}

/**
 * The view for an immediate write: a running GUI transition is jumped to its
 * target first, so the write lands on the target and is not overwritten by
 * the next animation frame. Not for reads: `getViewXform` is refetched on
 * every view event and would cut each transition short.
 */
function getViewForWrite(ctx: WorkerContext, viewId: number): ViewXformAccess | null {
    const view = ctx.sceMgr.getView(viewId) as GUIView | null;
    if (!view) return null;
    settleViewAnim(view);
    return view as unknown as ViewXformAccess;
}

export function getViewXform(ctx: WorkerContext, args: GetViewXformArgs): ViewXformResult {
    const view = getViewAccess(ctx, args.viewId);
    if (!view) return fail('view not found', 'not-found');
    const center = view.center;
    return {
        ok: true,
        zoom: view.zoom,
        slab: view.slab,
        distance: view.distance,
        centerX: center.x,
        centerY: center.y,
        centerZ: center.z,
    };
}

export function setViewXform(ctx: WorkerContext, args: SetViewXformArgs): SetViewXformResult {
    const view = getViewForWrite(ctx, args.viewId);
    if (!view) return fail('view not found', 'not-found');
    if (args.rotation !== undefined) {
        const q = ctx.svc.createObj('Quat') as unknown as { a: number; x: number; y: number; z: number };
        q.a = args.rotation.a;
        q.x = args.rotation.x;
        q.y = args.rotation.y;
        q.z = args.rotation.z;
        view.setRotQuat(q);
    }
    if (args.center !== undefined) {
        const vec = ctx.svc.createObj('Vector') as unknown as { x: number; y: number; z: number };
        vec.x = args.center.x;
        vec.y = args.center.y;
        vec.z = args.center.z;
        view.center = vec as unknown as Vector;
    }
    if (args.distance !== undefined) view.distance = Math.max(0, args.distance);
    if (args.slab !== undefined) view.slab = Math.max(0, args.slab);
    if (args.zoom !== undefined) view.zoom = Math.max(ZOOM_MIN, args.zoom);
    return { ok: true };
}

/**
 * Add to the zoom / slab / distance the view holds now, and return what it
 * holds afterwards (UXP fakedial wheel parity: each step starts from the real
 * value, so a limit is felt at once and nothing piles up past it). The upper
 * limits are the camera's own; the UXP panel's caps (zoom 1000, slab 1000) are
 * not carried over, they cut off large structures.
 */
export function nudgeViewXform(ctx: WorkerContext, args: NudgeViewXformArgs): NudgeViewXformResult {
    const view = getViewForWrite(ctx, args.viewId);
    if (!view) return fail('view not found', 'not-found');
    if (args.distance) view.distance = Math.max(0, view.distance + args.distance);
    if (args.slab) view.slab = Math.max(0, view.slab + args.slab);
    if (args.zoom) view.zoom = Math.max(ZOOM_MIN, view.zoom + args.zoom);
    return { ok: true, zoom: view.zoom, slab: view.slab, distance: view.distance };
}

/** The uid of the scene a view shows, for the action log; null if unreadable. */
function sceneIdOfView(view: unknown): number | null {
    try {
        const scene = (view as { getScene?: () => { uid: number } | null }).getScene?.();
        return scene ? scene.uid : null;
    } catch {
        return null;
    }
}

export function rotateView(ctx: WorkerContext, args: RotateViewArgs): RotateViewResult {
    const view = getViewForWrite(ctx, args.viewId);
    if (!view) return fail('view not found', 'not-found');
    view.rotateView(args.rotX, args.rotY, args.rotZ);
    const sceneId = sceneIdOfView(view);
    if (sceneId !== null) {
        for (const [axis, angle] of [['x', args.rotX], ['y', args.rotY], ['z', args.rotZ]] as const) {
            if (angle !== 0) recordOp(ctx, sceneId, 'rotate_view', { axis, angle });
        }
    }
    return { ok: true };
}

/**
 * Camera-relative pan of the view center (UXP fakedial `translateView` parity).
 * The deltas are screen-space pan units that `qsys::View::convXYTrans` scales by
 * `zoom / height` and rotates into world space, so a single-axis pan moves all
 * three world-center components -- the resulting absolute center is returned so
 * the caller can keep its (x, y, z) fields in sync.
 */
export function translateView(ctx: WorkerContext, args: TranslateViewArgs): TranslateViewResult {
    const view = getViewForWrite(ctx, args.viewId);
    if (!view) return fail('view not found', 'not-found');
    if (args.dragging ?? true) view.translateViewDrag(args.dx, args.dy, args.dz);
    else view.translateView(args.dx, args.dy, args.dz);
    const sceneId = sceneIdOfView(view);
    if (sceneId !== null) recordOp(ctx, sceneId, 'pan_view', { dx: args.dx, dy: args.dy, dz: args.dz });
    const center = view.center;
    return { ok: true, centerX: center.x, centerY: center.y, centerZ: center.z };
}
