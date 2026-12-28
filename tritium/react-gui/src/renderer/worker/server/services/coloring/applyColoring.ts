/**
 * @file worker/server/services/coloring/applyColoring.ts
 * @description Coloring-application services: apply a coloring style /
 * scheme from a submenu selection (`setRendererColoring`), write the Solid
 * deck's default color (`setRendererDefaultColor`), and the generic
 * CPK/Rainbow/Bfac scheme-property writer (`setColoringProp`).
 *
 * Every scheme a user can pick here is read through the molecule, so each
 * write also makes sure the renderer is in the colormode that reads one
 * (`forceMoleculeColormode`). The modes that bypass a scheme entirely --
 * "solid", potential, multigrad -- are selected by their own menu items.
 *
 * Runs in the Web Worker thread; C++ wrappers are called synchronously.
 */
import { fail, ok, type Result } from '@renderer/worker/shared/result';
import type { Renderer } from '@cuemol/core/src/wrappers/Renderer';
import type { ColoringScheme } from '@cuemol/core/src/wrappers/ColoringScheme';
import type { AbstractColor } from '@cuemol/core/src/wrappers/AbstractColor';
import type { Scene } from '@cuemol/core/src/wrappers/Scene';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { undoTxnResult } from '@renderer/worker/server/services/withUndoTxn';
import { getSceneOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { remove as styleRemove, push as stylePush } from '@renderer/worker/server/services/helpers/styleutil';
import { makeColor } from '@renderer/worker/server/services/helpers/makeColor';
import {
    createDefPaintColoring,
    PAINT_CHOICE_CUEMOL1,
    PAINT_CHOICE_CUEMOL2,
} from '@renderer/worker/server/services/helpers/defPaintColoring';
import {
    resolveColoringTarget,
    readColormodeValues,
    readColormodeOrEmpty,
    isMolColorRef,
    needsMolFancTarget,
    isElepotCapable,
    isMultiGradCapable,
    getMultiGradOrNull,
    getColoringClassName,
    materializeColoringIfDefault,
    readMolFancTargetOrNull,
    coloringOpTarget,
    findFirstMolCoordName,
    coloringHost,
} from './colorTargets';
import { findFirstElePotMapName } from './elepotWriter';
import {
    findFirstScalarMapName,
    getColorMapObjOrNull,
    readMapStats,
} from './multiGrad';
import { buildPresetNodes } from '@renderer/worker/shared/multiGradPresets';
import { recordOp } from '@renderer/worker/server/actions/serviceOps';
import type { OpArgsMap } from '@renderer/worker/server/catalog/opArgs';
import { coloringStyleNames } from './panelList';
import type {
    SetRendererColoringArgs,
    SetRendererColoringResult,
    SetRendererDefaultColorArgs,
    SetRendererDefaultColorResult,
    SetColoringPropArgs,
    SetColoringPropResult,
    SetRendererColoringTargetArgs,
    SetRendererColoringTargetResult,
} from './types';

/**
 * Put a colormode-governed renderer into the mode where the coloring the user
 * just picked is actually used.
 *
 * On these renderers `colormode` selects the colouring path, so assigning a
 * `coloring` while the renderer sits in potential or multigrad mode writes a
 * value nothing reads: the surface keeps painting from the scalar map and the
 * panel looks broken. That was reachable in one click -- pick Electrostatic
 * potential on a scene with no ElePotMap and the renderer entered potential
 * mode with an empty target, after which no coloring choice could get it out.
 *
 * "solid" is one of those modes: it paints `defaultcolor` flat, without an
 * atom, so every ColoringScheme is ignored there -- Solid coloring included,
 * whose scheme defers to `defaultcolor` but through the molecule so that
 * `$molcol` resolves. Hence every coloring choice routes through here.
 *
 * No-op on the renderers with no molecule mode (nearly all of them).
 */
function forceMoleculeColormode(scene: Scene, rend: Renderer): void {
    if (!readColormodeValues(rend).includes('molecule')) return;
    (rend as unknown as { colormode: string }).colormode = 'molecule';
    if (!needsMolFancTarget(rend)) return;
    const target = readMolFancTargetOrNull(rend);
    if (target === '') {
        const name = findFirstMolCoordName(scene);
        if (name) {
            (rend as unknown as { target: string }).target = name;
        }
    }
}

/**
 * The colouring styles in a renderer's style list: Paint ones (`*Paint`) and
 * the others (`*Coloring`: CPK, pLDDT). A renderer has one colouring, so a
 * new one replaces all of them.
 */
const COLORING_STYLE_RE = /(Paint|Coloring)$/;

/**
 * Apply a `style-XXX` coloring style.
 *
 * Steps mirror UXP:
 *   1. strip existing colouring styles (`*Paint$`, `*Coloring$`) from rend.style,
 *   2. push the new style name,
 *   3. on molsurf / isosurf, force colormode = "molecule" (the surface
 *      ignores coloring when colormode != "molecule"),
 *   4. resetProp("coloring") so the new style's coloring takes effect,
 *      and resetProp("defaultcolor") for the same reason: a style may carry
 *      the color itself (`DefaultHSCPaint`: defaultcolor="$molcol"), which
 *      applyStyles skips while a color the user picked earlier is in place,
 *   5. applyStyles(newStyle).
 */
function applyStyleColoring(scene: Scene, rend: Renderer, styleName: string): void {
    const curStyle = rend.style ?? '';
    const stripped = styleRemove(curStyle, COLORING_STYLE_RE);
    const newStyle = stylePush(stripped, styleName);

    forceMoleculeColormode(scene, rend);
    // A map renderer has no molecule coloring to reset.
    for (const key of ['coloring', 'defaultcolor']) if (rend.hasProp(key)) rend.resetProp(key);
    rend.applyStyles(newStyle);
}

/**
 * Apply a `paint-type-XXX` coloring by instantiating a fresh coloring object
 * and assigning it. On a renderer with a molecule colormode, also switch into
 * it (see `forceMoleculeColormode`). `init` runs on the fresh object before it
 * is assigned (the CPK variants use it to pin the carbon colour).
 */
function applyObjColoring(
    ctx: WorkerContext,
    scene: Scene,
    rend: Renderer,
    coloringClassName: string,
    init?: (coloring: ColoringScheme) => void,
): void {
    const coloring = ctx.svc.createObj(coloringClassName) as ColoringScheme;
    init?.(coloring);
    forceMoleculeColormode(scene, rend);
    coloringHost(rend).coloring = coloring;
}

/**
 * Carbon colour per CPK variant (UXP `setRendColoring`). The three ids build
 * the same `CPKColoring` and differ only in `col_C`: the default binds carbon
 * to the molecule colour, the two gray variants pin it (dark reads on a light
 * background, light on a dark one). The values mirror the DefaultCPKColoring /
 * DarkCPKColoring / LightCPKColoring styles in `data/default_style.xml`, which
 * the renderer context menu applies -- picking "CPK coloring" in the Coloring
 * panel and "CPK molcol" in the context menu now land on the same colours.
 * Without this the fresh object kept the C++ default (a pale yellow), which
 * matched neither.
 */
const CPK_CARBON_COLORS: Record<string, string> = {
    'paint-type-cpk': '$molcol',
    'paint-type-cpk-darkgray': '#404040',
    'paint-type-cpk-lightgray': '#C0C0C0',
};

/** Scene wrapper type for the multigrad helpers below. */
type SceneW = Parameters<typeof findFirstScalarMapName>[0];

/**
 * Default color-map name for a renderer switching to multigrad: a map
 * renderer colors by its own client map; any other renderer (molsurf)
 * falls back to the scene's first scalar map.
 */
function defaultColorMapName(scene: SceneW, rend: Renderer): string {
    try {
        const client = rend.getClientObj();
        if (client) {
            const cls = client.getClassName();
            if (cls === 'DensityMap' || cls === 'ElePotMap') {
                return client.name ?? '';
            }
        }
    } catch {
        // fall through to the scene-wide search
    }
    return findFirstScalarMapName(scene);
}

/**
 * Seed a heatmap gradient when the renderer's gradient is empty and its
 * color map resolves. Deviation from UXP (which left the gradient empty
 * until the modal editor was opened): with live in-panel editing, an empty
 * gradient would render the whole surface black on switch.
 */
function seedEmptyGradient(rend: Renderer): void {
    const mg = getMultiGradOrNull(rend);
    if (!mg) return;
    try {
        if (mg.size > 0) return;
    } catch {
        return;
    }
    const mapObj = getColorMapObjOrNull(rend);
    if (!mapObj) return;
    const stats = readMapStats(mapObj);
    if (!stats) return;
    const nodes = buildPresetNodes('heatmap1', stats);
    if (!nodes) return;
    mg.setNodesJSON(JSON.stringify(nodes));
}

/** Prefix of a coloring id that paints with one palette theme colour. */
const PAINT_THEME_PREFIX = 'paint-theme-';

/** The `createDefPaintColoring` choice a Paint coloring id asks for (undefined: automatic). */
function paintChoiceOf(id: string): string | undefined {
    if (id === 'paint-type-paint-cuemol2') return PAINT_CHOICE_CUEMOL2;
    if (id === 'paint-type-paint-cuemol1') return PAINT_CHOICE_CUEMOL1;
    if (id.startsWith(PAINT_THEME_PREFIX)) return id.substring(PAINT_THEME_PREFIX.length);
    return undefined;
}

/**
 * Give the target a fresh PaintColoring built for the molecule it draws (the
 * target is the object itself, or a renderer drawing it), in one undo txn.
 */
function applyPaintChoice(
    ctx: WorkerContext,
    scene: Scene,
    rend: Renderer,
    args: SetRendererColoringArgs,
    choice: string | undefined,
): Result {
    return undoTxnResult(scene, 'Change coloring', () => {
        const molUid = args.targetKind === 'object' ? args.rendId : rend.getClientObjID();
        const coloring = createDefPaintColoring(ctx, scene.uid, molUid, choice);
        if (!coloring) return fail('the paint colouring could not be made', 'native');
        recordColoringChoice(ctx, scene.uid, args);
        forceMoleculeColormode(scene, rend);
        coloringHost(rend).coloring = coloring;
        return { ok: true };
    });
}

/** The coloring ids set_renderer_coloring takes as its mode. */
type OpColoringMode = OpArgsMap['set_renderer_coloring']['mode'];
const OP_COLORING_MODES: ReadonlySet<string> = new Set<OpColoringMode>([
    'paint-type-cpk',
    'paint-type-rainbow',
    'paint-type-bfac',
    'paint-type-solid',
    'paint-type-resetdef',
    'paint-type-paint',
    'paint-type-multigrad',
]);

function isOpColoringMode(id: string): id is OpColoringMode {
    return OP_COLORING_MODES.has(id);
}

/**
 * Record the op that applies the same coloring to a renderer or an object.
 * A gray CPK variant is CPK with its carbon colour set. Styles and the
 * potential coloring are for renderers only.
 */
function recordColoringChoice(ctx: WorkerContext, sceneId: number, args: SetRendererColoringArgs): void {
    const id: string = args.coloringId;
    const target = coloringOpTarget(args);
    const paintColor = paintChoiceOf(id);
    if (paintColor !== undefined) {
        recordOp(ctx, sceneId, 'set_renderer_coloring', { ...target, mode: 'paint-type-paint', styleName: null, paintColor }, ['nodeId']);
        return;
    }
    if (isOpColoringMode(id)) {
        recordOp(ctx, sceneId, 'set_renderer_coloring', { ...target, mode: id, styleName: null }, ['nodeId']);
        return;
    }
    if (id === 'paint-type-cpk-darkgray' || id === 'paint-type-cpk-lightgray') {
        recordOp(ctx, sceneId, 'set_renderer_coloring', { ...target, mode: 'paint-type-cpk', styleName: null }, ['nodeId']);
        recordOp(ctx, sceneId, 'set_coloring_prop', { ...target, prop: 'col_C', value: CPK_CARBON_COLORS[id] }, ['nodeId']);
        return;
    }
    if (args.targetKind === 'object') return;
    if (id.startsWith('style-')) {
        const styleName = id.substring('style-'.length);
        if (!coloringStyleNames(ctx, sceneId).includes(styleName)) return;
        recordOp(ctx, sceneId, 'set_renderer_coloring', { ...target, mode: 'style', styleName }, ['nodeId']);
    } else if (id === 'paint-type-elepot') {
        // set_elepot_coloring with no map or range switches the mode alone.
        recordOp(ctx, sceneId, 'set_elepot_coloring', { rendId: args.rendId, map: null, low: null, high: null }, ['rendId']);
    }
}

/**
 * Apply a coloring to a renderer from a Coloring-submenu selection.
 *
 * `style-XXX` ids (both static items and dynamic Paint(SS) entries) route
 * through `applyStyleColoring`; `paint-type-XXX` ids instantiate a fresh
 * coloring object. Wrapped in an undo transaction.
 */
export function setRendererColoring(
    ctx: WorkerContext,
    args: SetRendererColoringArgs,
): SetRendererColoringResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = resolveColoringTarget(scene, args.targetKind, args.rendId);
    if (!rend) return fail('renderer not found', 'not-found');

    // style-* ids share one handler: static and dynamic Paint(SS) entries
    // both flow through the same applyStyles path. Objects have no
    // `applyStyles` so the style path is renderer-only.
    if (args.coloringId.startsWith('style-')) {
        if (args.targetKind === 'object') return fail('styles apply to renderers only', 'unsupported');
        const styleName = args.coloringId.substring('style-'.length);
        if (!styleName) return fail('no style name given', 'invalid-args');
        return undoTxnResult(scene, 'Change coloring style', () => {
            recordColoringChoice(ctx, scene.uid, args);
            applyStyleColoring(scene, rend, styleName);
            return { ok: true };
        });
    }

    if (args.coloringId.startsWith(PAINT_THEME_PREFIX)) {
        const color = args.coloringId.substring(PAINT_THEME_PREFIX.length);
        if (!color) return fail('no paint colour given', 'invalid-args');
        return applyPaintChoice(ctx, scene, rend, args, color);
    }

    switch (args.coloringId) {
        case 'paint-type-bfac':
            return undoTxnResult(scene, 'Change coloring', () => {
                recordColoringChoice(ctx, scene.uid, args);
                applyObjColoring(ctx, scene, rend, 'BfacColoring');
                return { ok: true };
            });
        case 'paint-type-rainbow':
            return undoTxnResult(scene, 'Change coloring', () => {
                recordColoringChoice(ctx, scene.uid, args);
                applyObjColoring(ctx, scene, rend, 'RainbowColoring');
                return { ok: true };
            });
        case 'paint-type-paint':
        case 'paint-type-paint-cuemol2':
        case 'paint-type-paint-cuemol1':
            // UXP `createDefPaintColoring`: seed the secondary-structure rows
            // rather than hand back an empty table, which read as "the menu
            // did nothing".
            return applyPaintChoice(ctx, scene, rend, args, paintChoiceOf(args.coloringId));
        case 'paint-type-cpk':
        case 'paint-type-cpk-darkgray':
        case 'paint-type-cpk-lightgray': {
            const carbon = CPK_CARBON_COLORS[args.coloringId];
            return undoTxnResult(scene, 'Change coloring', () => {
                recordColoringChoice(ctx, scene.uid, args);
                applyObjColoring(ctx, scene, rend, 'CPKColoring', (coloring) => {
                    (coloring as unknown as { col_C: AbstractColor }).col_C =
                        makeColor(ctx, carbon, scene.uid);
                });
                return { ok: true };
            });
        }
        case 'paint-type-solid':
            // UXP `setRendColoring`: a FRESH SolidColoring, plus the molecule
            // colormode on the renderers governed by one. Two reasons it is an
            // assignment and not `resetProp("coloring")`:
            //
            //   - a reset restores the STYLE's coloring, and the styles say
            //     CPKColoring (`DefaultCPKColoring`, the default style of the
            //     direct surfaces) or PaintColoring (the `*Paint` presets).
            //     Picking "Solid coloring" then landed on a CPK or Paint deck.
            //   - the molecule path is what makes the deck's colour mean
            //     anything richer than one flat colour: `ColSchmHolder::
            //     getColor` runs SolidColoring's (always-false) lookup, falls
            //     back to `defaultcolor`, then resolves it through
            //     `evalMolColor`. So `$molcol` here reaches the MolCoord's own
            //     coloring, exactly as a Paint row of ("*", $molcol) does --
            //     the two are the same picture, which is the point.
            //
            // The renderer's own "solid" colormode (a single flat colour, no
            // molecule) stays reachable through "Reset to default style", and
            // for isosurf also through the Density map panel.
            return undoTxnResult(scene, 'Change coloring', () => {
                recordColoringChoice(ctx, scene.uid, args);
                applyObjColoring(ctx, scene, rend, 'SolidColoring');
                return { ok: true };
            });
        case 'paint-type-resetdef':
            // "Reset to default style": restore the style-inherited coloring.
            // On molsurf / isosurf also reset colormode to its default
            // ("solid") so the renderer returns to its true default state.
            return undoTxnResult(scene, 'Reset coloring', () => {
                recordColoringChoice(ctx, scene.uid, args);
                if (rend.hasProp('coloring')) rend.resetProp('coloring');
                // Back to the renderer's own default mode -- "solid" for
                // molsurf and the map renderers, "molecule" for the
                // direct-surface pair. C++ decides which; this only has to
                // know the renderer has a colormode to reset.
                if (readColormodeValues(rend).length > 0) {
                    rend.resetProp('colormode');
                }
                return { ok: true };
            });
        case 'paint-type-multigrad':
            // Switch a map / surface renderer to multi-gradient coloring.
            // Steps (one txn): (1) default `color_mapname` when empty -- a
            // map renderer colors by its own client map, a surface renderer
            // by the scene's first scalar map; (2) colormode = "multigrad";
            // (3) deviation from UXP: seed a heatmap gradient when the
            // gradient is empty, so the live (non-modal) switch does not
            // paint everything black.
            if (!isMultiGradCapable(rend)) return fail('this renderer cannot be coloured by a gradient', 'unsupported');
            return undoTxnResult(scene, 'Change to multi gradient coloring', () => {
                // The map and the seeded gradient are picked again on a replay, by the same rule.
                recordColoringChoice(ctx, scene.uid, args);
                const r = rend as unknown as {
                    color_mapname: string;
                    colormode: string;
                };
                if (!r.color_mapname) {
                    const defName = defaultColorMapName(scene, rend);
                    if (defName) r.color_mapname = defName;
                }
                r.colormode = 'multigrad';
                seedEmptyGradient(rend);
                return { ok: true };
            });
        case 'paint-type-elepot':
            // UXP `setDefaultElepot`: only valid for molsurf / dsurface.
            // Switches `colormode = "potential"` and, when the renderer has
            // no `elepot` yet, picks the first ElePotMap in the scene as a
            // sensible default. Mirrors `setDefaultElepot` in coloring-panel.js.
            if (!isElepotCapable(rend)) return fail('this renderer cannot be coloured by an electrostatic potential', 'unsupported');
            return undoTxnResult(scene, 'Change to elepot coloring', () => {
                recordColoringChoice(ctx, scene.uid, args);
                const r = rend as unknown as {
                    colormode: string;
                    elepot: string;
                };
                if (!r.elepot) {
                    const defName = findFirstElePotMapName(ctx, scene);
                    if (defName) r.elepot = defName;
                }
                r.colormode = 'potential';
                return { ok: true };
            });
        default:
            // Defensive - typed contract prevents reaching here at compile
            // time, but template-literal widening (`style-${string}`) leaks
            // through the narrowed default branch.
            return fail(`unknown colouring "${String(args.coloringId)}"`, 'invalid-args');
    }
}

