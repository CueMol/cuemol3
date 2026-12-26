/**
 * @file worker/server/services/molops/clipRendererByPlane.ts
 * @description Clip planes of renderers (docs/architecture/renderer-clip-plane.md).
 *
 * `clipRendererByPlane` fixes a plane on the given renderers: either the
 * front slab plane of the view (the plane the surface cutter cuts by,
 * `cutSurfByPlane.ts`) or one given in world coordinates. The renderer keeps
 * its planes in its local coordinates (inside its `xformMat`), so the plane
 * is converted per renderer and then moves with it. `unclipRenderer` removes
 * the planes.
 *
 * The planes live in the renderer's `clip_planes` property, which is all
 * these services write: persistence, undo and redraw ride on the property.
 */

import type { Vector } from '@cuemol/core/src/wrappers/Vector';
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { GUIView } from '@cuemol/core/src/wrappers/GUIView';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getSceneOrNull, getViewOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { undoTxnResult } from '../withUndoTxn';
import { fail, ok, type Result } from '@renderer/worker/shared/result';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import { getSceneTree } from '@renderer/worker/server/services/sceneTree/sceneTree';
import type { SceneTreeNode } from '@renderer/worker/shared/sceneTreeTypes';

export type Vec3 = [number, number, number];

/** A plane: `normal` points into the kept side, `point` lies on the plane. */
export interface ClipPlaneSpec {
    normal: Vec3;
    point: Vec3;
}

export interface ClipRendererByPlaneArgs {
    sceneId: number;
    /** View whose front slab plane is used when `plane` is absent. */
    viewId: number;
    rendIds: number[];
    /** World-coordinate plane; absent = the view's front slab plane. */
    plane?: ClipPlaneSpec;
    /**
     * How the cut is capped: the renderer's `clip_cap_mode` (`off` leaves the
     * cut open). Absent leaves the renderer's mode as it is. The cap of a
     * clip plane does not depend on the scene's slab cap switch.
     */
    cap?: ClipCapChoice;
}

/** `clip_cap_mode` values; a renderer type offers a subset of them. */
export type ClipCapChoice = 'solid' | 'surface' | 'off';

export interface UnclipRendererArgs {
    sceneId: number;
    rendIds: number[];
}

export type ClipRendererResult = Result;

/**
 * Smallest distance kept between the eye and the front slab plane
 * (`GUIView::computeSlabPlanes` clamps the near plane the same way).
 */
const NEAR_MIN = 0.1;

/**
 * The front slab plane of a view, in world coordinates.
 *
 * @param center - View centre.
 * @param toEye - Unit vector from the view centre towards the eye.
 * @param slab - Slab depth.
 * @param distance - Distance of the eye from the view centre.
 * @returns The plane: the point on the eye side of the centre, the normal
 *   pointing away from the eye (the kept side).
 */
export function slabFrontPlane(center: Vec3, toEye: Vec3, slab: number, distance: number): ClipPlaneSpec {
    const d = Math.min(slab / 2.0, distance - NEAR_MIN);
    return {
        normal: [-toEye[0], -toEye[1], -toEye[2]],
        point: [center[0] + toEye[0] * d, center[1] + toEye[1] * d, center[2] + toEye[2] * d],
    };
}

/**
 * Convert a world-coordinate plane into the local coordinates of a renderer.
 *
 * @param m - The renderer's `xformMat` (local -> world), row-major 3x4:
 *   `m[r][c]`, column 3 the translation.
 * @param plane - Plane in world coordinates.
 * @returns The same plane in local coordinates (normal of unit length), or
 *   null when the matrix cannot be inverted.
 */
export function planeToLocal(m: number[][], plane: ClipPlaneSpec): ClipPlaneSpec | null {
    const [a, b, c] = [m[0][0], m[0][1], m[0][2]];
    const [d, e, f] = [m[1][0], m[1][1], m[1][2]];
    const [g, h, i] = [m[2][0], m[2][1], m[2][2]];
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (!Number.isFinite(det) || Math.abs(det) < 1.0e-12) return null;

    // point: R^-1 (p - t)
    const px = plane.point[0] - m[0][3];
    const py = plane.point[1] - m[1][3];
    const pz = plane.point[2] - m[2][3];
    const point: Vec3 = [
        ((e * i - f * h) * px + (c * h - b * i) * py + (b * f - c * e) * pz) / det,
        ((f * g - d * i) * px + (a * i - c * g) * py + (c * d - a * f) * pz) / det,
        ((d * h - e * g) * px + (b * g - a * h) * py + (a * e - b * d) * pz) / det,
    ];

    // normal: R^T n (the inverse transpose of R^-1)
    const [nx, ny, nz] = plane.normal;
    const lx = a * nx + d * ny + g * nz;
    const ly = b * nx + e * ny + h * nz;
    const lz = c * nx + f * ny + i * nz;
    const len = Math.hypot(lx, ly, lz);
    if (!(len > 1.0e-12)) return null;
    return { normal: [lx / len, ly / len, lz / len], point };
}

/** The `clip_planes` property value of one plane. */
export function clipPlanesValue(plane: ClipPlaneSpec): string {
    return [...plane.normal, ...plane.point].map((v) => Number(v.toPrecision(10)).toString()).join(' ');
}

interface MatrixLike { getAt: (i: number, j: number) => number }
interface VectorLike { x: number; y: number; z: number }

function vec3Of(v: VectorLike): Vec3 {
    return [v.x, v.y, v.z];
}

