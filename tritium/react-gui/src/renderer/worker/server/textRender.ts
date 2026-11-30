import type { CueMol } from '@cuemol/core/src/cuemol';
import type { TextImgBuf } from '@cuemol/core/src/wrappers/TextImgBuf';
import type { ByteArray } from '@cuemol/core/src/wrappers/ByteArray';

type Ctx2D = OffscreenCanvasRenderingContext2D;

/** Style of a text image, as C++ (Canvas2DTextRender2) sets it on the TextImgBuf. */
interface TextStyle {
    color: string;
    outlineColor: string;
    outlineWidth: number;
    shadowColor: string;
    shadowOffsetX: number;
    shadowOffsetY: number;
    shadowBlur: number;
    bgColor: string;
    bgPadding: number;
    bgRadius: number;
}

function readStyle(tr: TextImgBuf): TextStyle {
    return {
        color: tr.color || 'white',
        outlineColor: tr.outline_color,
        outlineWidth: tr.outline_width,
        shadowColor: tr.shadow_color,
        shadowOffsetX: tr.shadow_offset_x,
        shadowOffsetY: tr.shadow_offset_y,
        shadowBlur: tr.shadow_blur,
        bgColor: tr.bg_color,
        bgPadding: tr.bg_padding,
        bgRadius: tr.bg_radius,
    };
}

/** Draw the background box around the text box at (x0, y0) (canvas coordinates, y down). */
function drawBg(ctx: Ctx2D, st: TextStyle, x0: number, y0: number, tw: number, h: number): void {
    const p = Math.max(0, st.bgPadding);
    ctx.fillStyle = st.bgColor;
    ctx.beginPath();
    ctx.roundRect(x0 - p, y0 - p, tw + 2 * p, h + 2 * p, Math.max(0, st.bgRadius));
    ctx.fill();
}

/**
 * Draw the outline and the text, with the text box's bottom-left at
 * (x0, y0 + h) (canvas coordinates, y down).
 */
function drawGlyphs(ctx: Ctx2D, st: TextStyle, text: string, font: string,
                    x0: number, y0: number, h: number): void {
    ctx.font = font;
    ctx.textBaseline = 'bottom';
    if (st.outlineColor && st.outlineWidth > 0) {
        ctx.strokeStyle = st.outlineColor;
        ctx.lineWidth = 2 * st.outlineWidth;
        ctx.lineJoin = 'round';
        ctx.strokeText(text, x0, y0 + h);
    }
    ctx.fillStyle = st.color;
    ctx.fillText(text, x0, y0 + h);
}

/**
 * Rasterise a C++ TextRender request onto an OffscreenCanvas and write the
 * resulting RGBA image back into the native object.
 *
 * Runs synchronously in the Worker thread: the native TextRender object
 * cannot be transferred via postMessage, so 2D text rasterisation happens
 * here. Invoked from the `renderText` event listener registered by
 * `registerWorkerEventListener` (workerLifecycle.ts).
 *
 * The colours are drawn into the image (C++ does not tint an RGBA image),
 * so a colour emoji keeps its own colours next to the coloured text. The
 * image is the text box (measured width x `height`) with the margins C++
 * asks for (`pad_*`) around it, for the outline, the shadow and the
 * background box.
 */
export function renderText(cm: CueMol, trNative: any): void {
    const tr = cm.createWrapper(trNative) as TextImgBuf;
    const text: string = tr.text;
    const fontstr: string = tr.font;
    const h: number = tr.height;
    const st = readStyle(tr);
    const padL = tr.pad_left;
    const padR = tr.pad_right;
    const padT = tr.pad_top;
    const padB = tr.pad_bottom;

    // Measure text width using a temporary OffscreenCanvas
    const tmpCanvas = new OffscreenCanvas(1, 1);
    const tmpCtx = tmpCanvas.getContext('2d')!;
    tmpCtx.font = fontstr;
    const tw = Math.ceil(tmpCtx.measureText(text).width);

    // An empty text has no image (getImageData throws on a zero size)
    if (tw <= 0 || h <= 0) {
        tr.width = 0;
        tr.height = 0;
        tr.setDataRGBA(cm.fromTypedArray(new Uint8Array(0)) as ByteArray);
        return;
    }

    const w = tw + padL + padR;
    const ih = h + padT + padB;
    const canvas = new OffscreenCanvas(w, ih);
    const ctx = canvas.getContext('2d')!;

    // The background box casts no shadow.
    if (st.bgColor) drawBg(ctx, st, padL, padT, tw, h);

    if (st.shadowColor) {
        // Draw the glyphs unshadowed on their own canvas and cast the shadow
        // of that whole picture once: a shadow on the stroke alone leaves the
        // thick strokes hollow, and on both stroke and fill it is doubled.
        tmpCanvas.width = w;
        tmpCanvas.height = ih;
        drawGlyphs(tmpCanvas.getContext('2d')!, st, text, fontstr, padL, padT, h);
        ctx.shadowColor = st.shadowColor;
        ctx.shadowOffsetX = st.shadowOffsetX;
        ctx.shadowOffsetY = st.shadowOffsetY;
        ctx.shadowBlur = st.shadowBlur;
        ctx.drawImage(tmpCanvas, 0, 0);
    } else {
        drawGlyphs(ctx, st, text, fontstr, padL, padT, h);
    }

    tr.width = w;
    tr.height = ih;

    // Wrap img.data (Uint8ClampedArray, RGBA, not premultiplied) as a
    // Uint8Array view (zero-copy) and hand it to C++ in one call.
    const img = ctx.getImageData(0, 0, w, ih);
    const rgbaView = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength);
    const ba = cm.fromTypedArray(rgbaView) as ByteArray;
    tr.setDataRGBA(ba);
}