/**
 * Solid-deck color picker: write the renderer's `defaultcolor` property.
 *
 * Picking `$molcol` additionally takes a surface out of its "solid" colormode.
 * That mode paints the default colour without an atom in hand, and a
 * MolColorRef with no molecule to ask resolves to its half-transparent gray
 * fallback -- so the swatch said "molecule colour" while the surface turned
 * gray. Molecule mode is where the reference resolves, and it is the mode the
 * Solid item itself selects, so this only closes the gap left by a renderer
 * that was already sitting in "solid" (fresh, loaded from a qsc, or just
 * reset to its default style).
 */
export function setRendererDefaultColor(
    ctx: WorkerContext,
    args: SetRendererDefaultColorArgs,
): SetRendererDefaultColorResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = resolveColoringTarget(scene, args.targetKind, args.rendId);
    if (!rend) return fail('renderer not found', 'not-found');

    const color = makeColor(ctx, args.colorValue, scene.uid);
    return undoTxnResult(scene, 'Change default color', () => {
        recordOp(ctx, scene.uid, 'set_default_color', { ...coloringOpTarget(args), color: args.colorValue }, ['nodeId']);
        if (isMolColorRef(color) && readColormodeOrEmpty(rend) === 'solid') {
            forceMoleculeColormode(scene, rend);
        }
        (rend as unknown as { defaultcolor: AbstractColor }).defaultcolor = color;
        return { ok: true };
    });
}

