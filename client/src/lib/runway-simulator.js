function addUtcMonths(date, count) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1));
}

function toMonthKey(date) {
  return date.toISOString().slice(0, 7);
}

/**
 * Pure what-if runway calculator for founder scenario planning.
 */
export function simulateRunway({
  cashOnHand = 0,
  monthlyBurn = 0,
  burnChangePercent = 0,
  cashInjection = 0,
  now = new Date()
} = {}) {
  const baseCash = Number(cashOnHand) || 0;
  const baseBurn = Math.max(0, Number(monthlyBurn) || 0);
  const clampedBurnDeltaPct = Math.max(-80, Math.min(100, Number(burnChangePercent) || 0));
  const safeInjection = Math.max(0, Number(cashInjection) || 0);

  const projectedCash = Number((baseCash + safeInjection).toFixed(2));
  const projectedBurn = Number(Math.max(0, baseBurn * (1 + clampedBurnDeltaPct / 100)).toFixed(2));

  const baselineRunway = baseBurn > 0
    ? Number((Math.max(baseCash, 0) / baseBurn).toFixed(1))
    : baseCash > 0
      ? Infinity
      : 0;

  let projectedRunwayMonths;
  let estimatedDepletionMonth = null;

  if (projectedBurn === 0) {
    projectedRunwayMonths = projectedCash > 0 ? Infinity : 0;
  } else if (projectedCash <= 0) {
    projectedRunwayMonths = 0;
    estimatedDepletionMonth = toMonthKey(addUtcMonths(now, 0));
  } else {
    projectedRunwayMonths = Number((projectedCash / projectedBurn).toFixed(1));
    const monthsToDepletion = Math.min(240, Math.floor(projectedRunwayMonths));
    estimatedDepletionMonth = toMonthKey(addUtcMonths(now, monthsToDepletion));
  }

  const deltaMonths = Number.isFinite(projectedRunwayMonths) && Number.isFinite(baselineRunway)
    ? Number((projectedRunwayMonths - baselineRunway).toFixed(1))
    : null;

  const healthTone = projectedRunwayMonths === Infinity || projectedRunwayMonths > 6
    ? 'success'
    : projectedRunwayMonths > 3
      ? 'warning'
      : 'danger';

  return {
    projectedCash,
    projectedBurn,
    baselineRunwayMonths: baselineRunway,
    projectedRunwayMonths,
    deltaMonths,
    estimatedDepletionMonth,
    healthTone
  };
}

/**
 * Computes summary statistics from a dashboard monthly outflow trend series.
 */
export function computeTrendStats(trends = []) {
  const series = Array.isArray(trends) ? trends : [];
  if (!series.length) {
    return {
      average: 0,
      peak: null,
      latest: 0,
      previous: 0,
      monthOverMonthPct: null
    };
  }

  let total = 0;
  let peak = null;

  for (const point of series) {
    const amount = Number(point?.amount || 0);
    total += amount;
    if (!peak || amount > peak.amount) {
      peak = {
        label: point?.label || point?.month || 'Unknown',
        amount
      };
    }
  }

  const latest = Number(series[series.length - 1]?.amount || 0);
  const previous = series.length >= 2 ? Number(series[series.length - 2]?.amount || 0) : 0;
  const monthOverMonthPct = previous > 0
    ? Number((((latest - previous) / previous) * 100).toFixed(1))
    : null;

  return {
    average: Number((total / series.length).toFixed(2)),
    peak,
    latest,
    previous,
    monthOverMonthPct
  };
}
