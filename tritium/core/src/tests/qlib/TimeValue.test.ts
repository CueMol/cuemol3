/**
 * TimeValue through the binding: only the marshalling. The time string
 * format and the component getters are tested in C++
 * (src/tests/qlib/test_lscrtime.cpp).
 */
import { cm } from '../setup';
import type { TimeValue } from '@/wrappers/TimeValue';

describe('TimeValue', () => {
    let timeValue: TimeValue;

    beforeEach(() => {
        timeValue = cm.createObj('TimeValue') as TimeValue;
    });

    it('shows one value through its string and real properties', () => {
        timeValue.strval = '34:17:36.789';

        expect(timeValue.strval).toBe('34:17:36.789');
        expect(timeValue.second).toBeCloseTo(123456.789);
        expect(timeValue.millisec).toBeCloseTo(123456789);
    });

    it('takes a TimeValue argument', () => {
        const other = cm.createObj('TimeValue') as TimeValue;
        timeValue.strval = '12:34:56.78';
        other.strval = '12:34:56.78';

        expect(timeValue.equals(other)).toBe(true);

        other.millisec = other.millisec + 1;
        expect(timeValue.equals(other)).toBe(false);
    });
});
