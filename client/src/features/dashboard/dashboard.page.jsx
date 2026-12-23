import { deferEffect } from '../../lib/defer-effect';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { getDashboardSnapshot } from './dashboard.api';
import { getDashboardInvalidationStamp, markDashboardSnapshotStale } from './dashboard.cache';
import BudgetConfigDialog from './budget-config-dialog';
import { pageCache } from '../../services/page-cache';
import { prefetchRoute } from '../../app/route-loaders';
import { AccessibleChartFigure } from '../../components/ui/accessibility';
import { getNextMenuIndex, prefersReducedMotion } from '../../lib/accessibility';
import { computeTrendStats, simulateRunway } from '../../lib/runway-simulator';
import '../../styles/dashboard.css';

// ── Module-level SWR-style cache ──────────────────────────────────────────────
// Survives component unmount/remount (i.e. page navigation) so we can serve
// cached data instantly and revalidate silently in the background.
const CACHE_TTL_MS = 60_000;

const CATEGORY_COLORS = ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#0891b2', '#64748b'];
const TREND_WINDOW_OPTIONS = [
  { value: 3, label: '3M' },
  { value: 6, label: '6M' },
  { value: 12, label: '12M' }
];
const CATEGORY_BREAKDOWN_OPTIONS = [
  {
    value: 'all_time',
    label: 'All time',
    subtitle: 'Top expenditure categories across all recorded expenses'
  },
  {
    value: 'this_month',
    label: 'This month',
    subtitle: 'Top expenditure categories this month'
  },
  {
    value: 'last_3_months',
    label: 'Last 3 months',
    subtitle: 'Top expenditure categories over the last 3 months'
  },
  {
    value: 'last_6_months',
    label: 'Last 6 months',
    subtitle: 'Top expenditure categories over the last 6 months'
  },
  {
    value: 'last_12_months',
    label: 'Last 12 months',
    subtitle: 'Top expenditure categories over the last 12 months'
  }
];

function getCategoryBreakdownOption(value) {
  return CATEGORY_BREAKDOWN_OPTIONS.find((option) => option.value === value) || CATEGORY_BREAKDOWN_OPTIONS[0];
}

// Intl constructors are expensive; reuse formatters across renders.
const currencyFormatters = new Map();

function getCurrencyFormatter(maximumFractionDigits) {
  let formatter = currencyFormatters.get(maximumFractionDigits);

  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits
    });
    currencyFormatters.set(maximumFractionDigits, formatter);
  }

  return formatter;
}

const monthFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC'
});

function formatCurrency(value, options = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return options.fallback || 'Not configured';
  }

  return getCurrencyFormatter(options.maximumFractionDigits ?? 0).format(Number(value));
}

function formatCompactAxisCurrency(value) {
  const numeric = Number(value || 0);
  if (Math.abs(numeric) >= 1_000_000) {
    return `$${(numeric / 1_000_000).toFixed(1)}M`;
  }
  if (Math.abs(numeric) >= 1_000) {
    return `$${Math.round(numeric / 1_000)}k`;
  }
  return `$${numeric}`;
}

function sumCategoryAmounts(items = []) {
  return items.reduce((sum, item) => sum + Number(item.amount || 0), 0);
}

function formatMonthKey(monthKey) {
  if (!monthKey) {
    return 'Unknown';
  }

  return monthFormatter.format(new Date(`${monthKey}-01T00:00:00.000Z`));
}

function renderChartTooltip(value, name) {
  return [formatCurrency(value, { maximumFractionDigits: 0 }), name];
}

function EmptyState({ title, body, action }) {
  return (
    <div className="finance-empty-state">
      <strong>{title}</strong>
      <p>{body}</p>
      {action || null}
    </div>
  );
}

