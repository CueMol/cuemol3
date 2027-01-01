/**
 * @file worker/server/services/map/types.ts
 * @description Shapes for the density-map panel calls, and which renderer
 * types count as map renderers.
 */
import { type Result } from '@renderer/worker/shared/result';
import type { MultiGradMapStats } from '@renderer/worker/server/services/coloring/types';
/** Renderer type names the panel exposes (UXP ObjMenuList filter). */
export const MAP_RENDERER_TYPES = new Set<string>([
    'contour',
    'isosurf',
    'gpu_mapmesh',
    'gpu_mapvol',
]);

// --- listMapRenderers ---

export interface ListMapRenderersArgs {
    sceneId: number;
}

export interface MapRendererEntry {
    /** C++ uid of the renderer. */
    rendId: number;
    /** Renderer name (e.g. "isosurf1"); may be empty. */
    rendName: string;
    /** Renderer type name (one of the MAP_RENDERER_TYPES). */
    type: string;
    /** Parent object uid (for the Cell button + display label). */
    objId: number;
    /** Parent object name (for the display label). */
    objName: string;
}

export interface ListMapRenderersResult {
    items: MapRendererEntry[];
}

export interface GetMapRendererStateArgs {
    sceneId: number;
    rendId: number;
}

/**
 * Snapshot of the props the panel drives. `siglevel` is in the map's native
 * unit (`levelUnit`), `level` is the same contour in absolute density units;
 * `maxLevel` / `minLevel` are the density range in sigma multiples, so times
 * `denSigma` they bound the absolute-mode slider.
 */
export interface MapRendererState {
    alpha: number;
    /** Stringified `rend.color`. Empty string when unreadable. */
    color: string;
    /**
     * Renderer colormode as a string (e.g. "solid", "multigrad"; enum
     * props are strings at runtime). Drives the pane's Solid /
     * Multi-gradient radio pair and the inline gradient editor.
     */
    colormode: string;
    extent: number;
    siglevel: number;
    useAbsLevel: boolean;
    /**
     * The contour level in absolute density units (`rend.level`, the view of
     * `siglevel` resolved through the map kind). The absolute-mode slider
     * shows and writes this.
     */
    level: number;
    /**
     * Native unit of `siglevel`: sigma multiples on a crystallographic map,
     * top percent of grid points on a cryo-EM map.
     */
    levelUnit: 'sigma' | 'percent';
    maxLevel: number;
    minLevel: number;
    /**
     * The range the panel's Level field offers, in the native unit (`siglevel`)
     * and in absolute units (`level`): background to the top 0.01% of grid
     * points, so neither the masked background of a cryo-EM map nor an
     * outlier maximum takes up the field. Other writers (the inspector) are
     * bounded by the map's real extremes only.
     */
    uiLevelRange: [number, number];
    uiAbsLevelRange: [number, number];
    maxExtent: number;
    /** Sigma scale factor from the parent ScalarObject; falls back to 1. */
    denSigma: number;
    /**
     * Effective display region policy ("box" or "full") from the renderer's
     * read-only `region_mode_resolved`. In the full region the whole map is
     * marched, so the Extent slider has no effect. Empty string when the
     * renderer has no such prop (older addon).
     */
    regionResolved: string;
    /**
     * Effective map kind ("xtal" or "em") from the parent DensityMap's
     * read-only `map_type_resolved`; empty string for other scalar objects.
     */
    mapType: string;
    /**
     * Volume (A^3) the contour encloses at `level`, counted in grid points
     * over the whole map; null unless the map is a cryo-EM map.
     */
    enclosedVolume: number | null;
    /**
     * Dust filtering of an isosurface or contour renderer (`dust_size` and
     * the `dust_metric` enum id, e.g. "size" or "size_rank"); null for the
     * renderer that has no such props (gpu_mapmesh).
     */
    dust: { size: number; metric: string } | null;
    /**
     * Reciprocal-space filter of the parent DensityMap (`filter_bfactor` /
     * `filter_dmin`; see `docs/architecture/map-gaussian-filter.md`); null
     * for a scalar object that has no such filter. The filter belongs to the
     * map object, so every renderer of the map reports the same values.
     * `hasFloat` is false when the map does not keep its float samples -- the
     * filter is then unavailable. `dminAuto` is the limit `dmin: 0` stands for.
     */
    filter: {
        objId: number;
        bfactor: number;
        dmin: number;
        dminAuto: number;
        hasFloat: boolean;
        bfactorIsDefault: boolean;
        dminIsDefault: boolean;
    } | null;
    /**
     * Per-prop default flags (flag-based, from the C++ default state) for the
     * realtime-drag props. The panel freezes these at drag start so the commit /
     * abort restore can revert the default flag, not just the value.
     */
    defaults: {
        alpha: boolean;
        siglevel: boolean;
        extent: boolean;
        dust_size: boolean;
    };
}

