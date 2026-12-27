import { describe, it, expect } from 'vitest';
import { safeRead } from '@renderer/worker/server/services/helpers/safeRead';

describe('safeRead', () => {
    it('returns what the thunk returns, falsy values as they are, and undefined when it throws', () => {
        expect(safeRead(() => 42)).toBe(42);
        // Not coerced: callers tell 0 / '' / false from "could not read".
        expect(safeRead(() => 0)).toBe(0);
        expect(safeRead(() => '')).toBe('');
        expect(safeRead(() => false)).toBe(false);
        expect(
            safeRead(() => {
                throw new Error('boom');
            })
        ).toBeUndefined();
    });
});
