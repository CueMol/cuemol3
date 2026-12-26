/**
 * @file worker/server/services/map/state.ts
 * @description One map renderer, as the panel row shows it.
 *
 * Reads are defensive: a property a particular map renderer type does not
 * have throws on access rather than returning undefined, and the panel shows
 * one row shape for all of them.
 */
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { AbstractColor } from '@cuemol/core/src/wrappers/AbstractColor';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { parseGenericProps } from '@renderer/worker/server/services/helpers/parseGenericProps';
import type {
    GetMapRendererStateArgs,
    GetMapRendererStateResult,
    MapRendererState,
} from './types';
export function safeRead<T>(fn: () => T, fallback: T): T {
    try {
        return fn();
    } catch {
        return fallback;
    }
}

export function getMapRendererState(
    ctx: WorkerContext,
    args: GetMapRendererStateArgs,
): GetMapRendererStateResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return { state: null };
    const rend = scene.getRenderer(args.rendId) as Renderer | null;
    if (!rend) return { state: null };

    const r = rend as unknown as {
        alpha: number;
        color: AbstractColor;
        colormode: string;
        extent: number;
        siglevel: number;
        level: number;
        use_abslevel: boolean;
        maxLevel: number;
        minLevel: number;
        siglevel_effective: number;
        ui_level_min: number;
        ui_level_max: number;
        ui_abslevel_min: number;
        ui_abslevel_max: number;
        maxExtent: number;
        region_mode_resolved: string;
        dust_size: number;
        dust_metric: string;
        bndry_molname: string;
        bndry_sel: { toString: () => string } | null;
        bndry_rng: number;
        colormol_range: number;
        target: string;
        getClientObj: () => {
            den_sigma: number;
            map_type_resolved?: string;
            getEnclosedVolumeAtLevel?: (level: number) => number;
        } | null;
    };

    const denSigma = safeRead(() => {
        const obj = r.getClientObj();
        const v = obj ? obj.den_sigma : 1;
        return Number.isFinite(v) && v > 0 ? v : 1;
    }, 1);

    const regionResolved = safeRead(() => {
        const v = r.region_mode_resolved as unknown;
        return typeof v === 'string' ? v : '';
    }, '');

    const mapType = safeRead(() => {
        const obj = r.getClientObj();
        const v = obj ? (obj.map_type_resolved as unknown) : '';
        return typeof v === 'string' ? v : '';
    }, '');

    const color = safeRead(() => {
        const c = r.color;
        return c ? c.toString() : '';
    }, '');

    const defaults = readDefaultFlags(rend);

    // gpu_mapmesh has no dust props and throws on access.
    const dust = safeRead<MapRendererState['dust']>(() => {
        const size = r.dust_size as unknown;
        const metric = r.dust_metric as unknown;
        if (typeof size !== 'number' || typeof metric !== 'string') return null;
        return { size, metric };
    }, null);

    const enclosedVolume = safeRead<number | null>(() => {
        const obj = r.getClientObj();
        if (!obj || typeof obj.getEnclosedVolumeAtLevel !== 'function') return null;
        const v = obj.getEnclosedVolumeAtLevel(r.level);
        return Number.isFinite(v) ? v : null;
    }, null);

    const zone = safeRead<MapRendererState['zone']>(() => {
        const molName = r.bndry_molname as unknown;
        const range = r.bndry_rng as unknown;
        if (typeof molName !== 'string' || typeof range !== 'number') return null;
        const sel = r.bndry_sel;
        const rangeIsDefault = safeRead(() => parseGenericProps(JSON.parse(rend.getPropsJSON()))
            .find((e) => e.key === 'bndry_rng')?.isdefault ?? false, false);
        return { molName, selection: sel ? sel.toString() : '', range, rangeIsDefault };
    }, null);

    // Only the isosurface colours by atoms (contour and gpu renderers have no colormol_range).
    const colorZone = safeRead<MapRendererState['colorZone']>(() => {
        const range = r.colormol_range as unknown;
        if (typeof range !== 'number') return null;
        const molName = r.target as unknown;
        return {
            on: (r.colormode as unknown) === 'molecule',
            molName: typeof molName === 'string' ? molName : '',
            range,
        };
    }, null);

    return {
        state: {
            alpha: safeRead(() => r.alpha, 1),
            color,
            colormode: safeRead(() => {
                const v = r.colormode as unknown;
                return typeof v === 'string' ? v : '';
            }, ''),
            extent: safeRead(() => r.extent, 0),
            // As drawn: a default top percent on a cryo-EM map is capped at
            // the UI range, and the field shows that value.
            siglevel: safeRead(() => num(r.siglevel_effective, r.siglevel), 0),
            useAbsLevel: safeRead(() => r.use_abslevel, false),
            level: safeRead(() => r.level, 0),
            levelUnit: mapType === 'em' ? 'percent' : 'sigma',
            maxLevel: safeRead(() => r.maxLevel, 10),
            minLevel: safeRead(() => r.minLevel, -10),
            uiLevelRange: [safeRead(() => num(r.ui_level_min, NaN), NaN), safeRead(() => num(r.ui_level_max, NaN), NaN)],
            uiAbsLevelRange: [safeRead(() => num(r.ui_abslevel_min, NaN), NaN), safeRead(() => num(r.ui_abslevel_max, NaN), NaN)],
            maxExtent: safeRead(() => r.maxExtent, 100),
            denSigma,
            regionResolved,
            mapType,
            dust,
            enclosedVolume,
            zone,
            colorZone,
            defaults,
        },
    };
}

/** `v` when the renderer has it (a number), else `fallback` (an older addon). */
function num(v: unknown, fallback: number): number {
    return typeof v === 'number' ? v : fallback;
}

/**
 * Read the default flags for the realtime-drag props (`alpha` / `siglevel` /
 * `extent`) from the renderer's `getPropsJSON()` dump. The native addon does
 * not expose `isPropDefault` directly, so the generic-inspector parse path is
 * reused. Props without a default flag (or on parse failure) report `false`,
 * which falls the restore back to a plain value write.
 */
export function readDefaultFlags(rend: Renderer): MapRendererState['defaults'] {
    const fallback = { alpha: false, siglevel: false, extent: false, dust_size: false };
    return safeRead(() => {
        const entries = parseGenericProps(JSON.parse(rend.getPropsJSON()));
        const isDefaultOf = (name: keyof MapRendererState['defaults']) =>
            entries.find((e) => e.key === name)?.isdefault ?? false;
        return {
            alpha: isDefaultOf('alpha'),
            siglevel: isDefaultOf('siglevel'),
            extent: isDefaultOf('extent'),
            dust_size: isDefaultOf('dust_size'),
        };
    }, fallback);
}
