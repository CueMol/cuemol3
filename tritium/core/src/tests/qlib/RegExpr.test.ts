/**
 * RegExpr through the binding. Matching and capture groups are tested in
 * C++ (src/tests/qlib/test_lregexpr.cpp); PCRE's own syntax is not ours to
 * test.
 */
import { cm } from '../setup';
import { RegExpr } from '@/wrappers/RegExpr';

describe('RegExpr', () => {
    let re: RegExpr;

    beforeEach(() => {
        re = cm.createObj('RegExpr') as RegExpr;
    });

    it('matches a subject and hands back the captured substrings', () => {
        re.setup('(\\d+) (\\w+)');

        expect(re.p).toBe('(\\d+) (\\w+)');
        expect(re.match('123 abc')).toBe(true);
        expect(re.s).toBe('123 abc');
        expect(re.size()).toBe(3);
        expect([re.at(0), re.at(1), re.at(2)]).toEqual(['123 abc', '123', 'abc']);
        expect(re.match('no digits')).toBe(false);
    });

    it('throws on a pattern that does not compile', () => {
        re.setup('(\\d+))');

        expect(() => re.match('123')).toThrow();
    });
});
