/**
 * TimeValue through the binding. The time string format and the component
 * getters are tested in C++ (src/tests/qlib/test_lscrtime.cpp); what stays
 * here is the marshalling and the rules no C++ test asserts.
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

    // The rest are rules that no C++ test asserts.

    it.each(['invalid', ''])('throws for the non-numeric time string "%s"', (text) => {
        expect(() => {
            timeValue.strval = text;
        }).toThrow();
    });

    it('keeps sub-millisecond precision, and drops it only in the string form', () => {
        timeValue.millisec = 123.456;

        expect(timeValue.millisec).toBeCloseTo(123.456, 6);
        expect(timeValue.toString()).toBe('0.123');
    });

    it('counts hours correctly for a value beyond the 32-bit millisecond range', () => {
        const hundredYearsInSeconds = 100 * 365.25 * 24 * 60 * 60;
        timeValue.second = hundredYearsInSeconds;

        expect(timeValue.getHour()).toBe(Math.floor(hundredYearsInSeconds / 3600));
    });
});
