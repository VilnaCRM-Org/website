import { judgeGrowth, type GrowthReport } from '../../e2e/leak/cdp-leak-probe';
import { GROWTH_LIMITS } from '../../e2e/leak/leak-limits';

const steady: GrowthReport = {
  cycles: 15,
  nodesPerCycle: 0,
  listenersPerCycle: 0,
  heapBytesPerCycle: 0,
};

describe('the verdict of the short leak check', () => {
  test('passes growth up to the limits and names each counter above them', () => {
    expect(judgeGrowth({ ...steady, ...GROWTH_LIMITS })).toEqual({ leaking: false, reasons: [] });

    const verdict = judgeGrowth({ ...steady, nodesPerCycle: 20, listenersPerCycle: 1 });
    expect(verdict.leaking).toBe(true);
    expect(verdict.reasons).toHaveLength(2);
  });

  test.each(['nodesPerCycle', 'listenersPerCycle'] as const)(
    'fails one %s with no other growth',
    counter => {
      const verdict = judgeGrowth({ ...steady, [counter]: 1 });
      expect(verdict.leaking).toBe(true);
      expect(verdict.reasons).toHaveLength(1);
    }
  );

  test('fails growth just above the node limit, which a wider limit would let pass', () => {
    expect(GROWTH_LIMITS.nodesPerCycle).toBe(0.5);
    expect(judgeGrowth({ ...steady, nodesPerCycle: 0.6 }).leaking).toBe(true);
  });

  test.each(['nodesPerCycle', 'listenersPerCycle'] as const)(
    'refuses a %s that is not finite instead of passing it as no growth',
    counter => {
      for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        expect(() => judgeGrowth({ ...steady, [counter]: value })).toThrow(/measured nothing/);
      }
    }
  );
});
