/**
 * @file worker/server/gfx/CanvasViewHost.ts
 * @description The Web Worker's view host: one OffscreenCanvas drawn through
 * `GfxManager`, whose rAF loop also pumps the C++ timers.
 */
import type { CueMol } from '@cuemol/core/src/cuemol';
import { GfxManager } from '@renderer/worker/server/gfx_manager';
import { renderText } from '@renderer/worker/server/textRender';
import type { CreateViewHost, ViewHost } from '@renderer/worker/server/types/ViewHost';

export class CanvasViewHost implements ViewHost {
    constructor(
        private readonly gfx: GfxManager,
        private readonly cm: CueMol,
    ) {}

    async bindCanvas(canvas: any, viewId: number, dpr: number, width: number, height: number): Promise<void> {
        this.gfx.bindCanvas(canvas, viewId, dpr);
        // Size the backing store before the first frame. The transferred
        // canvas arrives at its attribute size (300x150 unless set), and a
        // frame drawn at that size is stretched over the whole pane until
        // the first `resized` lands -- a huge, blocky centre mark for a
        // moment at launch. With the size known, activateView syncs the
        // view and draws the first frame right.
        if (width > 0 && height > 0) {
            canvas.width = width * dpr;
            canvas.height = height * dpr;
            this.gfx.setLogicalSize(width, height);
        }
        this.gfx.activateView(viewId);
    }

    addView(viewId: number, dpr: number): void {
        this.gfx.addView(viewId, dpr);
        this.gfx.activateView(viewId);
    }

    activateView(viewId: number): void {
        this.gfx.activateView(viewId);
    }

    readonly canDraw = true;

    removeView(viewId: number): void {
        this.gfx.removeView(viewId);
    }

    resize(width: number, height: number, dpr: number): void {
        this.gfx.canvas.width = width * dpr;
        this.gfx.canvas.height = height * dpr;
        // Kept so that activateView can sync new views to the canvas dimensions.
        this.gfx.setLogicalSize(width, height);
    }

    renderText(textRender: unknown): void {
        renderText(this.cm, textRender);
    }

    readbacksSettled(): Promise<void> {
        return this.gfx.readbacksSettled();
    }

    simulateDeviceLoss(): Promise<boolean> {
        return this.gfx.simulateDeviceLoss();
    }
}

export const createCanvasViewHost: CreateViewHost = ({ internal, cm, afterIdle }) =>
    new CanvasViewHost(new GfxManager(internal, afterIdle), cm);
