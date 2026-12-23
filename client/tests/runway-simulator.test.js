import test from 'node:test';
import assert from 'node:assert/strict';

import { computeTrendStats, simulateRunway } from '../src/lib/runway-simulator.js';

test('simulateRunway calculates projected runway, delta, and depletion date accurately', () => {
  const now = new Date('2026-12-15T00:00:00.000Z');
  const scenario = simulateRunway({
    cashOnHand: 300000,
    monthlyBurn: 30000,
    burnChangePercent: -20,
    cashInjection: 60000,
    now
  });

  assert.equal(scenario.projectedCash, 360000);
  assert.equal(scenario.projectedBurn, 24000);
  assert.equal(scenario.baselineRunwayMonths, 10);
  assert.equal(scenario.projectedRunwayMonths, 15);
  assert.equal(scenario.deltaMonths, 5);
  assert.equal(scenario.estimatedDepletionMonth, '2028-03');
  assert.equal(scenario.healthTone, 'success');
});

test('simulateRunway handles zero burn, depleted cash, and critical runway thresholds', () => {
  const zeroBurn = simulateRunway({ cashOnHand: 50000, monthlyBurn: 0 });
  assert.equal(zeroBurn.projectedRunwayMonths, Infinity);
  assert.equal(zeroBurn.estimatedDepletionMonth, null);
  assert.equal(zeroBurn.healthTone, 'success');

  const depleted = simulateRunway({
    cashOnHand: -1000,
    monthlyBurn: 10000,
    now: new Date('2026-12-15T00:00:00.000Z')
  });
  assert.equal(depleted.projectedRunwayMonths, 0);
  assert.equal(depleted.estimatedDepletionMonth, '2026-12');
  assert.equal(depleted.healthTone, 'danger');

  const watch = simulateRunway({ cashOnHand: 100000, monthlyBurn: 20000 });
  assert.equal(watch.projectedRunwayMonths, 5);
  assert.equal(watch.healthTone, 'warning');
});

test('computeTrendStats computes average, peak, and month-over-month spend change', () => {
  const empty = computeTrendStats([]);
  assert.equal(empty.average, 0);
  assert.equal(empty.peak, null);
  assert.equal(empty.monthOverMonthPct, null);

  const stats = computeTrendStats([
    { label: 'Oct 2026', amount: 20000 },
    { label: 'Nov 2026', amount: 30000 },
    { label: 'Dec 2026', amount: 24000 }
  ]);

  assert.equal(stats.average, 24666.67);
  assert.deepEqual(stats.peak, { label: 'Nov 2026', amount: 30000 });
  assert.equal(stats.latest, 24000);
  assert.equal(stats.previous, 30000);
  assert.equal(stats.monthOverMonthPct, -20);
});
