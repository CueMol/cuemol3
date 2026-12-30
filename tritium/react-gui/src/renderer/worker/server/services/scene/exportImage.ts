/**
 * @file worker/server/services/exportImage.service.ts
 * @description Runs in the Web Worker thread. Exports the active scene to a
 * file via a chosen C++ scene exporter (category IOH_CAT_RENDTOFILE). Image
 * exporters (png / umbreon) render off-screen through the gfx::RenderTarget
 * (WebGL FBO) abstraction and read the pixels back; geometry exporters (stl /
 * mqo) and POV-Ray SDL (pov) write their own description files.
 *
 * Mirrors UXP `Qm2Main.exportScene` (`fileopen.js`): the exporter is chosen by
 * name (the renderer routes one menu item per file type), so no runtime
 * enumeration is needed here -- only the scene name + live view size used to
 * seed the file name and the image-options dialog.
 */
import { fail, failFrom, type Result } from '@renderer/worker/shared/result';
import type { GUIView } from '@cuemol/core/src/wrappers/GUIView';
import type { WorkerContext } from '@renderer/worker/server/types/WorkerContext';
import { getSceneOrNull, getViewOrNull } from '@renderer/worker/server/services/helpers/sceneResolver';
import { syncCurrentCam } from '@renderer/worker/server/services/camera/currentCam';
import { baseName, reportTask } from '@renderer/worker/server/services/helpers/taskReport';

export interface ExportSceneArgs {
    sceneId: number;
    viewId: number;
    filePath: string;
    /** Scene-exporter nickname (e.g. 'png', 'umbreon', 'pov', 'stl', 'mqo'). */
    exporterName: string;
    width: number;
    height: number;
    /** RGBA output with a transparent background (image exporters only). */
    alpha?: boolean;
    /** Output resolution metadata in DPI (UXP `exporter.resoln`, PNG only). */
    resoln?: number;
    /** Capture a depth visualization (grayscale) instead of the color. */
    depth?: boolean;
    /**
     * Draw the selection highlight into the image (image exporters only).
     * Defaults to true, what the view shows. The exporter leaves it out of
     * the drawing only, without touching the scene or the undo history.
     */
    showSel?: boolean;
}

export type ExportSceneResult = Result;

export interface GetSceneExportInfoArgs {
    sceneId: number;
    viewId: number;
}

export type GetSceneExportInfoResult = Result<{
    /** Scene name, used to seed the default export filename (UXP parity). */
    sceneName: string;
    /** Live view pixel size, used to seed the image-options dialog. */
    width: number;
    height: number;
}>;

export type GetAvailableSceneExportersResult = Result<{
    /**
     * StreamManager exporter nicknames registered in category
     * IOH_CAT_RENDTOFILE for the running libcuemol2 build. Optional exporters
     * (notably 'umbreon', gated by HAVE_UMBREON at compile time) are absent
     * when not built in, letting the UI hide the corresponding menu item.
     */
    names: string[];
}>;

/**
 * Read the scene name and live view pixel size so the renderer can seed the
 * export file name (scene name, UXP `removeFileExt(sc.name)`) and the image
 * options dialog (view.width / view.height, UXP `exportScene`).
 */
export function getSceneExportInfo(
    ctx: WorkerContext,
    args: GetSceneExportInfoArgs,
): GetSceneExportInfoResult {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    const view = getViewOrNull(ctx, args.viewId) as GUIView | null;
    if (!view) return fail('view not found', 'not-found');
    const { width, height } = view;
    return { ok: true, sceneName: scene.name ?? '', width, height };
}

/** IOH_CAT_RENDTOFILE: render-to-file exporter category (qsys::InOutHandler). */
const IOH_CAT_RENDTOFILE = 2;

/**
 * Replace the extension of a path's basename with `ext` (no leading dot).
 * Used for exporters that emit a sibling file (UXP `pov` -> `.inc`). Cuts at
 * the final `.` of the basename; appends when there is none.
 */
function replaceExt(path: string, ext: string): string {
    const sep = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    const dot = path.lastIndexOf('.');
    const base = dot > sep ? path.slice(0, dot) : path;
    return `${base}.${ext}`;
}

interface SceneExporterLike {
    width: number;
    height: number;
    alpha: boolean;
    depth: boolean;
    showsel: boolean;
    resoln: number;
    camera: string;
    attach: (scene: unknown) => void;
    setPath: (path: string) => void;
    setSubPath?: (key: string, path: string) => void;
    write: () => void;
    /** The image exporters: `write` in two steps (see ImgSceneExporter). */
    beginWrite?: () => void;
    endWrite?: () => void;
    detach: () => void;
}

