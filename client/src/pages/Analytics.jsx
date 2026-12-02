import { useState, useEffect } from 'react';
import { get } from '../services/http';
import { endpoints } from '../services/endpoints';
import { pageCache } from '../services/page-cache';
import { AccessibleChartFigure } from '../components/ui/accessibility';
import { prefersReducedMotion } from '../lib/accessibility';

import { BarChart, Bar, XAxis, YAxis, Tooltip as RechartsTooltip, ResponsiveContainer, AreaChart, Area, CartesianGrid } from 'recharts';

const TIMEFRAME_OPTIONS = [
  { value: 'monthly', label: 'This month' },
  { value: '3m', label: '3 Months' },
  { value: '6m', label: '6 Months' },
  { value: '1y', label: '1 Year' }
];

export default function AnalyticsPage({ activeOrganizationId, token }) {
  const [timeframe, setTimeframe] = useState('6m');
  return <AnalyticsContent key={`${activeOrganizationId}:${timeframe}`} activeOrganizationId={activeOrganizationId} token={token} timeframe={timeframe} setTimeframe={setTimeframe} />;
}

function AnalyticsContent({ activeOrganizationId, token, timeframe, setTimeframe }) {
  const key = `${activeOrganizationId}:${timeframe}`;
  const [cached] = useState(() => pageCache.get('analytics', key));
  const [data, setData] = useState(cached?.data || null);
  const [loading, setLoading] = useState(!cached && Boolean(activeOrganizationId));
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const reducedMotion = prefersReducedMotion();

  useEffect(() => {
    if (!token || !activeOrganizationId) return;
    const controller = new AbortController();
    if (cached && !pageCache.isStale('analytics', key) && !reload) return;
    get(`${endpoints.performance}?range=${timeframe}`, {
      token, headers: { 'X-Organization-Id': activeOrganizationId }, signal: controller.signal
    }).then(result => {
      if (controller.signal.aborted) return;
      pageCache.set('analytics', key, result);
      setData(result);
    }).catch(requestError => {
      if (!controller.signal.aborted && requestError.name !== 'AbortError') setError(requestError.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [activeOrganizationId, token, timeframe, reload, key, cached]);

  if (loading && !data) {
    return (
      <div className="premium-page-container" role="status" aria-live="polite" style={{ padding: '40px', color: 'var(--text-secondary)' }}>
        Loading analytics...
      </div>
    );
  }
  if (!data) {
    return (
      <div className="card" role={error ? 'alert' : 'status'}>
        <h1 className="analytics-title" style={{ fontSize: '1.5rem', marginBottom: '12px' }}>Performance Analytics</h1>
        <p>{error || 'Select a workspace to view analytics.'}</p>
        {error && <button type="button" onClick={() => setReload(value => value + 1)}>Retry analytics</button>}
      </div>
    );
  }

  const trendRows = (data.monthly_breakdown || []).map((item) => [
    item.label || item.month || 'Month',
    `$${Number(item.total_outflow || 0).toLocaleString()}`
  ]);
  const categoryRows = (data.category_breakdown || []).map((item) => [
    item.category || 'Uncategorized',
    `$${Number(item.total_outflow || 0).toLocaleString()}`
  ]);

  return (
    <div className="premium-page-container">
      <style>
        {`
          .analytics-header { display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; align-items: flex-end; margin-bottom: 32px; }
          .analytics-title { font-size: 1.5rem; font-weight: 600; margin: 0 0 8px 0; }
          .analytics-subtitle { color: var(--text-secondary); margin: 0; font-size: 0.9rem; }
          .timeframe-toggles { display: flex; background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 4px; gap: 4px; }
          .timeframe-btn { background: transparent; border: none; color: var(--text-secondary); height: auto; min-height: 36px; padding: 6px 16px; border-radius: 6px; font-size: 0.85rem; font-weight: 500; cursor: pointer; transition: all 150ms ease; box-shadow: none; }
          .timeframe-btn:hover:not(:disabled) { background: rgba(148, 163, 184, 0.14); color: var(--text-primary); transform: none; box-shadow: none; }
          .timeframe-btn.active { background: var(--btn-primary-bg); color: #ffffff; }
          .timeframe-btn.active:hover:not(:disabled) { background: var(--btn-primary-hover); color: #ffffff; }
          .metrics-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 24px; margin-bottom: 32px; }
          .chart-grid { display: grid; grid-template-columns: 2fr 1fr; gap: 24px; margin-bottom: 32px; }
          .analytics-metric-card { padding: 22px 24px; }
          .analytics-metric-value { margin: 8px 0 0; font-weight: 700; color: var(--text-primary); }
          .analytics-chart-body { padding: 20px 22px 22px; }
          @media (max-width: 1024px) { .chart-grid { grid-template-columns: 1fr; } .metrics-row { grid-template-columns: repeat(2, 1fr); } }
          @media (max-width: 560px) { .metrics-row { grid-template-columns: 1fr; } .timeframe-toggles { flex-wrap: wrap; } }
        `}
      </style>

      <div className="analytics-header">
        <div>
          <h1 className="analytics-title">Performance Analytics</h1>
          <p className="analytics-subtitle">Deep dive into spend patterns and category breakdowns.</p>
        </div>
        <div className="timeframe-toggles" role="group" aria-label="Analytics timeframe">
          {TIMEFRAME_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`timeframe-btn ${timeframe === option.value ? 'active' : ''}`}
              aria-pressed={timeframe === option.value}
              onClick={() => setTimeframe(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="error" role="alert" style={{ marginBottom: '20px' }}>{error} Showing previously loaded data.</p>}
      <section aria-label="Summary metrics" className="metrics-row">
        <div className="premium-card analytics-metric-card">
          <span className="premium-label">Total Spend</span>
          <p className="analytics-metric-value" style={{ fontSize: '2rem' }}>${Number(data.summary?.total_outflow || 0).toLocaleString()}</p>
          <p style={{ color: 'var(--text-secondary)', margin: '4px 0 0', fontSize: '0.8rem' }}>Expenses and payroll</p>
        </div>
        <div className="premium-card analytics-metric-card">
          <span className="premium-label">Avg Monthly Outflow</span>
          <p className="analytics-metric-value" style={{ fontSize: '2rem' }}>${Number((data.summary?.total_outflow || 0) / (data.monthly_breakdown?.length || 1)).toLocaleString(undefined, { maximumFractionDigits: 0 })}</p>
          <p style={{ color: 'var(--text-secondary)', margin: '4px 0 0', fontSize: '0.8rem' }}>Based on active months</p>
        </div>
        <div className="premium-card analytics-metric-card">
          <span className="premium-label">Top Category</span>
          <p className="analytics-metric-value" style={{ fontSize: '1.5rem' }}>{data.category_breakdown?.[0]?.category || 'N/A'}</p>
          <p style={{ color: 'var(--text-secondary)', margin: '4px 0 0', fontSize: '0.8rem' }}>{Math.round(((data.category_breakdown?.[0]?.total_outflow || 0) / (data.summary?.total_outflow || 1)) * 100)}% of total</p>
        </div>
        <div className="premium-card analytics-metric-card">
          <span className="premium-label">Transaction Count</span>
          <p className="analytics-metric-value" style={{ fontSize: '2rem' }}>{data.summary?.transaction_count || 0}</p>
          <p style={{ color: 'var(--text-secondary)', margin: '4px 0 0', fontSize: '0.8rem' }}>Processed successfully</p>
        </div>
      </section>

      <div className="chart-grid">
        <section className="premium-card" aria-labelledby="analytics-spend-trend-heading">
          <div className="premium-card-header">
            <h2 id="analytics-spend-trend-heading" className="premium-card-title">Spend Trend</h2>
          </div>
          <div className="analytics-chart-body" style={{ height: '300px', width: '100%' }}>
            <AccessibleChartFigure
              label="Spend trend over selected timeframe"
              summary={`Monthly spend trend across ${trendRows.length} periods.`}
              columns={['Period', 'Total Outflow']}
              rows={trendRows}
            >
              <ResponsiveContainer>
                <AreaChart data={data.monthly_breakdown || []} accessibilityLayer={false} tabIndex={-1}>
                  <defs>
                    <linearGradient id="colorGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--accent-blue)" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="var(--accent-blue)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" stroke="var(--text-secondary)" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--text-secondary)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={v => `$${v}`} />
                  <RechartsTooltip
                    contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '8px', color: 'var(--text-primary)' }}
                    itemStyle={{ color: 'var(--accent-blue)' }}
                  />
                  <Area type="monotone" dataKey="total_outflow" stroke="var(--accent-blue)" strokeWidth={3} fillOpacity={1} fill="url(#colorGradient)" isAnimationActive={!reducedMotion} />
                </AreaChart>
              </ResponsiveContainer>
            </AccessibleChartFigure>
          </div>
        </section>

        <section className="premium-card" aria-labelledby="analytics-by-category-heading">
          <div className="premium-card-header">
            <h2 id="analytics-by-category-heading" className="premium-card-title">By Category</h2>
          </div>
          <div className="analytics-chart-body" style={{ height: '300px', width: '100%' }}>
            <AccessibleChartFigure
              label="Spend breakdown by category"
              summary={`Spend totals across ${categoryRows.length} categories.`}
              columns={['Category', 'Total Outflow']}
              rows={categoryRows}
            >
              <ResponsiveContainer>
                <BarChart data={data.category_breakdown || []} layout="vertical" margin={{ left: 20 }} accessibilityLayer={false} tabIndex={-1}>
                  <XAxis type="number" hide />
                  <YAxis dataKey="category" type="category" stroke="var(--text-secondary)" fontSize={12} tickLine={false} axisLine={false} />
                  <RechartsTooltip
                    contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '8px', color: 'var(--text-primary)' }}
                    cursor={{ fill: 'var(--border)', opacity: 0.4 }}
                  />
                  <Bar dataKey="total_outflow" fill="var(--accent-blue)" radius={[0, 4, 4, 0]} barSize={20} isAnimationActive={!reducedMotion} />
                </BarChart>
              </ResponsiveContainer>
            </AccessibleChartFigure>
          </div>
        </section>
      </div>
    </div>
  );
}
