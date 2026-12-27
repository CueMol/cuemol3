/**
 * Shared test helpers for GFX color tests
 */

import { cm } from '../setup';
import type { Color } from '@/wrappers/Color';

/**
 * Create RGBA code from individual channel values
 * RGBA code layout: (A << 24) | (R << 16) | (G << 8) | B
 *
 * The result is a signed 32-bit integer, negative for a >= 0x80. This is
 * the form in which the addon returns a colour code.
 */
export const RGBA_CODE = (r: number, g: number, b: number, a: number = 255): number =>
    ((a & 0xFF) << 24 | (r & 0xFF) << 16 | (g & 0xFF) << 8 | (b & 0xFF));

/**
 * Create a Color (SolidColor) instance via CueMol factory
 */
export const createColor = (r?: number, g?: number, b?: number, a: number = 255): Color => {
    const c = cm.createObj('Color') as Color;
    if (r !== undefined && g !== undefined && b !== undefined) {
        c.setCode(RGBA_CODE(r, g, b, a));
    }
    return c;
};