/** Why an image export is refused where nothing is drawn. */
export const NO_DISPLAY_EXPORT =
    'This needs the view drawn, and there is no display here (headless). Use render (ray tracing) instead.';

export async function exportScene(ctx: WorkerContext, args: ExportSceneArgs): Promise<ExportSceneResult> {
    const scene = getSceneOrNull(ctx, args.sceneId);
    if (!scene) return fail('scene not found', 'not-found');
    reportTask(ctx, { label: 'Exporting scene', detail: baseName(args.filePath) });

    // Persist the live view into the transient '__current' camera so the
    // off-screen exporter renders from the active viewpoint (UXP parity).
    syncCurrentCam(scene, args.viewId);

    let exporter: SceneExporterLike | null;
    try {
        exporter = ctx.strMgr.createHandler(
            args.exporterName,
            IOH_CAT_RENDTOFILE,
        ) as unknown as SceneExporterLike | null;
    } catch (e) {
        // createHandler throws when the exporter is not registered (e.g.
        // 'umbreon' in a build without HAVE_UMBREON).
        return failFrom(e);
    }
    if (!exporter) return fail(`no exporter named "${args.exporterName}"`, 'unsupported');
    // An image exporter draws the scene off screen, which takes a GPU. With
    // no host to draw (the headless command line) the attempt would crash, so
    // it is refused here, for every caller.
    const drawsScene = typeof exporter.beginWrite === 'function' && typeof exporter.endWrite === 'function';
    if (drawsScene && !ctx.svc.canDraw()) return fail(NO_DISPLAY_EXPORT, 'unsupported');

    // Width / height apply to every exporter (image pixel size, or the
    // viewport the geometry exporters project from).
    exporter.width = args.width;
    exporter.height = args.height;
    // alpha / depth / resoln are image-exporter (png) metadata; guard each
    // setter so geometry exporters that lack them are not broken.
    try { exporter.alpha = args.alpha ?? false; } catch { /* non-image exporter */ }
    try { exporter.depth = args.depth ?? false; } catch { /* non-image exporter */ }
    try { exporter.showsel = args.showSel ?? true; } catch { /* non-image exporter */ }
    if (args.resoln && args.resoln > 0) {
        try { exporter.resoln = args.resoln; } catch { /* PNG-only pHYs metadata */ }
    }
    exporter.camera = '__current';

    exporter.attach(scene);
    try {
        exporter.setPath(args.filePath);
        // POV-Ray writes a sibling include file alongside the .pov (UXP parity).
        if (args.exporterName === 'pov' && typeof exporter.setSubPath === 'function') {
            exporter.setSubPath('inc', replaceExt(args.filePath, 'inc'));
        }
        if (drawsScene && exporter.beginWrite && exporter.endWrite) {
            // An image: the scene is drawn off screen and read back from the
            // GPU, which a backend may only deliver once this call has
            // returned to the event loop. So the wait is here, between the
            // drawing and the encoding, and not inside C++.
            exporter.beginWrite();
            try {
                await ctx.svc.readbacksSettled();
            } finally {
                // Always: it releases the off-screen view.
                exporter.endWrite();
            }
        } else {
            exporter.write();
        }
    } finally {
        // write() throws for an unwritable path, and for an off-screen buffer
        // whose requested size exceeds MAX_TEXTURE_SIZE. Without the finally the
        // exporter stayed attached to the scene and its FBO was never released.
        exporter.detach();
    }

    return { ok: true };
}

/**
 * Enumerate the scene exporters (category IOH_CAT_RENDTOFILE) registered in the
 * running libcuemol2 build. Used purely as a capability probe so the UI can
 * hide export menu items whose exporter is not compiled in (e.g. 'umbreon'
 * without HAVE_UMBREON) instead of offering an export that silently fails.
 *
 * Mirrors the enumeration behind UXP `makeFilter(fp, 2)` (`fileopen.js`), but
 * unlike UXP it is NOT used to drive the file-dialog filter list -- Electron
 * cannot report which filter the user picked, so the renderer routes one fixed
 * exporter per menu item instead (see `runSceneExportFlow`).
 */
export function getAvailableSceneExporters(ctx: WorkerContext): GetAvailableSceneExportersResult {
    try {
        const info = JSON.parse(ctx.strMgr.getInfoJSON2()) as Array<{
            name: string;
            category: number;
        }>;
        const names = info
            .filter((e) => e.category === IOH_CAT_RENDTOFILE)
            .map((e) => e.name);
        return { ok: true, names };
    } catch (e) {
        return failFrom(e);
    }
}
