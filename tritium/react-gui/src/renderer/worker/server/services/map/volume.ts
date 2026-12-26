/**
 * @file worker/server/services/map/volume.ts
 * @description The Density map pane's ChimeraX-style map checks: the level
 * that encloses a volume (`volume encloseVolume`; the volume may come from the
 * scene's models), and showing the whole map (Volume Viewer "Show Full
 * Region").
 *
 * Volumes are counted in grid points over the whole map
 * (`DensityMap::getLevelForEnclosedVolume`, ChimeraX `fastEncloseVolume`).
 * A model's volume is its heavy atoms (waters left out) times
 * `A3_PER_HEAVY_ATOM`, close to the protein's van der Waals volume.
 */
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { View } from '@cuemol/core/src/wrappers/View';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getSceneOrNull, getViewSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { getSelHitCount } from '@renderer/worker/server/services/select/getSelHitCount';
import { objectNodes } from '@renderer/worker/server/catalog/refs';
import { undoTxnResult } from '../withUndoTxn';
import { recordOp, recordPropWrite } from '@renderer/worker/server/actions/serviceOps';
import { ok, fail, failFrom } from '@renderer/worker/shared/result';
import { A3_PER_HEAVY_ATOM } from '@renderer/worker/shared/mapVolume';
import type {
    GetSceneModelVolumeArgs,
    GetSceneModelVolumeResult,
    SetMapLevelByVolumeArgs,
    SetMapLevelByVolumeResult,
    ShowFullMapRegionArgs,
    ShowFullMapRegionResult,
} from './types';

/** The atoms a model's volume counts: heavy atoms, waters left out. */
const MODEL_ATOMS = '(!(elem H)) & (!(resn HOH,WAT,DOD))';

type VolumeMap = {
    getLevelForEnclosedVolume?: (v: number) => number;
};

/** Every molecule in the scene, counted together: their heavy atoms and the volume they take up. */
export function getSceneModelVolume(ctx: WorkerContext, args: GetSceneModelVolumeArgs): GetSceneModelVolumeResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    let atoms = 0;
    const names: string[] = [];
    for (const obj of objectNodes(ctx, args.sceneId)) {
        if (obj.className !== 'MolCoord') continue;
        const n = getSelHitCount(ctx, { sceneId: args.sceneId, molId: obj.id, selStr: MODEL_ATOMS }).count;
        if (!n) continue;
        atoms += n;
        names.push(obj.name);
    }
    return ok({ atoms, volume: atoms * A3_PER_HEAVY_ATOM, names });
}

/**
 * Set a map renderer's level to the one that encloses `volume` (A^3), as one
 * undo step recorded as the `level` write it is.
 */
export function setMapLevelByVolume(ctx: WorkerContext, args: SetMapLevelByVolumeArgs): SetMapLevelByVolumeResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as Renderer | null;
    if (!rend) return fail('renderer not found', 'not-found');
    if (!(Number.isFinite(args.volume) && args.volume > 0)) return fail('the volume must be greater than 0', 'invalid-args');
    let level: number;
    try {
        const map = (rend as unknown as { getClientObj: () => VolumeMap | null }).getClientObj();
        if (!map || typeof map.getLevelForEnclosedVolume !== 'function') return fail('this map cannot find a level for a volume', 'unsupported');
        level = map.getLevelForEnclosedVolume(args.volume);
    } catch (e) {
        return failFrom(e);
    }
    if (!Number.isFinite(level)) return fail('no level encloses that volume', 'native');
    return undoTxnResult(scene as Scene, 'Set map level by volume', () => {
        recordPropWrite(ctx, scene.uid, { nodeType: 'renderer', nodeId: args.rendId, propName: 'level', op: 'set', value: level });
        rend.setProp('level', level);
        return ok({ level });
    });
}

/**
 * Show the whole map: draw the full region, drop any zone (the molecule
 * boundary), and fit the view to the map's whole data block -- not to the
 * drawn contour as Focus does, so the box stays in view whatever the level.
 * The view move is not part of the undo step (camera moves never are).
 */
export function showFullMapRegion(ctx: WorkerContext, args: ShowFullMapRegionArgs): ShowFullMapRegionResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = scene.getRenderer(args.rendId) as Renderer | null;
    if (!rend) return fail('renderer not found', 'not-found');
    const res = undoTxnResult(scene as Scene, 'Show the whole map', () => {
        rend.setProp('region_mode', 'full');
        rend.setProp('bndry_molname', '');
        recordOp(ctx, args.sceneId, 'show_full_map', { rendId: args.rendId }, ['rendId']);
        return ok();
    });
    if (!res.ok) return res;
    const vs = args.viewId === undefined ? null : getViewSceneOrNull(ctx, args.viewId);
    if (vs) {
        try {
            const map = (rend as unknown as { getClientObj: () => { fitView?: (v: View, dummy: boolean) => void } | null }).getClientObj();
            map?.fitView?.(vs.view as View, false);
        } catch {
            // the region is shown; only the view could not follow
        }
    }
    return ok();
}