export interface GetMapRendererStateResult {
    state: MapRendererState | null;
}

/**
 * Property names the panel may write. `colormode` takes a string enum id
 * (e.g. "solid") and is commit-only (never previewed); switching TO
 * multigrad routes through `setRendererColoring` instead so the
 * color-map default + gradient seed logic applies.
 */
export type MapRendererPropName =
    | 'alpha'
    | 'extent'
    | 'siglevel'
    /** Absolute-unit write of the level; C++ converts and marks `siglevel` modified. */
    | 'level'
    | 'use_abslevel'
    | 'colormode'
    | 'color'
    /** Isosurface renderers only (MapSurfRenderer). */
    | 'dust_size';

export interface SetMapRendererPropArgs {
    sceneId: number;
    rendId: number;
    propName: MapRendererPropName;
    /** For `color` this is a CueMol color string; otherwise number/boolean. */
    value: number | boolean | string;
    /**
     * Write mode (default `commit`). `preview` writes a numeric prop without an
     * undo txn for live drag feedback (not valid for `color`). `abort` restores
     * the pre-drag snapshot (value + default flag) without an undo txn.
     */
    mode?: 'preview' | 'commit' | 'abort';
    /**
     * Pre-drag value, supplied with `mode: 'commit'` at the end of a realtime
     * drag, so the single recorded undo step is `originalValue -> value` rather
     * than `lastPreview -> value`. Numeric props only.
     */
    originalValue?: number;
    /**
     * Pre-drag default flag, supplied with `mode: 'commit'` / `'abort'`. When
     * true, the restore uses `resetProp` (default flag + value) instead of a
     * bare `setProp`, so undo reverts the default state too. Numeric props only.
     */
    originalWasDefault?: boolean;
}

export type SetMapRendererPropResult = Result;

export interface GetMapLevelUnitsArgs {
    sceneId: number;
    rendId: number;
    /** Absolute density levels to convert. */
    levels: number[];
}

/**
 * Each of `levels` in the units that depend on the map's distribution: the
 * top percent of grid points at or above it, and the volume (A^3) it encloses.
 */
export type GetMapLevelUnitsResult = Result<{ percent: number[]; volume: number[] }>;

export interface SetMapLevelByVolumeArgs {
    sceneId: number;
    rendId: number;
    /** The volume (A^3) the contour is to enclose. */
    volume: number;
}

export interface ShowFullMapRegionArgs {
    sceneId: number;
    rendId: number;
    /** The view to fit to the whole map. */
    viewId: number;
    /** Move the view with a transition (GUI callers). */
    animate?: boolean;
}

export interface RedrawMapCenterArgs {
    sceneId: number;
    rendId: number;
    viewId: number;
}

export interface GetMapHistogramArgs {
    sceneId: number;
    /** A map renderer; the histogram is of its parent map (client object). */
    rendId: number;
    /** Requested window in absolute density units, already on the bin grid. */
    min: number;
    max: number;
    nbins: number;
}

/** Window bins plus the full-range max on the same grid (fixed y-scale). */
export type GetMapHistogramResult = Result<{
    histo: number[];
    nmax: number;
    globalNmax: number | null;
}>;

export interface GetMapHistogramInfoArgs {
    sceneId: number;
    rendId: number;
}

/**
 * The per-map statistics the panel turns into a bin-width floor
 * (`minHistogramBinWidth`): constant for a map, so fetched once per renderer.
 */
export type GetMapHistogramInfoResult = Result<{
    stats: MultiGradMapStats | null;
    voxelCount: number | null;
    peakCount: number | null;
}>;
