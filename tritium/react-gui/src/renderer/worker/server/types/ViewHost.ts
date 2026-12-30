/**
 * @file worker/server/types/ViewHost.ts
 * @description What the engine (`WorkerService`) asks of whatever draws views.
 *
 * The engine dispatches calls and owns the scenes; drawing, the canvas and
 * the frame loop belong to the host it runs in. The Web Worker entry injects
 * `gfx/CanvasViewHost`. An engine given no host runs with `NULL_VIEW_HOST`:
 * scenes and views exist, nothing is drawn, and whoever embeds the engine
 * drives the C++ timers itself.
 */
import type { CueMol } from '@cuemol/core/src/cuemol';
import type { CueMolInternal } from '@cuemol/core/src/interfaces';

export interface ViewHost {
    /**
     * Whether this host draws at all. False for an engine with no canvas,
     * where anything that needs the scene drawn (an image export, a capture)
     * is refused rather than attempted.
     */
    readonly canDraw: boolean;
    /**
     * One-time init: take the canvas, attach `viewId` and draw it.
     * `width` / `height` are CSS pixels, 0 when not known yet. Resolves when
     * the host can draw: at once for WebGL2, later for a backend that has to
     * ask for its device. The other calls are not made until then.
     */
    bindCanvas(canvas: unknown, viewId: number, dpr: number, width: number, height: number): Promise<void>;
    /** Attach another view to the canvas and make it the drawn one. */
    addView(viewId: number, dpr: number): void;
    /** Make an attached view the drawn one. */
    activateView(viewId: number): void;
    /** Stop drawing a view and forget it. The C++ view stays alive. */
    removeView(viewId: number): void;
    /** Resize the backing store. This clears it: redraw in the same task. */
    resize(width: number, height: number, dpr: number): void;
    /** Rasterise a native TextRender request (called back synchronously). */
    renderText(textRender: unknown): void;
    /**
     * Resolves when what the engine asked the GPU to read back so far can be
     * taken (`View.hitTestResult` after `View.hitTestRequest`). At once for
     * a host that reads back synchronously.
     */
    readbacksSettled(): Promise<void>;
    /**
     * A diagnostic: lose the GPU device and have it restored. Resolves to
     * false when this host cannot (nothing was lost).
     */
    simulateDeviceLoss(): Promise<boolean>;
}

/** What a host gets from the engine when the C++ library is up. */
export interface ViewHostDeps {
    internal: CueMolInternal;
    cm: CueMol;
    /** Call once per frame, after pumping the C++ timers and before drawing. */
    afterIdle: () => void;
}

export type CreateViewHost = (deps: ViewHostDeps) => ViewHost;

/** The host of an engine that draws nothing. */
export const NULL_VIEW_HOST: ViewHost = {
    canDraw: false,
    bindCanvas: () => Promise.resolve(),
    addView: () => undefined,
    activateView: () => undefined,
    removeView: () => undefined,
    resize: () => undefined,
    renderText: () => undefined,
    readbacksSettled: () => Promise.resolve(),
    simulateDeviceLoss: () => Promise.resolve(false),
};