/** The front slab plane of `view` in world coordinates. */
function viewSlabPlane(ctx: WorkerContext, view: GUIView): ClipPlaneSpec {
    const v = view as unknown as {
        slab: number;
        distance: number;
        center: VectorLike;
        rotation: { conjugate: () => { toMatrix: () => { mulvec: (v: Vector) => Vector } } };
    };
    // +Z of the view, in world coordinates, points from the centre to the eye.
    const z = ctx.svc.createObj('Vector') as Vector;
    (z as unknown as { set4: (a: number, b: number, c: number, d: number) => void }).set4(0, 0, 1, 0);
    const toEye = v.rotation.conjugate().toMatrix().mulvec(z) as unknown as VectorLike;
    return slabFrontPlane(vec3Of(v.center), vec3Of(toEye), v.slab, v.distance);
}

/** A renderer's `xformMat` as `m[r][c]` (3 rows, 4 columns). */
function xformRows(rend: Renderer): number[][] {
    const mat = (rend as unknown as { xformMat: MatrixLike }).xformMat;
    const rows: number[][] = [];
    for (let r = 1; r <= 3; r++) {
        rows.push([mat.getAt(r, 1), mat.getAt(r, 2), mat.getAt(r, 3), mat.getAt(r, 4)]);
    }
    return rows;
}

export function clipRendererByPlane(
    ctx: WorkerContext,
    args: ClipRendererByPlaneArgs,
): ClipRendererResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    if (args.rendIds.length === 0) return fail('no renderer given', 'invalid-args');

    let plane = args.plane;
    if (!plane) {
        const view = getViewOrNull(ctx, args.viewId) as GUIView | null;
        if (!view) return fail('view not found', 'not-found');
        plane = viewSlabPlane(ctx, view);
    }
    const world = plane;

    return undoTxnResult(scene, 'Clip renderer by plane', () => {
        for (const id of args.rendIds) {
            const rend = scene.getRenderer(id) as Renderer | null;
            if (!rend) return fail(`renderer ${id} not found`, 'not-found');
            const local = planeToLocal(xformRows(rend), world);
            if (!local) return fail(`the transform of renderer ${id} cannot be inverted`, 'invalid-args');
            // Recorded with the world plane, so a replay does not depend on
            // the view it runs in.
            recordOp(ctx, scene.uid, 'clip_renderer',
                { rendId: id, normal: world.normal, point: world.point, cap: args.cap ?? null }, ['rendId']);
            if (args.cap !== undefined) {
                // An enum property takes its string id. A renderer type that
                // cannot cap, or lacks this mode, refuses the write.
                try {
                    rend.setProp('clip_cap_mode', args.cap);
                } catch {
                    return fail(`renderer ${id} has no clip cap mode "${args.cap}"`, 'unsupported');
                }
            }
            rend.setProp('clip_planes', clipPlanesValue(local));
        }
        return ok();
    });
}

export function unclipRenderer(ctx: WorkerContext, args: UnclipRendererArgs): ClipRendererResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');

    return undoTxnResult(scene, 'Remove clip plane', () => {
        for (const id of args.rendIds) {
            const rend = scene.getRenderer(id) as Renderer | null;
            if (!rend) return fail(`renderer ${id} not found`, 'not-found');
            recordOp(ctx, scene.uid, 'remove_clip_plane', { rendId: id }, ['rendId']);
            // Back to the default, so the scene file does not keep an empty value.
            rend.resetProp('clip_planes');
        }
        return ok();
    });
}

export interface ListClipTargetsArgs {
    sceneId: number;
}

/** A renderer or renderer group the clip dialog can act on. */
export interface ClipTargetEntry {
    /** Uid of the renderer or group. */
    id: number;
    name: string;
    /** Renderer type name (`cartoon`, `dsurface`, ...; `*group` for a group). */
    typeName: string;
    isGroup: boolean;
    objId: number;
    objName: string;
    /** The renderers a clip applies to: the renderer itself, or a group's members. */
    rendIds: number[];
    /** One of `rendIds` has a clip plane. */
    clipped: boolean;
}

export type ListClipTargetsResult = Result<{ targets: ClipTargetEntry[] }>;

/**
 * The renderers and renderer groups of a scene, for the clip dialog: what a
 * clip on each applies to, and whether it is clipped now.
 *
 * Helper renderers (type names starting with `*`, such as the selection
 * marker) are left out; a group is listed with its members.
 */
export function listClipTargets(ctx: WorkerContext, args: ListClipTargetsArgs): ListClipTargetsResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const read = getSceneTree(ctx, { sceneId: args.sceneId });
    if (!read.ok || !read.tree) return ok({ targets: [] });
    const { tree } = read;

    const isClipped = (id: number): boolean => {
        const rend = scene.getRenderer(id) as Renderer | null;
        if (!rend) return false;
        try {
            return String(rend.getProp('clip_planes') ?? '') !== '';
        } catch {
            return false;
        }
    };
    const isHelper = (n: SceneTreeNode): boolean => n.type === 'renderer' && n.className.startsWith('*');
    const members = (n: SceneTreeNode): number[] =>
        n.type === 'rendGroup'
            ? n.children.flatMap(members)
            : (isHelper(n) ? [] : [n.id]);

    const targets: ClipTargetEntry[] = [];
    for (const obj of tree.children) {
        const walk = (n: SceneTreeNode): void => {
            if (isHelper(n)) return;
            const rendIds = members(n);
            if (rendIds.length > 0) {
                targets.push({
                    id: n.id,
                    name: n.name,
                    typeName: n.className,
                    isGroup: n.type === 'rendGroup',
                    objId: obj.id,
                    objName: obj.name,
                    rendIds,
                    clipped: rendIds.some(isClipped),
                });
            }
            if (n.type === 'rendGroup') n.children.forEach(walk);
        };
        obj.children.forEach(walk);
    }
    return ok({ targets });
}
