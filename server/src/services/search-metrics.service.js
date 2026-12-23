const MAX_SAMPLES_PER_ROUTE = 500;
const MAX_TRACKED_ROUTES = 100;
const OVERFLOW_ROUTE_KEY = '__other__';
const routeMetrics = new Map();

function createMetricEntry(routeKey) {
  return {
    route: routeKey,
    request_count: 0,
    success_count: 0,
    error_count: 0,
    total_duration_ms: 0,
    max_duration_ms: 0,
    // Fixed-size ring buffer avoids O(n) Array.shift() copies on every request.
    durations_ring: new Float64Array(MAX_SAMPLES_PER_ROUTE),
    sample_count: 0,
    write_index: 0,
    last_seen_at: null
  };
}

function ensureRouteMetric(routeKey) {
  const normalizedKey = String(routeKey || 'unknown');
  if (routeMetrics.has(normalizedKey)) {
    return routeMetrics.get(normalizedKey);
  }

  if (routeMetrics.size >= MAX_TRACKED_ROUTES) {
    if (!routeMetrics.has(OVERFLOW_ROUTE_KEY)) {
      routeMetrics.set(OVERFLOW_ROUTE_KEY, createMetricEntry(OVERFLOW_ROUTE_KEY));
    }
    return routeMetrics.get(OVERFLOW_ROUTE_KEY);
  }

  const entry = createMetricEntry(normalizedKey);
  routeMetrics.set(normalizedKey, entry);
  return entry;
}

function percentile(sortedValues, ratio) {
  if (sortedValues.length === 0) {
    return 0;
  }

  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil(sortedValues.length * ratio) - 1)
  );
  return sortedValues[index];
}

function recordSearchMetric({ routeKey, durationMs, statusCode }) {
  const metric = ensureRouteMetric(routeKey);
  const normalizedDurationMs = Number.isFinite(durationMs)
    ? Math.max(0, Number(durationMs.toFixed(3)))
    : 0;
  const normalizedStatusCode = Number.isInteger(statusCode) ? statusCode : 500;

  metric.request_count += 1;
  metric.total_duration_ms += normalizedDurationMs;
  metric.max_duration_ms = Math.max(metric.max_duration_ms, normalizedDurationMs);
  metric.last_seen_at = new Date().toISOString();

  if (normalizedStatusCode >= 500) {
    metric.error_count += 1;
  } else {
    metric.success_count += 1;
  }

  metric.durations_ring[metric.write_index] = normalizedDurationMs;
  metric.write_index = (metric.write_index + 1) % MAX_SAMPLES_PER_ROUTE;
  if (metric.sample_count < MAX_SAMPLES_PER_ROUTE) {
    metric.sample_count += 1;
  }
}

function getSearchMetricsSnapshot() {
  const routes = [...routeMetrics.values()]
    .map((metric) => {
      const activeSamples = metric.durations_ring.subarray(0, metric.sample_count);
      const sortedDurations = Float64Array.from(activeSamples).sort();
      const averageDuration = metric.request_count > 0
        ? Number((metric.total_duration_ms / metric.request_count).toFixed(3))
        : 0;

      return {
        route: metric.route,
        request_count: metric.request_count,
        success_count: metric.success_count,
        error_count: metric.error_count,
        avg_duration_ms: averageDuration,
        p50_duration_ms: percentile(sortedDurations, 0.5),
        p95_duration_ms: percentile(sortedDurations, 0.95),
        max_duration_ms: metric.max_duration_ms,
        last_seen_at: metric.last_seen_at
      };
    })
    .sort((left, right) => left.route.localeCompare(right.route));

  return {
    generated_at: new Date().toISOString(),
    route_count: routes.length,
    routes
  };
}

function resetSearchMetrics() {
  routeMetrics.clear();
}

module.exports = {
  MAX_SAMPLES_PER_ROUTE,
  MAX_TRACKED_ROUTES,
  getSearchMetricsSnapshot,
  recordSearchMetric,
  resetSearchMetrics
};
