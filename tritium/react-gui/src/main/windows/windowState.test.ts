/**
 * @file main/windows/windowState.test.ts
 * @description Pins that a window saved on a screen that is gone is not put
 * back there.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
    screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] },
}));

import { isVisibleOnAnyDisplay } from './windowState';

describe('isVisibleOnAnyDisplay', () => {
    it('accepts bounds on a connected display and rejects those left on a removed one', () => {
        const onScreen = { x: 100, y: 100, width: 1400, height: 900, isMaximized: false };
        expect(isVisibleOnAnyDisplay(onScreen)).toBe(true);
        expect(isVisibleOnAnyDisplay({ ...onScreen, x: 1920 + 100 })).toBe(false);
    });
});
