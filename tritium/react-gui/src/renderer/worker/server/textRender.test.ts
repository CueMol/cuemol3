import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderText } from '@renderer/worker/server/textRender';

/**
 * Degrade-detection test for renderText -- the OffscreenCanvas text
 * rasteriser of the label images. Pins the write-back contract with C++
 * (Canvas2DTextRender2): the image is the text box plus the margins C++ asks
 * for, tr.width / tr.height are written back and the RGBA bytes go through
 * tr.setDataRGBA.
 */

interface Ctx2D {
    font: string;
    textBaseline: string;
    fillStyle: string;
    measureText: ReturnType<typeof vi.fn>;
    fillText: ReturnType<typeof vi.fn>;
    getImageData: ReturnType<typeof vi.fn>;
}

/** Install an OffscreenCanvas stub whose 2D context reports `textWidth`. */
function stubOffscreenCanvas(textWidth: number): Ctx2D {
    const ctx: Ctx2D = {
        font: '',
        textBaseline: '',
        fillStyle: '',
        measureText: vi.fn(() => ({ width: textWidth })),
        fillText: vi.fn(),
        getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
        })),
    };
    class OffscreenCanvasStub {
        constructor(public width: number, public height: number) {}
        getContext(): Ctx2D {
            return ctx;
        }
    }
    vi.stubGlobal('OffscreenCanvas', OffscreenCanvasStub);
    return ctx;
}

/** A TextImgBuf as C++ fills it: text 5 px high, no effects, the given margins. */
function makeTr(pad: { l: number; r: number; t: number; b: number }) {
    return {
        text: 'hi',
        font: '12px sans-serif',
        height: 5,
        width: 0,
        color: 'rgba(255,255,0,1.0000)',
        outline_color: '',
        outline_width: 0,
        shadow_color: '',
        shadow_offset_x: 0,
        shadow_offset_y: 0,
        shadow_blur: 0,
        bg_color: '',
        bg_padding: 0,
        bg_radius: 0,
        pad_left: pad.l,
        pad_right: pad.r,
        pad_top: pad.t,
        pad_bottom: pad.b,
        setDataRGBA: vi.fn(),
    };
}

type RenderTextCm = Parameters<typeof renderText>[0];
const callRenderText = (cm: object, trNative: unknown): void =>
    renderText(cm as unknown as RenderTextCm, trNative);

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('renderText', () => {
    it('returns the text box plus the margins as RGBA, the text drawn inside them', () => {
        const ctx = stubOffscreenCanvas(9.2); // text width ceil(9.2) = 10
        const tr = makeTr({ l: 1, r: 3, t: 2, b: 4 });
        const ba = { __byteArray: true };
        const cm = { createWrapper: vi.fn(() => tr), fromTypedArray: vi.fn((_v: unknown) => ba) };

        callRenderText(cm, { __native: true });

        expect(tr.width).toBe(1 + 10 + 3);
        expect(tr.height).toBe(2 + 5 + 4);
        const fed = cm.fromTypedArray.mock.calls[0][0] as Uint8Array;
        expect(fed.byteLength).toBe(14 * 11 * 4);
        expect(tr.setDataRGBA).toHaveBeenCalledWith(ba);
        // the bottom-left of the text box (textBaseline 'bottom', y down)
        expect(ctx.fillText).toHaveBeenCalledWith('hi', 1, 2 + 5);
        // the colour is drawn in (C++ does not tint an RGBA image)
        expect(ctx.fillStyle).toBe('rgba(255,255,0,1.0000)');
    });

    it('returns an empty image for an empty text without reading the canvas', () => {
        const ctx = stubOffscreenCanvas(0);
        const tr = makeTr({ l: 2, r: 2, t: 2, b: 2 });
        const cm = { createWrapper: vi.fn(() => tr), fromTypedArray: vi.fn((_v: unknown) => ({})) };

        callRenderText(cm, {});

        expect(tr.width).toBe(0);
        expect(tr.height).toBe(0);
        expect(ctx.getImageData).not.toHaveBeenCalled();
        expect((cm.fromTypedArray.mock.calls[0][0] as Uint8Array).byteLength).toBe(0);
    });
});
