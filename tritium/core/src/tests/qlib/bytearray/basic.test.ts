/**
 * The ByteArray element type constants through the binding. The element
 * accessors are tested in C++ (src/tests/qlib/test_lbytearray.cpp);
 * typed-array transfer and lifetime are in the neighbouring files.
 */
import { cm } from '../../setup';
import type { ByteArray } from '@/wrappers/ByteArray';

const TYPES = ['UINT8', 'INT8', 'UINT16', 'INT16', 'UINT32', 'INT32', 'FLOAT32', 'FLOAT64'];

describe('ByteArray', () => {
    it('exposes a distinct constant for each element type', () => {
        const ba = cm.createObj('ByteArray') as ByteArray;
        const types = TYPES.map((name) => (ba as any)[name]);

        types.forEach((t) => expect(Number.isInteger(t)).toBe(true));
        expect(new Set(types).size).toBe(types.length);
    });
});
