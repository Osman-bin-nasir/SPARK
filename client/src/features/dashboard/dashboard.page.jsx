import { deferEffect } from '../../lib/defer-effect';
import { useEffect, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis
} from 'recharts';
import { getDashboardSnapshot } from './dashboard.api';
import { getDashboardInvalidationStamp } from './dashboard.cache';
import { pageCache } from '../../services/page-cache';
import { AccessibleChartFigure } from '../../components/ui/accessibility';
import { getNextMenuIndex, prefersReducedMotion } from '../../lib/accessibility';
import '../../styles/dashboard.css';

// ── Module-level SWR-style cache ──────────────────────────────────────────────
// Survives component unmount/remount (i.e. page navigation) so we can serve
// cached data instantly and revalidate silently in the background.
const CACHE_TTL_MS   = 60_000;   // 60 s — serve stale data up to this age

const CATEGORY_COLORS = ['#0073bb', '#1d8102', '#d13212', '#ff9900', '#232f3e', '#879196'];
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

function EmptyState({ title, body }) {
  return (
    <div className="finance-empty-state">
      <strong>{title}</strong>
      <p>{body}</p>
    </div>
  );
}

function DashboardPage({
  activeOrganizationId,
  status,
  token,
  user
}) {
  const organizations = user?.organizations || [];

  const months = 6;
  const [categoryBreakdownWindow, setCategoryBreakdownWindow] = useState('all_time');
  const [categoryBreakdownMenuOpen, setCategoryBreakdownMenuOpen] = useState(false);
  const [snapshot, setSnapshot] = useState(null);

  const [loadingSnapshot, setLoadingSnapshot] = useState(true);

  const [error, setError] = useState('');

  const categoryBreakdownMenuRef = useRef(null);
  const categoryBreakdownTriggerRef = useRef(null);
  const categoryBreakdownItemRefs = useRef([]);
  const reducedMotion = prefersReducedMotion();

  // Derived from backend response once available
  const organization = snapshot?.organization || organizations.find((item) => item.id === activeOrganizationId) || null;
  const organizationId = organization?.id || activeOrganizationId || '';
  const selectedCategoryBreakdownOption = getCategoryBreakdownOption(categoryBreakdownWindow);

  const dashboardState = loadingSnapshot ? 'loading' : snapshot?.dashboard_state || 'unavailable';
  const snapshotReady = dashboardState === 'ready' || dashboardState === 'no_history';
  const busy = loadingSnapshot;

  const metricFallback = busy ? 'Loading...' : 'Unavailable';
  const categoryBreakdownItems = snapshot?.category_breakdown || [];
  const categoryBreakdownTotal = sumCategoryAmounts(categoryBreakdownItems);
  const currentMonthExpenseTotal = snapshot?.metrics?.current_month_expense_total ?? 0;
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
    ? 'Unknown'
    : estimatedDepletionMonth
      ? `Estimated depletion: ${formatMonthKey(estimatedDepletionMonth)}`
      : openEndedRunway
        ? 'No burn detected across the recent historical months'
        : depletedCashWithoutBurn
          ? 'Cash balance is already depleted'
        : currentMonthExpenseTotal > 0
          ? 'Runway appears after your first completed expense month'
          : 'Add expenses to generate a runway forecast';
  const runwayBadgeClass = displayRunwayMonths != null && displayRunwayMonths <= 3 ? 'danger' : 'success';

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

    // Serve from cache immediately — no spinner on revisit
    if (cached && cached.ts >= invalidationStamp) {
      setSnapshot(cached.data);
      setLoadingSnapshot(false);

      // Only revalidate if cache is stale
      if (Date.now() - cached.ts < CACHE_TTL_MS) return;
    }

    async function loadSnapshot() {
      try {
        if (!cached) setLoadingSnapshot(true); // only show spinner on first load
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
  }), [months, categoryBreakdownWindow, activeOrganizationId, token]);

  if (!organizationId && !loadingSnapshot) {
    return (
      <div className="premium-empty-state">
        <h1 className="premium-empty-title">No Workspace Selected</h1>
        <p className="premium-empty-subtitle">Please select an organization from the top right to view insights.</p>
      </div>
    );
  }

  const categoryChartRows = categoryBreakdownItems.map((item) => {
    const pct = categoryBreakdownTotal > 0
      ? `${((Number(item.amount) / categoryBreakdownTotal) * 100).toFixed(1)}%`
      : '0.0%';
    return [item.category, formatCurrency(item.amount, { maximumFractionDigits: 0 }), pct];
  });
  const trendChartRows = (snapshot?.trends || []).map((point) => [
    point.label || point.month || 'Month',
    formatCurrency(point.amount, { maximumFractionDigits: 0 })
  ]);

  return (
    <div className="premium-dashboard-container">
      <h1 className="sr-only">Financial Dashboard</h1>
      <style>
        {`
          .premium-dashboard-container { padding-bottom: 40px; }
          .premium-hero-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; margin-bottom: 24px; }
          .premium-card {
            background: var(--card);
            border: 1px solid var(--border);
            border-radius: 12px;
            padding: 32px;
            position: relative;
            transition: background 150ms ease, box-shadow 150ms ease;
          }
          .premium-card:hover { box-shadow: var(--glow-shadow); }
          .premium-label { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary); font-weight: 600; margin-bottom: 12px; display: block; }
          .premium-hero-value { font-size: 3.5rem; font-weight: 700; color: var(--text-primary); line-height: 1; margin: 8px 0; }
          .premium-hero-meta { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-top: 16px; }
          .premium-badge { background: rgba(148, 163, 184, 0.08); border: 1px solid var(--border); padding: 4px 12px; border-radius: 100px; font-size: 0.8rem; color: var(--text-secondary); }
          .premium-badge.danger { color: var(--error-text); border-color: var(--error-border); background: var(--error-bg); }
          .premium-badge.success { color: var(--success-text); border-color: var(--success-border); background: var(--success-bg); }
          .premium-runway-circle { position: relative; width: 140px; height: 140px; margin: 0 auto; }
          .premium-runway-text { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
          .premium-runway-text strong { font-size: 2rem; font-weight: 700; }
          .premium-runway-text span { font-size: 0.75rem; text-transform: uppercase; color: var(--text-secondary); letter-spacing: 0.05em; }
          .premium-runway-footer { text-align: center; margin-top: 24px; }
          .premium-runway-footer h2 { font-size: 1.1rem; margin: 0 0 4px; font-weight: 600; }
          .premium-runway-footer p { color: var(--text-secondary); font-size: 0.85rem; margin: 0; }
          .premium-second-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
          .premium-card-header { display: flex; justify-content: space-between; margin-bottom: 24px; gap: 12px; }
          .premium-card-title { margin: 0; font-size: 1.25rem; font-weight: 600; }
          .premium-card-subtitle { margin: 4px 0 0; color: var(--text-secondary); font-size: 0.85rem; }
          .premium-menu { position: relative; }
          .premium-menu-popover {
            position: absolute;
            top: calc(100% + 10px);
            right: 0;
            z-index: 5;
            min-width: 180px;
            padding: 8px;
            border: 1px solid var(--border-strong);
            border-radius: 12px;
            background: var(--card);
            box-shadow: 0 18px 45px rgba(0, 0, 0, 0.18);
          }
          .premium-menu-item {
            width: 100%;
            height: auto;
            border: 0;
            border-radius: 10px;
            padding: 10px 12px;
            background: transparent;
            color: var(--text);
            text-align: left;
            font-size: 0.9rem;
            font-weight: 500;
            box-shadow: none;
            transform: none;
          }
          .premium-menu-item:hover {
            background: rgba(59, 130, 246, 0.12);
            color: var(--text);
            box-shadow: none;
            transform: none;
          }
          .premium-menu-item.is-active {
            background: rgba(59, 130, 246, 0.14);
            color: var(--accent-blue);
          }
          .premium-donut-layout { display: flex; align-items: center; gap: 24px; flex-wrap: wrap; }
          .premium-donut-container { position: relative; width: 220px; height: 220px; flex-shrink: 0; }
          .premium-donut-center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; pointer-events: none; }
          .premium-donut-center span { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary); }
          .premium-donut-center strong { font-size: 1.5rem; font-weight: 700; }
          .premium-legend { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 16px; }
          .premium-legend-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
          .premium-legend-label { display: flex; align-items: center; gap: 8px; font-size: 0.9rem; font-weight: 500; }
          .premium-legend-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
          .premium-legend-value { text-align: right; }
          .premium-legend-value strong { display: block; font-size: 1rem; font-weight: 600; }
          .premium-legend-value span { font-size: 0.75rem; color: var(--text-secondary); }
          .premium-trend-footer { display: flex; justify-content: space-between; align-items: center; margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border); gap: 12px; flex-wrap: wrap; }
          .premium-trend-footer span { font-size: 0.85rem; color: var(--text-secondary); }
          .premium-trend-footer strong { font-size: 0.9rem; color: var(--accent-red); font-weight: 600; }
          @media (max-width: 1080px) {
            .premium-hero-grid { grid-template-columns: 1fr; }
            .premium-second-row { grid-template-columns: 1fr; }
          }
        `}
      </style>
      {status && <p className="notice finance-banner" role="status" aria-live="polite">{status}</p>}
      {error && <p className="error finance-banner" role="alert">{error}</p>}

      <div className="premium-hero-grid">
        {/* Cash Balance Card */}
        <section className="premium-card" aria-label="Cash Balance" style={{ borderLeft: '3px solid var(--accent-green)' }}>
          <span className="premium-label">Cash Balance</span>
          <div className="premium-hero-value" style={{ fontSize: '2.6rem', color: snapshotReady && cashOnHand != null ? (Number(cashOnHand) < 0 ? 'var(--accent-red)' : 'var(--accent-green)') : 'var(--text-primary)' }}>
            {snapshotReady
              ? formatCurrency(snapshot.metrics.cash_on_hand, { fallback: '$0' })
              : metricFallback}
          </div>
          <div className="premium-hero-meta">
            {snapshotReady && snapshot.metrics.cash_on_hand != null && (() => {
              const trends = snapshot.trends || [];
              const last = trends[trends.length - 1]?.amount || 0;
              const prev = trends[trends.length - 2]?.amount || 0;
              const pct = prev > 0 ? ((last - prev) / prev * 100).toFixed(1) : null;
              const up = pct !== null && Number(pct) >= 0;
              return (
                <>
                  {pct !== null && (
                    <span className={`premium-badge ${up ? 'success' : 'danger'}`}>
                      {up ? '+' : ''}{pct}% vs last month
                    </span>
                  )}
                  <span className="premium-badge">Live from Finance</span>
                </>
              );
            })()}
          </div>
        </section>

        {/* Net Burn Card */}
        <section className="premium-card" aria-label="Total Net Burn">
          <span className="premium-label">Total Net Burn (Monthly)</span>
          <div className="premium-hero-value" style={{ fontSize: '2.4rem' }}>
            {snapshotReady ? formatCurrency(displayMonthlyBurn, { fallback: 'Pending' }) : metricFallback}
          </div>
          <div className="premium-hero-meta">
            <span className="premium-badge">{burnStatusLabel}</span>
            <span className={`premium-badge ${snapshotReady && displayRunwayMonths != null ? runwayBadgeClass : ''}`}>
              {openEndedRunway
                ? 'No active burn'
                : snapshotReady && displayRunwayMonths != null
                ? (displayRunwayMonths <= 3 ? 'Critical Threshold' : 'Runway Healthy')
                : 'Awaiting forecast'}
            </span>
          </div>
        </section>

        <section className="premium-card" aria-labelledby="dashboard-runway-heading" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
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
            <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false" style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}>
              <circle cx="50" cy="50" r="45" fill="none" stroke="var(--border)" strokeWidth="6" />
              <circle cx="50" cy="50" r="45" fill="none" stroke="var(--accent-green)" strokeWidth="6" strokeDasharray="282" strokeDashoffset={openEndedRunway ? 0 : 282 - (282 * Math.min(displayRunwayMonths || 0, 12) / 12)} style={{ transition: 'stroke-dashoffset 1s ease', filter: 'drop-shadow(0 0 6px var(--accent-green))' }} />
            </svg>
            <div className="premium-runway-text" aria-hidden="true">
              <strong>{openEndedRunway ? '∞' : snapshotReady && displayRunwayMonths != null ? Number(displayRunwayMonths).toFixed(0) : '-'}</strong>
              <span>{openEndedRunway || (snapshotReady && displayRunwayMonths != null) ? 'Months' : 'Pending'}</span>
            </div>
          </div>
          <div className="premium-runway-footer">
            <h2 id="dashboard-runway-heading">Cash Runway</h2>
            <p>{runwayStatusLabel}</p>
          </div>
        </section>
      </div>

      <div className="premium-second-row">
        <section className="premium-card" aria-labelledby="dashboard-expense-heading">
          <div className="premium-card-header">
            <div>
              <h2 id="dashboard-expense-heading" className="premium-card-title">Expense Breakdown</h2>
              <p className="premium-card-subtitle">{selectedCategoryBreakdownOption.subtitle}</p>
            </div>
            <div ref={categoryBreakdownMenuRef} className="premium-menu">
              <button
                ref={categoryBreakdownTriggerRef}
                id="expense-breakdown-range-trigger"
                className="icon-btn"
                style={{ height: '36px', width: '36px' }}
                type="button"
                aria-haspopup="menu"
                aria-controls="expense-breakdown-range-menu"
                aria-expanded={categoryBreakdownMenuOpen}
                aria-label={`Change expense breakdown range (current: ${selectedCategoryBreakdownOption.label})`}
                onClick={() => setCategoryBreakdownMenuOpen((current) => !current)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
                  <circle cx="5" cy="12" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="19" cy="12" r="2" />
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
            <div className="finance-loading" role="status" aria-live="polite">Loading category mix...</div>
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
                        innerRadius={75}
                        outerRadius={100}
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
                        contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '8px', color: 'var(--text-primary)' }}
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
                {categoryBreakdownItems.slice(0, 4).map((item, idx) => (
                  <div key={item.category} className="premium-legend-item">
                    <div className="premium-legend-label">
                      <div className="premium-legend-dot" aria-hidden="true" style={{ background: CATEGORY_COLORS[idx % CATEGORY_COLORS.length] }}></div>
                      {item.category}
                    </div>
                    <div className="premium-legend-value">
                      <strong>{formatCurrency(item.amount, { maximumFractionDigits: 0 })}</strong>
                      <span>{categoryBreakdownTotal > 0 ? ((Number(item.amount) / categoryBreakdownTotal) * 100).toFixed(1) : '0.0'}% OF TOTAL</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="premium-card" aria-labelledby="dashboard-burn-heading">
          <div className="premium-card-header">
            <div>
              <h2 id="dashboard-burn-heading" className="premium-card-title">Monthly Burn Rate</h2>
              <p className="premium-card-subtitle">Trailing 6-month trajectory</p>
            </div>
          </div>

          {busy || !snapshotReady ? (
            <div className="finance-loading" role="status" aria-live="polite">Loading trends...</div>
          ) : (
            <>
              <div style={{ height: '300px', margin: '0 -16px' }}>
                <AccessibleChartFigure
                  label="Monthly burn rate trend chart"
                  summary="Trailing 6-month recorded monthly outflow."
                  columns={['Month', 'Monthly Outflow']}
                  rows={trendChartRows}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={snapshot.trends} accessibilityLayer={false} tabIndex={-1} margin={{ top: 20, right: 20, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="burnArea" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="var(--accent-blue)" stopOpacity={0.3} />
                          <stop offset="95%" stopColor="var(--accent-blue)" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: 'var(--text-secondary)', fontSize: 10, fontWeight: 600, textTransform: 'uppercase' }} dy={10} />
                      <Tooltip
                        cursor={{ stroke: 'rgba(255,255,255,0.1)', strokeWidth: 1, strokeDasharray: '4 4' }}
                        formatter={renderChartTooltip}
                        contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '8px', color: 'var(--text-primary)' }}
                      />
                      <Area
                        type="monotone"
                        dataKey="amount"
                        stroke="var(--accent-blue)"
                        strokeWidth={4}
                        fill="url(#burnArea)"
                        name="Spend"
                        dot={{ r: 4, strokeWidth: 2, fill: 'var(--card)' }}
                        activeDot={{ r: 6, fill: '#fff' }}
                        isAnimationActive={!reducedMotion}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </AccessibleChartFigure>
              </div>
              <div className="premium-trend-footer">
                <span>Recorded monthly outflow</span>
                <strong>Historical data</strong>
              </div>
            </>
          )}
        </section>

      </div>
    </div>
  );
}

// We intentionally ignore the old code below to fully replace it with premium structure.

export default DashboardPage;
