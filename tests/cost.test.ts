import { describe, expect, it } from 'vitest';
import { estimateMonthlyCosts } from '../src/core';

describe('estimateMonthlyCosts', () => {
  it('computes positive monthly and annual savings when tokens shrink', () => {
    const results = estimateMonthlyCosts(4000, 3000, {
      sessionsPerDay: 500,
      turnsPerSession: 10,
      cacheHitRate: 0.5,
    });
    expect(results.length).toBeGreaterThanOrEqual(4);
    for (const row of results) {
      expect(row.beforeMonthlyUsd).toBeGreaterThan(row.afterMonthlyUsd);
      expect(row.monthlySavingsUsd).toBeCloseTo(row.beforeMonthlyUsd - row.afterMonthlyUsd, 6);
      expect(row.annualSavingsUsd).toBeCloseTo(row.monthlySavingsUsd * 12, 6);
      expect(row.savingsPercent).toBeCloseTo(25, 1);
    }
  });

  it('returns zero savings when before and after token counts match', () => {
    const results = estimateMonthlyCosts(1000, 1000);
    for (const row of results) {
      expect(row.monthlySavingsUsd).toBe(0);
    }
  });
});