/**
 * Property names whose value is a CueMol colour string and must be
 * compiled through `makeColor` before being assigned. Keep this set
 * tight: every entry was confirmed against the UXP `coloring-panel.js`
 * commit sites (`onCPKColChanged`, `onBfacChange` `lowcol`/`highcol`).
 */
const COLOR_VALUED_PROPS = new Set<string>([
    'col_C', 'col_N', 'col_O', 'col_S', 'col_P', 'col_H', 'col_X',
    'lowcol', 'highcol',
]);

/**
 * Mirror UXP `commitPropChange`: open an undo txn, materialize the
 * renderer's coloring if still style-default, then assign one property
 * on the active ColoringScheme.
 *
 * Used by the CPK / Rainbow / Bfac decks. Paint deck CRUD has dedicated
 * services (`addPaintEntry`, ...) because it mutates list items rather
 * than scalar properties.
 */
export function setColoringProp(
    ctx: WorkerContext,
    args: SetColoringPropArgs,
): SetColoringPropResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = resolveColoringTarget(scene, args.targetKind, args.rendId);
    if (!rend) return fail('renderer not found', 'not-found');
    if (getColoringClassName(rend) === '') return fail('the target has no colouring', 'unsupported');

    // For colour-valued props, compile the string into an AbstractColor
    // wrapper and pass the raw `.wrapped` native object -- this mirrors
    // UXP `commitPropChange` which passes `color._wrapped` directly.
    // For non-colour props (mode/incr_mode/auto strings, sliders/params
    // numbers), forward the value as-is.
    let value: unknown = args.propValue;
    if (COLOR_VALUED_PROPS.has(args.propName) && typeof args.propValue === 'string') {
        const ac = makeColor(ctx, args.propValue, scene.uid);
        value = ac.wrapped;
    }

    return undoTxnResult(scene, 'Change coloring property', () => {
        materializeColoringIfDefault(rend);
        const live = coloringHost(rend).coloring;
        if (!live) return ok();
        try {
            live.setProp(args.propName, value);
        } catch (e) {
            // C++ throws with an empty message for a property the scheme lacks.
            const why = e instanceof Error ? e.message.trim() : '';
            return fail(why !== '' ? why : `the colouring has no property "${args.propName}", or it does not take that value`, 'invalid-args');
        }
        recordOp(ctx, scene.uid, 'set_coloring_prop', {
            ...coloringOpTarget(args),
            prop: args.propName,
            value: String(args.propValue),
        }, ['nodeId']);
        return ok();
    });
}