function DashboardPage({
  activeOrganizationId,
  status,
  token,
  user
}) {
  const navigate = useNavigate();
  const organizations = user?.organizations || [];

  const [months, setMonths] = useState(6);
  const [categoryBreakdownWindow, setCategoryBreakdownWindow] = useState('all_time');
  const [categoryBreakdownMenuOpen, setCategoryBreakdownMenuOpen] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [loadingSnapshot, setLoadingSnapshot] = useState(true);
  const [error, setError] = useState('');
  const [refreshCounter, setRefreshCounter] = useState(0);

  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [burnChangePercent, setBurnChangePercent] = useState(-15);
  const [cashInjection, setCashInjection] = useState(0);
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);

  const categoryBreakdownMenuRef = useRef(null);
  const categoryBreakdownTriggerRef = useRef(null);
  const categoryBreakdownItemRefs = useRef([]);
  const reducedMotion = prefersReducedMotion();

  const organization = snapshot?.organization
    || organizations.find((item) => item.id === activeOrganizationId)
    || null;
  const organizationId = organization?.id || activeOrganizationId || '';
  const activeRole = organizations.find((item) => item.id === organizationId)?.role || organization?.role || 'member';
  const canManageBudgets = ['founder', 'co-founder', 'admin'].includes(activeRole);
  const selectedCategoryBreakdownOption = getCategoryBreakdownOption(categoryBreakdownWindow);

  const dashboardState = loadingSnapshot && !snapshot
    ? 'loading'
    : snapshot?.dashboard_state || 'unavailable';
  const snapshotReady = dashboardState === 'ready' || dashboardState === 'no_history';
  const busy = loadingSnapshot && !snapshot;

  const metricFallback = busy ? 'Loading...' : 'Unavailable';
  const categoryBreakdownItems = useMemo(
    () => snapshot?.category_breakdown || [],
    [snapshot?.category_breakdown]
  );
  const categoryBreakdownTotal = useMemo(
    () => sumCategoryAmounts(categoryBreakdownItems),
    [categoryBreakdownItems]
  );
  const topVendors = useMemo(
    () => snapshot?.top_vendors || [],
    [snapshot?.top_vendors]
  );
  const topVendorsTotal = useMemo(
    () => topVendors.reduce((sum, item) => sum + Number(item.amount || 0), 0),
    [topVendors]
  );
  const budgetAlerts = useMemo(
    () => snapshot?.budget_alerts || [],
    [snapshot?.budget_alerts]
  );
  const spikeAlerts = useMemo(
    () => snapshot?.spike_alerts || [],
    [snapshot?.spike_alerts]
  );
  const trendStats = useMemo(
    () => computeTrendStats(snapshot?.trends),
    [snapshot?.trends]
  );

  const currentMonthExpenseTotal = snapshot?.metrics?.current_month_expense_total ?? 0;
  const currentMonthRevenue = snapshot?.metrics?.monthly_revenue ?? 0;
  const cashOnHand = snapshot?.metrics?.cash_on_hand ?? null;
  const displayMonthlyBurn = snapshot?.metrics?.monthly_burn ?? null;
  const displayRunwayMonths = snapshot?.metrics?.runway_months ?? null;
  const monthlyBurnSource = snapshot?.metrics?.monthly_burn_source;
  const historicalBurnMonthCount = snapshot?.metrics?.historical_month_count ?? 0;
  const estimatedDepletionMonth = snapshot?.metrics?.estimated_depletion_month;
  const hasHistoricalBurn = historicalBurnMonthCount > 0 && monthlyBurnSource === 'historical';
  const openEndedRunway = hasHistoricalBurn && displayMonthlyBurn === 0 && Number(cashOnHand || 0) > 0;
  const depletedCashWithoutBurn = hasHistoricalBurn && displayMonthlyBurn === 0 && Number(cashOnHand || 0) <= 0;

  const burnStatusLabel = snapshotReady
    ? (
        hasHistoricalBurn
          ? `Trailing ${historicalBurnMonthCount} ${historicalBurnMonthCount === 1 ? 'month' : 'months'}`
          : 'No completed month yet'
      )
    : '...';
  const runwayStatusLabel = !snapshotReady
    ? 'Calculating forecast...'
    : estimatedDepletionMonth
      ? `Estimated depletion: ${formatMonthKey(estimatedDepletionMonth)}`
      : openEndedRunway
        ? 'No burn detected across recent historical months'
        : depletedCashWithoutBurn
          ? 'Cash balance is already depleted'
          : currentMonthExpenseTotal > 0
            ? 'Runway appears after your first completed expense month'
            : 'Add expenses to generate a runway forecast';

  const runwayTone = openEndedRunway
    ? 'success'
    : displayRunwayMonths == null
      ? 'neutral'
      : displayRunwayMonths <= 3
        ? 'danger'
        : displayRunwayMonths <= 6
          ? 'warning'
          : 'success';

  const runwayStrokeColor = runwayTone === 'danger'
    ? 'var(--accent-red)'
    : runwayTone === 'warning'
      ? 'var(--accent-amber)'
      : 'var(--accent-green)';

  const simulatedScenario = useMemo(
    () => simulateRunway({
      cashOnHand: cashOnHand ?? 0,
      monthlyBurn: displayMonthlyBurn ?? 0,
      burnChangePercent,
      cashInjection
    }),
    [cashOnHand, displayMonthlyBurn, burnChangePercent, cashInjection]
  );

  const handleManualRefresh = useCallback(() => {
    if (!organizationId) return;
    markDashboardSnapshotStale(organizationId);
    pageCache.bustNs('dashboard');
    setRefreshCounter((value) => value + 1);
  }, [organizationId]);

  useEffect(() => {
    if (!categoryBreakdownMenuOpen) {
      return undefined;
    }

    const activeIndex = Math.max(
      0,
      CATEGORY_BREAKDOWN_OPTIONS.findIndex((option) => option.value === categoryBreakdownWindow)
    );
    categoryBreakdownItemRefs.current[activeIndex]?.focus();

    function handlePointerDown(event) {
      if (!categoryBreakdownMenuRef.current?.contains(event.target)) {
        setCategoryBreakdownMenuOpen(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setCategoryBreakdownMenuOpen(false);
        categoryBreakdownTriggerRef.current?.focus();
      }
    }

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [categoryBreakdownMenuOpen, categoryBreakdownWindow]);

  function handleMenuKeyDown(event, index) {
    if (event.key === 'Tab') {
      setCategoryBreakdownMenuOpen(false);
      return;
    }

    const nextIndex = getNextMenuIndex(index, event.key, CATEGORY_BREAKDOWN_OPTIONS.length);
    if (nextIndex !== -1) {
      event.preventDefault();
      categoryBreakdownItemRefs.current[nextIndex]?.focus();
    }
  }

  useEffect(() => deferEffect(() => {
    if (!token) {
      setSnapshot(null);
      setLoadingSnapshot(false);
      return;
    }

    let isActive = true;
    const cacheKey = `${activeOrganizationId}:${months}:${categoryBreakdownWindow}`;
    const cached = pageCache.get('dashboard', cacheKey);
    const invalidationStamp = getDashboardInvalidationStamp(activeOrganizationId);

    if (cached && cached.ts >= invalidationStamp) {
      setSnapshot(cached.data);
      setLoadingSnapshot(false);

      if (Date.now() - cached.ts < CACHE_TTL_MS) return;
    }

    async function loadSnapshot() {
      try {
        if (!cached) setLoadingSnapshot(true);
        setError('');

        const result = await getDashboardSnapshot({
          token,
          organizationId: activeOrganizationId,
          months,
          categoryWindow: categoryBreakdownWindow
        });

        if (isActive) {
          pageCache.set('dashboard', cacheKey, result);
          setSnapshot(result);
        }
      } catch (requestError) {
        if (isActive && !cached) {
          setError(requestError.message);
        }
      } finally {
        if (isActive) {
          setLoadingSnapshot(false);
        }
      }
    }

    loadSnapshot();

    return () => {
      isActive = false;
    };
  }), [months, categoryBreakdownWindow, activeOrganizationId, token, refreshCounter]);

  const categoryChartRows = useMemo(
    () => categoryBreakdownItems.map((item) => {
      const pct = categoryBreakdownTotal > 0
        ? `${((Number(item.amount) / categoryBreakdownTotal) * 100).toFixed(1)}%`
        : '0.0%';
      return [item.category, formatCurrency(item.amount, { maximumFractionDigits: 0 }), pct];
    }),
    [categoryBreakdownItems, categoryBreakdownTotal]
  );

  const trendChartRows = useMemo(
    () => (snapshot?.trends || []).map((point) => [
      point.label || point.month || 'Month',
      formatCurrency(point.amount, { maximumFractionDigits: 0 })
    ]),
    [snapshot?.trends]
  );

  if (!organizationId && !loadingSnapshot) {
    return (
      <div className="premium-empty-state">
        <h1 className="premium-empty-title">No Workspace Selected</h1>
        <p className="premium-empty-subtitle">Please select an organization from the top right to view insights.</p>
      </div>
    );
  }

  const totalAlertCount = budgetAlerts.length + spikeAlerts.length;
  const burnDeltaPct = trendStats.monthOverMonthPct;
  const burnImproved = burnDeltaPct !== null && burnDeltaPct <= 0;

  return (
    <div className="premium-dashboard-container">
      <BudgetConfigDialog
        open={budgetModalOpen}
        onClose={() => setBudgetModalOpen(false)}
        onSaved={handleManualRefresh}
        token={token}
        organizationId={organizationId}
        canEdit={canManageBudgets}
      />

      <div className="dashboard-page-header">
        <div>
          <h1 className="dashboard-page-title">Financial Overview</h1>
          <p className="dashboard-page-subtitle">
            {organization?.name ? `${organization.name} · ` : ''}
            Live cash position, trailing burn trajectory, top vendors, and proactive budget alerts.
          </p>
        </div>

        <div className="dashboard-header-actions">
          <button
            type="button"
            className={`dashboard-action-btn ${simulatorOpen ? 'is-active' : ''}`}
            aria-expanded={simulatorOpen}
            aria-controls="runway-simulator-panel"
            onClick={() => setSimulatorOpen((open) => !open)}
          >
            Runway Simulator
          </button>
          <button
            type="button"
            className="dashboard-action-btn"
            onClick={() => setBudgetModalOpen(true)}
          >
            Budgets &amp; Cash
          </button>
          <button
            type="button"
            className="dashboard-action-btn dashboard-action-btn--primary"
            onMouseEnter={() => prefetchRoute('/finance')}
            onFocus={() => prefetchRoute('/finance')}
            onClick={() => navigate('/finance')}
          >
            + Record Entry
          </button>
        </div>
      </div>

      {status && <p className="notice finance-banner" role="status" aria-live="polite">{status}</p>}
      {error && <p className="error finance-banner" role="alert">{error}</p>}

      {/* ── KPI Hero Strip ──────────────────────────────────────────────── */}
      <div className="premium-hero-grid">
        {/* Cash Balance Card */}
        <section className="premium-card premium-kpi-card premium-kpi-card--cash" aria-label="Cash Balance">
          <div className="premium-kpi-head">
            <span className="premium-label">Cash Balance</span>
            <span className="premium-badge">Live Ledger</span>
          </div>
          {busy ? (
            <div className="spark-skeleton spark-skeleton--hero" aria-hidden="true" />
          ) : (
            <div
              className="premium-hero-value"
              style={{
                color: snapshotReady && cashOnHand != null
                  ? (Number(cashOnHand) < 0 ? 'var(--accent-red)' : 'var(--accent-green)')
                  : 'var(--text-primary)'
              }}
            >
              {snapshotReady
                ? formatCurrency(snapshot.metrics.cash_on_hand, { fallback: '$0' })
                : metricFallback}
            </div>
          )}
          <div className="premium-hero-meta">
            {snapshotReady && currentMonthRevenue > 0 ? (
              <span className="premium-badge success">
                +{formatCurrency(currentMonthRevenue)} revenue this mo
              </span>
            ) : snapshotReady && !snapshot?.config?.cash_configured ? (
              <button
                type="button"
                className="premium-inline-cta"
                onClick={() => setBudgetModalOpen(true)}
              >
                Set opening cash baseline →
              </button>
            ) : (
              <span className="premium-badge">Baseline synced</span>
            )}
            {snapshotReady && currentMonthExpenseTotal > 0 && (
              <span className="premium-badge">
                {formatCurrency(currentMonthExpenseTotal)} spent this mo
              </span>
            )}
          </div>
        </section>

        {/* Monthly Net Burn Card */}
        <section className="premium-card premium-kpi-card" aria-label="Total Net Burn">
          <div className="premium-kpi-head">
            <span className="premium-label">Monthly Net Burn</span>
            <span className="premium-badge">{burnStatusLabel}</span>
          </div>
          {busy ? (
            <div className="spark-skeleton spark-skeleton--hero" aria-hidden="true" />
          ) : (
            <div className="premium-hero-value">
              {snapshotReady ? formatCurrency(displayMonthlyBurn, { fallback: 'Pending' }) : metricFallback}
            </div>
          )}
          <div className="premium-hero-meta">
            {snapshotReady && burnDeltaPct !== null ? (
              <span className={`premium-badge ${burnImproved ? 'success' : 'danger'}`}>
                {burnDeltaPct > 0 ? '+' : ''}{burnDeltaPct}% spend vs last mo
              </span>
            ) : (
              <span className="premium-badge">Awaiting trend delta</span>
            )}
            <span className={`premium-badge ${runwayTone !== 'neutral' ? runwayTone : ''}`}>
              {openEndedRunway
                ? 'No active burn'
                : snapshotReady && displayRunwayMonths != null
                  ? (displayRunwayMonths <= 3
                      ? 'Critical Runway'
                      : displayRunwayMonths <= 6
                        ? 'Watch Runway'
                        : 'Runway Healthy')
                  : 'Awaiting forecast'}
            </span>
          </div>
        </section>

        {/* Cash Runway Ring Card */}
        <section className="premium-card premium-runway-card" aria-labelledby="dashboard-runway-heading">
          <div className="premium-runway-row">
            <div
              className="premium-runway-circle"
              role="img"
              aria-label={
                openEndedRunway
                  ? 'Cash runway: infinite months'
                  : snapshotReady && displayRunwayMonths != null
                    ? `Cash runway: ${Number(displayRunwayMonths).toFixed(0)} months`
                    : 'Cash runway: pending'
              }
            >
              <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false" className="premium-runway-svg">
                <circle cx="50" cy="50" r="44" fill="none" stroke="var(--border)" strokeWidth="7" />
                <circle
                  cx="50"
                  cy="50"
                  r="44"
                  fill="none"
                  stroke={runwayStrokeColor}
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray="276.46"
                  strokeDashoffset={
                    openEndedRunway
                      ? 0
                      : 276.46 - (276.46 * Math.min(displayRunwayMonths || 0, 12) / 12)
                  }
                  style={{ transition: 'stroke-dashoffset 0.8s ease' }}
                />
              </svg>
              <div className="premium-runway-text" aria-hidden="true">
                <strong>
                  {openEndedRunway
                    ? '∞'
                    : snapshotReady && displayRunwayMonths != null
                      ? Number(displayRunwayMonths).toFixed(0)
                      : '—'}
                </strong>
                <span>{openEndedRunway || (snapshotReady && displayRunwayMonths != null) ? 'Months' : 'Pending'}</span>
              </div>
            </div>

            <div className="premium-runway-details">
              <h2 id="dashboard-runway-heading" className="premium-runway-heading">Cash Runway</h2>
              <p className="premium-runway-copy">{runwayStatusLabel}</p>
              {snapshotReady && (
                <button
                  type="button"
                  className="premium-inline-cta"
                  onClick={() => setSimulatorOpen((open) => !open)}
                >
                  {simulatorOpen ? 'Hide scenario planner' : 'Model what-if scenario →'}
                </button>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* ── Interactive Runway What-If Simulator ───────────────────────── */}
      {simulatorOpen && snapshotReady && (
        <section
          id="runway-simulator-panel"
          className="premium-card simulator-panel"
          aria-labelledby="runway-simulator-heading"
        >
          <div className="simulator-header">
            <div>
              <h2 id="runway-simulator-heading" className="premium-card-title">Runway &amp; Burn What-If Simulator</h2>
              <p className="premium-card-subtitle">
                Model cost reductions or new funding rounds without modifying your ledger.
              </p>
            </div>
            <button
              type="button"
              className="dashboard-action-btn"
              onClick={() => {
                setBurnChangePercent(0);
                setCashInjection(0);
              }}
            >
              Reset to Live
            </button>
          </div>

          <div className="simulator-grid">
            <div className="simulator-controls">
              <div className="simulator-control">
                <div className="simulator-control-label">
                  <label htmlFor="sim-burn-slider">Monthly Burn Adjustment</label>
                  <strong>{burnChangePercent > 0 ? '+' : ''}{burnChangePercent}%</strong>
                </div>
                <input
                  id="sim-burn-slider"
                  type="range"
                  min="-40"
                  max="40"
                  step="5"
                  value={burnChangePercent}
                  onChange={(event) => setBurnChangePercent(Number(event.target.value))}
                />
                <div className="simulator-scale" aria-hidden="true">
                  <span>-40% cut</span>
                  <span>Current</span>
                  <span>+40% scale</span>
                </div>
              </div>

              <div className="simulator-control">
                <div className="simulator-control-label">
                  <label htmlFor="sim-cash-slider">New Funding / Cash Injection</label>
                  <strong>+{formatCurrency(cashInjection)}</strong>
                </div>
                <input
                  id="sim-cash-slider"
                  type="range"
                  min="0"
                  max="250000"
                  step="10000"
                  value={cashInjection}
                  onChange={(event) => setCashInjection(Number(event.target.value))}
                />
                <div className="simulator-scale" aria-hidden="true">
                  <span>$0</span>
                  <span>+$125k</span>
                  <span>+$250k</span>
                </div>
              </div>
            </div>

            <div className="simulator-outcomes" aria-live="polite">
              <div className="simulator-outcome-box">
                <span>Projected Cash</span>
                <strong>{formatCurrency(simulatedScenario.projectedCash)}</strong>
              </div>
              <div className="simulator-outcome-box">
                <span>Projected Burn</span>
                <strong>{formatCurrency(simulatedScenario.projectedBurn)}/mo</strong>
              </div>
              <div className="simulator-outcome-box simulator-outcome-box--highlight">
                <span>Projected Runway</span>
                <strong>
                  {simulatedScenario.projectedRunwayMonths === Infinity
                    ? '∞ months'
                    : `${simulatedScenario.projectedRunwayMonths} mo`}
                </strong>
                {simulatedScenario.deltaMonths !== null && simulatedScenario.deltaMonths !== 0 && (
                  <span className={`premium-badge ${simulatedScenario.deltaMonths > 0 ? 'success' : 'danger'}`}>
                    {simulatedScenario.deltaMonths > 0 ? '+' : ''}{simulatedScenario.deltaMonths} mo vs current
                  </span>
                )}
              </div>
              <div className="simulator-outcome-box">
                <span>Est. Depletion</span>
                <strong>
                  {simulatedScenario.estimatedDepletionMonth
                    ? formatMonthKey(simulatedScenario.estimatedDepletionMonth)
                    : 'No depletion'}
                </strong>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ── Primary Charts Row ─────────────────────────────────────────── */}
      <div className="premium-second-row">
        <section className="premium-card premium-chart-card" aria-labelledby="dashboard-expense-heading">
          <div className="premium-card-header">
            <div>
              <h2 id="dashboard-expense-heading" className="premium-card-title">Expense Breakdown</h2>
              <p className="premium-card-subtitle">{selectedCategoryBreakdownOption.subtitle}</p>
            </div>
            <div ref={categoryBreakdownMenuRef} className="premium-menu">
              <button
                ref={categoryBreakdownTriggerRef}
                id="expense-breakdown-range-trigger"
                className="premium-range-trigger"
                type="button"
                aria-haspopup="menu"
                aria-controls="expense-breakdown-range-menu"
                aria-expanded={categoryBreakdownMenuOpen}
                aria-label={`Change expense breakdown range (current: ${selectedCategoryBreakdownOption.label})`}
                onClick={() => setCategoryBreakdownMenuOpen((current) => !current)}
              >
                <span>{selectedCategoryBreakdownOption.label}</span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
              {categoryBreakdownMenuOpen && (
                <div
                  id="expense-breakdown-range-menu"
                  className="premium-menu-popover"
                  role="menu"
                  aria-labelledby="expense-breakdown-range-trigger"
                >
                  {CATEGORY_BREAKDOWN_OPTIONS.map((option, index) => (
                    <button
                      key={option.value}
                      ref={(node) => { categoryBreakdownItemRefs.current[index] = node; }}
                      type="button"
                      role="menuitemradio"
                      aria-checked={option.value === categoryBreakdownWindow}
                      className={`premium-menu-item ${option.value === categoryBreakdownWindow ? 'is-active' : ''}`.trim()}
                      onKeyDown={(event) => handleMenuKeyDown(event, index)}
                      onClick={() => {
                        setCategoryBreakdownWindow(option.value);
                        setCategoryBreakdownMenuOpen(false);
                        categoryBreakdownTriggerRef.current?.focus();
                      }}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {busy || !snapshotReady ? (
            <div className="spark-skeleton-panel" role="status" aria-live="polite">
              <div className="spark-skeleton spark-skeleton--circle" aria-hidden="true" />
              <div className="spark-skeleton-lines" aria-hidden="true">
                <div className="spark-skeleton spark-skeleton--line" />
                <div className="spark-skeleton spark-skeleton--line" />
                <div className="spark-skeleton spark-skeleton--line" />
              </div>
              <span className="sr-only">Loading category mix...</span>
            </div>
          ) : !categoryBreakdownItems.length ? (
            <EmptyState
              title="No expenses in this range"
              body="Try a wider date range like All time or Last 12 months to see category distribution."
            />
          ) : (
            <div className="premium-donut-layout">
              <div className="premium-donut-container">
                <AccessibleChartFigure
                  label={`Expense breakdown chart for ${selectedCategoryBreakdownOption.label}`}
                  summary={`Total expenses ${formatCurrency(categoryBreakdownTotal, { maximumFractionDigits: 0 })} across ${categoryBreakdownItems.length} categories.`}
                  columns={['Category', 'Amount', 'Share']}
                  rows={categoryChartRows}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart accessibilityLayer={false} tabIndex={-1}>
                      <Pie
                        data={categoryBreakdownItems}
                        dataKey="amount"
                        nameKey="category"
                        innerRadius={70}
                        outerRadius={94}
                        paddingAngle={2}
                        stroke="none"
                        isAnimationActive={!reducedMotion}
                      >
                        {categoryBreakdownItems.map((entry, index) => (
                          <Cell key={entry.category} fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={renderChartTooltip}
                        contentStyle={{
                          background: 'var(--card)',
                          border: '1px solid var(--border-strong)',
                          borderRadius: '8px',
                          color: 'var(--text-primary)'
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </AccessibleChartFigure>
                <div className="premium-donut-center" aria-hidden="true">
                  <span>{selectedCategoryBreakdownOption.label}</span>
                  <strong>{formatCurrency(categoryBreakdownTotal, { maximumFractionDigits: 0 })}</strong>
                </div>
              </div>

              <div className="premium-legend">
                {categoryBreakdownItems.slice(0, 5).map((item, idx) => {
                  const pctNum = categoryBreakdownTotal > 0
                    ? (Number(item.amount) / categoryBreakdownTotal) * 100
                    : 0;
                  const color = CATEGORY_COLORS[idx % CATEGORY_COLORS.length];

                  return (
                    <div key={item.category} className="premium-legend-item">
                      <div className="premium-legend-top">
                        <div className="premium-legend-label">
                          <div className="premium-legend-dot" aria-hidden="true" style={{ background: color }} />
                          <span>{item.category}</span>
                        </div>
                        <div className="premium-legend-value">
                          <strong>{formatCurrency(item.amount, { maximumFractionDigits: 0 })}</strong>
                          <span>{pctNum.toFixed(1)}%</span>
                        </div>
                      </div>
                      <div className="premium-legend-bar" aria-hidden="true">
                        <div
                          className="premium-legend-bar-fill"
                          style={{ width: `${Math.max(2, Math.min(100, pctNum))}%`, background: color }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <section className="premium-card premium-chart-card" aria-labelledby="dashboard-burn-heading">
          <div className="premium-card-header">
            <div>
              <h2 id="dashboard-burn-heading" className="premium-card-title">Monthly Burn Rate</h2>
              <p className="premium-card-subtitle">Trailing {months}-month outflow trajectory</p>
            </div>
            <div className="dashboard-segmented" role="group" aria-label="Monthly burn timeframe">
              {TREND_WINDOW_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`dashboard-segmented-btn ${months === option.value ? 'is-active' : ''}`}
                  aria-pressed={months === option.value}
                  onClick={() => setMonths(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {busy || !snapshotReady ? (
            <div className="spark-skeleton-panel spark-skeleton-panel--chart" role="status" aria-live="polite">
              <div className="spark-skeleton spark-skeleton--chart" aria-hidden="true" />
              <span className="sr-only">Loading trends...</span>
            </div>
          ) : (
            <>
              <div className="premium-trend-chart-wrap">
                <AccessibleChartFigure
                  label="Monthly burn rate trend chart"
                  summary={`Trailing ${months}-month recorded monthly outflow.`}
                  columns={['Month', 'Monthly Outflow']}
                  rows={trendChartRows}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={snapshot.trends}
                      accessibilityLayer={false}
                      tabIndex={-1}
                      margin={{ top: 16, right: 18, left: 4, bottom: 4 }}
                    >
                      <defs>
                        <linearGradient id="burnArea" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="var(--accent-blue)" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="var(--accent-blue)" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                      <XAxis
                        dataKey="label"
                        tickLine={false}
                        axisLine={false}
                        interval={months <= 6 ? 0 : 'preserveStartEnd'}
                        padding={{ left: 10, right: 10 }}
                        tick={{ fill: 'var(--text-secondary)', fontSize: 11, fontWeight: 500 }}
                        dy={8}
                      />
                      <YAxis
                        tickLine={false}
                        axisLine={false}
                        width={52}
                        tickFormatter={formatCompactAxisCurrency}
                        tick={{ fill: 'var(--text-secondary)', fontSize: 11 }}
                      />
                      <Tooltip
                        cursor={{ stroke: 'var(--border-strong)', strokeWidth: 1, strokeDasharray: '4 4' }}
                        formatter={renderChartTooltip}
                        contentStyle={{
                          background: 'var(--card)',
                          border: '1px solid var(--border-strong)',
                          borderRadius: '8px',
                          color: 'var(--text-primary)'
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="amount"
                        stroke="var(--accent-blue)"
                        strokeWidth={3}
                        fill="url(#burnArea)"
                        name="Monthly Outflow"
                        dot={{ r: 4, strokeWidth: 2, fill: 'var(--card)', stroke: 'var(--accent-blue)' }}
                        activeDot={{ r: 6, fill: 'var(--accent-blue)', stroke: 'var(--card)', strokeWidth: 2 }}
                        isAnimationActive={!reducedMotion}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </AccessibleChartFigure>
              </div>
              <div className="premium-trend-footer">
                <span>
                  Window avg: <strong>{formatCurrency(trendStats.average)}/mo</strong>
                </span>
                {trendStats.peak && (
                  <span>
                    Peak: <strong>{formatCurrency(trendStats.peak.amount)}</strong> ({trendStats.peak.label})
                  </span>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* ── Intelligence Row: Top Vendors & Proactive Alerts ───────────── */}
      <div className="premium-third-row">
        <section className="premium-card premium-chart-card" aria-labelledby="dashboard-vendors-heading">
          <div className="premium-card-header">
            <div>
              <h2 id="dashboard-vendors-heading" className="premium-card-title">Top Vendors by Spend</h2>
              <p className="premium-card-subtitle">Largest counterparties over the last {months} months</p>
            </div>
            <button
              type="button"
              className="premium-inline-cta"
              onMouseEnter={() => prefetchRoute('/transactions')}
              onFocus={() => prefetchRoute('/transactions')}
              onClick={() => navigate('/transactions')}
            >
              View ledger →
            </button>
          </div>

          {busy || !snapshotReady ? (
            <div className="spark-skeleton-lines" role="status" aria-live="polite">
              <div className="spark-skeleton spark-skeleton--line" aria-hidden="true" />
              <div className="spark-skeleton spark-skeleton--line" aria-hidden="true" />
              <div className="spark-skeleton spark-skeleton--line" aria-hidden="true" />
              <span className="sr-only">Loading top vendors...</span>
            </div>
          ) : !topVendors.length ? (
            <EmptyState
              title="No vendor spend recorded yet"
              body="Once expenses or payroll entries are logged, your top counterparties will appear here."
            />
          ) : (
            <ul className="vendor-rank-list">
              {topVendors.map((item, idx) => {
                const share = topVendorsTotal > 0 ? (Number(item.amount) / topVendorsTotal) * 100 : 0;
                return (
                  <li key={item.vendor} className="vendor-rank-item">
                    <button
                      type="button"
                      className="vendor-rank-button"
                      onClick={() => navigate(`/transactions?vendor=${encodeURIComponent(item.vendor)}`)}
                      aria-label={`View transactions for ${item.vendor}, total ${formatCurrency(item.amount)}`}
                    >
                      <div className="vendor-rank-row">
                        <span className="vendor-rank-index">{idx + 1}</span>
                        <span className="vendor-rank-name">{item.vendor}</span>
                        <span className="vendor-rank-amount">{formatCurrency(item.amount)}</span>
                        <span className="vendor-rank-share">{share.toFixed(0)}%</span>
                      </div>
                      <div className="vendor-rank-track" aria-hidden="true">
                        <div
                          className="vendor-rank-fill"
                          style={{ width: `${Math.max(4, Math.min(100, share))}%` }}
                        />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="premium-card premium-chart-card" aria-labelledby="dashboard-alerts-heading">
          <div className="premium-card-header">
            <div>
              <h2 id="dashboard-alerts-heading" className="premium-card-title">
                Budget &amp; Anomaly Radar
              </h2>
              <p className="premium-card-subtitle">
                {totalAlertCount > 0
                  ? `${totalAlertCount} active signal${totalAlertCount === 1 ? '' : 's'} requiring attention this month`
                  : 'Automated threshold and spend-spike monitoring'}
              </p>
            </div>
            <button
              type="button"
              className="premium-inline-cta"
              onClick={() => setBudgetModalOpen(true)}
            >
              Configure caps →
            </button>
          </div>

          {busy || !snapshotReady ? (
            <div className="spark-skeleton-lines" role="status" aria-live="polite">
              <div className="spark-skeleton spark-skeleton--line" aria-hidden="true" />
              <div className="spark-skeleton spark-skeleton--line" aria-hidden="true" />
              <span className="sr-only">Loading budget alerts...</span>
            </div>
          ) : totalAlertCount === 0 ? (
            <EmptyState
              title="All Clear"
              body={
                snapshot?.config?.budgets_configured
                  ? 'Every monitored category is comfortably within its monthly cap with no unusual spend spikes.'
                  : 'Set monthly category budgets to unlock real-time threshold warnings and variance tracking.'
              }
              action={
                !snapshot?.config?.budgets_configured ? (
                  <button
                    type="button"
                    className="dashboard-action-btn"
                    onClick={() => setBudgetModalOpen(true)}
                  >
                    Add Monthly Budgets
                  </button>
                ) : null
              }
            />
          ) : (
            <div className="radar-stack">
              {budgetAlerts.map((alert) => {
                const isExceeded = alert.status === 'exceeded';
                const clampedPct = Math.max(0, Math.min(100, Number(alert.percent_used || 0)));
                return (
                  <div
                    key={`budget-${alert.category}`}
                    className={`radar-alert-card ${isExceeded ? 'is-exceeded' : 'is-warning'}`}
                  >
                    <div className="radar-alert-top">
                      <div className="radar-alert-title-group">
                        <strong>{alert.category}</strong>
                        <span className={`premium-badge ${isExceeded ? 'danger' : 'warning'}`}>
                          {isExceeded ? 'Exceeded' : 'Near Cap'} · {Number(alert.percent_used).toFixed(0)}%
                        </span>
                      </div>
                      <div className="radar-alert-numbers">
                        <strong>{formatCurrency(alert.current_spend)}</strong>
                        <span> / {formatCurrency(alert.monthly_limit)}</span>
                      </div>
                    </div>
                    <div
                      className="radar-progress-track"
                      role="progressbar"
                      aria-label={`${alert.category} monthly budget utilization`}
                      aria-valuenow={Math.round(Number(alert.percent_used || 0))}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className={`radar-progress-fill ${isExceeded ? 'is-exceeded' : 'is-warning'}`}
                        style={{ width: `${clampedPct}%` }}
                      />
                    </div>
                    <p className="radar-alert-footnote">
                      {alert.remaining < 0
                        ? `Over budget by ${formatCurrency(Math.abs(alert.remaining))}`
                        : `${formatCurrency(alert.remaining)} remaining before monthly cap`}
                    </p>
                  </div>
                );
              })}

              {spikeAlerts.map((spike) => (
                <div key={`spike-${spike.category}`} className="radar-alert-card is-spike">
                  <div className="radar-alert-top">
                    <div className="radar-alert-title-group">
                      <strong>{spike.category}</strong>
                      <span className="premium-badge info">
                        Spend Spike{spike.increase_percent != null ? ` · +${Number(spike.increase_percent).toFixed(0)}%` : ''}
                      </span>
                    </div>
                    <div className="radar-alert-numbers">
                      <strong>+{formatCurrency(spike.delta)}</strong>
                      <span> vs 3-mo avg</span>
                    </div>
                  </div>
                  <p className="radar-alert-footnote">
                    Current month {formatCurrency(spike.current_spend)} compared to {formatCurrency(spike.average_spend)} trailing baseline.
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default DashboardPage;