/**
 * Write the MOLFANC reference-molecule name (`target` property) on a
 * renderer. Drives the Coloring panel's "Coloring mol" selector shown in
 * molecule colormode. Refuses on renderers whose colouring does not read a
 * second molecule (see `needsMolFancTarget`).
 */
export function setRendererColoringTarget(
    ctx: WorkerContext,
    args: SetRendererColoringTargetArgs,
): SetRendererColoringTargetResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const rend = resolveColoringTarget(scene, args.targetKind, args.rendId);
    if (!rend) return fail('renderer not found', 'not-found');
    // Not just "has a `target` property": the direct-surface renderers have
    // one that their colouring never reads, so writing it would store a name
    // with no effect.
    if (!needsMolFancTarget(rend)) return fail('this renderer does not take its colours from another molecule', 'unsupported');
    if (readMolFancTargetOrNull(rend) === null) return fail('the target molecule could not be read', 'native');

    return undoTxnResult(scene, 'Change coloring target', () => {
        if (args.targetKind !== 'object') {
            recordOp(ctx, scene.uid, 'set_node_prop', {
                nodeType: 'renderer',
                nodeId: args.rendId,
                prop: 'target',
                value: args.targetName,
            }, ['nodeId']);
        }
        // `target` lives directly on the renderer's native wrapper; use the
        // setProp escape hatch (same shape as setRendererElepotProp).
        rend.setProp('target', args.targetName);
        return { ok: true };
    });
}
