import { deferEffect } from '../lib/defer-effect';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { get, getBlob, patch } from '../services/http';
import { endpoints } from '../services/endpoints';
import { pageCache } from '../services/page-cache';
import { getStoredUser, getAccessToken } from '../services/session';
import { markDashboardSnapshotStale } from '../features/dashboard/dashboard.cache';
import { ExternalLinkCue } from '../components/ui/accessibility';
import { buildTransactionsCsv, downloadCsvFile } from '../lib/csv-export';
import '../styles/transactions.css';

const GOOGLE_SHEET_WINDOWS = [
  { value: '1m', label: '1M' },
  { value: '3m', label: '3M' },
  { value: '6m', label: '6M' },
  { value: '12m', label: '12M' }
];

const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const compactCurrencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0
});

function formatAmount(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return '$0.00';
  }
  return currencyFormatter.format(numeric);
}

function getOrganizationPreferenceKey(userId) {
  return userId ? `spark.active-organization.${userId}` : '';
}

function resolveActiveOrganizationId(user) {
  const organizations = Array.isArray(user?.organizations) ? user.organizations : [];

  if (!organizations.length) {
    return '';
  }

  const preferredOrganizationId = localStorage.getItem(getOrganizationPreferenceKey(user?.id)) || '';

  if (preferredOrganizationId && organizations.some((item) => item.id === preferredOrganizationId)) {
    return preferredOrganizationId;
  }

  if (user?.default_organization_id && organizations.some((item) => item.id === user.default_organization_id)) {
    return user.default_organization_id;
  }

  return organizations[0]?.id || '';
}

const REVIEW_STATUS_META = {
  approved: {
    label: 'Approved',
    badgeClass: 'tx-badge-green'
  },
  auto_verified: {
    label: 'Auto Verified',
    badgeClass: 'tx-badge-blue'
  },
  pending_review: {
    label: 'Pending Review',
    badgeClass: 'tx-badge-yellow'
  }
};

const TYPE_BADGE_META = {
  income: { label: 'Income', badgeClass: 'tx-badge-green' },
  expense: { label: 'Expense', badgeClass: 'tx-badge-neutral' },
  salary: { label: 'Payroll', badgeClass: 'tx-badge-blue' }
};

function getReviewStatusMeta(transaction) {
  const reviewStatus = transaction?.review_status || transaction?.status || 'pending_review';

  return REVIEW_STATUS_META[reviewStatus] || {
    label: reviewStatus.replace(/_/g, ' '),
    badgeClass: 'tx-badge-yellow'
  };
}

function getTypeMeta(transactionType) {
  return TYPE_BADGE_META[transactionType] || TYPE_BADGE_META.expense;
}

export default function TransactionsPage({ activeOrganizationId, token: tokenProp, user: userProp, userSettings }) {
  const token = tokenProp || getAccessToken() || '';
  const user = userProp || getStoredUser();
  const organizationId = activeOrganizationId || resolveActiveOrganizationId(user);
  const pageSize = Number(userSettings?.transactions_page_size) || 50;
  const preferredSheetRange = userSettings?.default_google_sheet_range || '1m';
  const authHeaders = useMemo(() => ({
    token,
    headers: organizationId ? { 'X-Organization-Id': organizationId } : {}
  }), [token, organizationId]);
  const canEdit = ['founder', 'co-founder', 'admin'].includes(user?.organizations?.find(org => org.id === organizationId)?.role);
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => ({
    status: searchParams.get('status') || '',
    transaction_type: searchParams.get('transaction_type') || '',
    vendor: searchParams.get('vendor') || '',
    start_date: searchParams.get('start_date') || '',
    end_date: searchParams.get('end_date') || ''
  }), [searchParams]);
  const page = Math.max(1, Number.parseInt(searchParams.get('page'), 10) || 1);
  const listRequest = useRef(null);
  const detailRequest = useRef(null);
  const [total, setTotal] = useState(0);
  const [pageError, setPageError] = useState('');
  const [savingId, setSavingId] = useState('');
  const [exportNotice, setExportNotice] = useState('');

  const updateQueryParams = useCallback((nextFilters, nextPage = 1) => {
    const clean = { page: String(nextPage) };
    Object.entries(nextFilters).forEach(([key, value]) => {
      if (value) {
        clean[key] = value;
      }
    });
    setSearchParams(clean);
  }, [setSearchParams]);

  function setFilters(nextFilters) {
    updateQueryParams(nextFilters, 1);
  }
  function setPage(nextPage) {
    updateQueryParams(filters, nextPage);
  }
  function clearFilters() {
    updateQueryParams({ status: '', transaction_type: '', vendor: '', start_date: '', end_date: '' }, 1);
  }

  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [expandedData, setExpandedData] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [sheetRange, setSheetRange] = useState(preferredSheetRange);
  const [sheetSyncing, setSheetSyncing] = useState(false);
  const [sheetError, setSheetError] = useState('');
  const [sheetInfo, setSheetInfo] = useState(null);

  useEffect(() => () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
  }, [previewUrl]);

  useEffect(() => deferEffect(() => {
    setSheetError('');
    setSheetInfo(null);
  }), [organizationId]);

  useEffect(() => deferEffect(() => {
    setSheetRange(preferredSheetRange);
  }), [preferredSheetRange]);

  const fetchTransactions = useCallback(async (force = false) => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    detailRequest.current?.abort();
    setExpandedId(null);
    setExpandedData(null);
    setPreviewUrl('');
    if (!token || !organizationId) {
      setTransactions([]);
      return;
    }

    const cacheQuery = JSON.stringify({ organizationId, page, pageSize, filters });
    const cached = pageCache.get('transactions', cacheQuery);

    setTransactions(cached?.data.items || []);
    setTotal(cached?.data.pagination?.total || 0);
    setPageError('');
    setLoading(!cached);
    if (cached && !force && !pageCache.isStale('transactions', cacheQuery)) return;
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        ...(filters.status && { status: filters.status }),
        ...(filters.transaction_type && { transaction_type: filters.transaction_type }),
        ...(filters.vendor && { vendor: filters.vendor }),
        ...(filters.start_date && { start_date: filters.start_date }),
        ...(filters.end_date && { end_date: filters.end_date })
      });
      const res = await get(`${endpoints.transactions}?${params}`, { ...authHeaders, signal: controller.signal });
      if (controller.signal.aborted) return;

      pageCache.set('transactions', cacheQuery, res);
      setTransactions(res.items || []);
      setTotal(res.pagination?.total || 0);
    } catch (e) {
      if (!controller.signal.aborted && e.name !== 'AbortError') setPageError(e.message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [token, organizationId, page, pageSize, filters, authHeaders]);

  useEffect(() => deferEffect(() => {
    fetchTransactions();
    return () => { listRequest.current?.abort(); detailRequest.current?.abort(); };
  }), [fetchTransactions]);

  const pageSummary = useMemo(() => {
    let income = 0;
    let outflow = 0;
    for (const tx of transactions) {
      const amt = Number(tx.amount || 0);
      if (tx.transaction_type === 'income') {
        income += amt;
      } else {
        outflow += amt;
      }
    }
    return {
      income,
      outflow,
      volume: income + outflow
    };
  }, [transactions]);

  const activeFilterChips = useMemo(() => {
    const chips = [];
    if (filters.status) chips.push({ key: 'status', label: `Status: ${filters.status.replace(/_/g, ' ')}` });
    if (filters.transaction_type) chips.push({ key: 'transaction_type', label: `Type: ${filters.transaction_type}` });
    if (filters.vendor) chips.push({ key: 'vendor', label: `Vendor: ${filters.vendor}` });
    if (filters.start_date) chips.push({ key: 'start_date', label: `From: ${filters.start_date}` });
    if (filters.end_date) chips.push({ key: 'end_date', label: `To: ${filters.end_date}` });
    return chips;
  }, [filters]);

  const handleExportCsv = () => {
    if (!transactions.length) return;
    const csv = buildTransactionsCsv(transactions);
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadCsvFile(csv, `spark-transactions-${dateStamp}.csv`);
    setExportNotice(`Exported ${transactions.length} transaction${transactions.length === 1 ? '' : 's'} to CSV.`);
    setTimeout(() => setExportNotice(''), 3500);
  };

  const handleExpand = async (id) => {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    if (expandedId === id) {
      setExpandedId(null);
      setExpandedData(null);
      setPreviewError('');
      setLoadingPreview(false);
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl('');
      }
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl('');
    }

    setExpandedId(id);
    setExpandedData(null);
    setPreviewError('');

    const listItem = transactions.find((item) => item.id === id);
    const hasKnownDocument = Boolean(listItem?.document);
    setLoadingPreview(hasKnownDocument);

    const detailPromise = get(`${endpoints.transactions}/${id}`, { ...authHeaders, signal: controller.signal });
    const documentPromise = hasKnownDocument
      ? getBlob(`${endpoints.transactions}/${id}/document`, { ...authHeaders, signal: controller.signal })
          .then((blob) => ({ ok: true, blob }))
          .catch((error) => ({ ok: false, error }))
      : null;

    try {
      const res = await detailPromise;
      if (controller.signal.aborted) return;
      setExpandedData(res);

      if (documentPromise) {
        const docResult = await documentPromise;
        if (controller.signal.aborted) return;
        if (docResult.ok) {
          setPreviewUrl(URL.createObjectURL(docResult.blob));
        } else {
          setPreviewError(docResult.error?.message || 'Failed to load document preview.');
        }
        setLoadingPreview(false);
      } else if (res.document) {
        setLoadingPreview(true);
        try {
          const blob = await getBlob(`${endpoints.transactions}/${id}/document`, { ...authHeaders, signal: controller.signal });
          if (controller.signal.aborted) return;
          setPreviewUrl(URL.createObjectURL(blob));
        } catch (error) {
          if (!controller.signal.aborted) setPreviewError(error.message || 'Failed to load document preview.');
        } finally {
          if (!controller.signal.aborted) setLoadingPreview(false);
        }
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setLoadingPreview(false);
        setPreviewError(e.message);
      }
    }
  };

  const handleEdit = (tx) => {
    setEditingId(tx.id);
    setEditForm({ vendor: tx.vendor, category: tx.category, amount: tx.amount });
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditForm({});
    setPageError('');
  };

  const handleSave = async (id) => {
    if (savingId || !canEdit) return;
    if (!editForm.vendor?.trim() || !editForm.category?.trim() || !Number.isFinite(Number(editForm.amount)) || Number(editForm.amount) <= 0) {
      setPageError('Enter a vendor, category, and positive amount before saving.');
      return;
    }
    setSavingId(id);
    setPageError('');
    try {
      await patch(`${endpoints.transactions}/${id}`, editForm, authHeaders);
      setEditingId(null);
      pageCache.bustNs('transactions');
      pageCache.bustNs('approvals');
      pageCache.bustNs('analytics');
      pageCache.bustNs('insights');
      pageCache.bustNs('finance_recent');
      markDashboardSnapshotStale(organizationId);
      fetchTransactions();
    } catch (e) {
      setPageError(e.message);
    } finally {
      setSavingId('');
    }
  };

  const handleOpenGoogleSheets = async () => {
    if (sheetSyncing || !token || !organizationId) {
      setSheetError('Select an organization before opening Google Sheets.');
      return;
    }

    setSheetSyncing(true);
    setSheetError('');

    try {
      const result = await get(`${endpoints.transactionsGoogleSheets}?range=${sheetRange}`, authHeaders);
      setSheetInfo(result);
    } catch (error) {
      setSheetError(error.message || 'Failed to open Google Sheets.');
    } finally {
      setSheetSyncing(false);
    }
  };

  return (
    <div className="tx-page-container">
      <div className="tx-header">
        <div>
          <h1 className="tx-title">Transactions</h1>
          <p className="tx-subtitle">
            Inspect receipts, filter across types and dates, edit entries inline, or export to CSV and Google Sheets.
          </p>
        </div>
        <div className="tx-header-actions">
          <button
            type="button"
            className="tx-btn"
            onClick={handleExportCsv}
            disabled={loading || transactions.length === 0}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Export CSV
          </button>
        </div>
      </div>

      {exportNotice && (
        <p className="notice" role="status" aria-live="polite" style={{ marginBottom: '16px', marginTop: 0 }}>
          {exportNotice}
        </p>
      )}

      {/* Page Summary Strip */}
      <section className="tx-summary-grid" aria-label="Filtered ledger summary">
        <div className="tx-summary-card">
          <span className="tx-summary-label">Matching Records</span>
          <strong className="tx-summary-value">{total.toLocaleString()}</strong>
        </div>
        <div className="tx-summary-card">
          <span className="tx-summary-label">Page Volume</span>
          <strong className="tx-summary-value">{compactCurrencyFormatter.format(pageSummary.volume)}</strong>
        </div>
        <div className="tx-summary-card">
          <span className="tx-summary-label">Page Outflow</span>
          <strong className="tx-summary-value tx-summary-value--outflow">
            {compactCurrencyFormatter.format(pageSummary.outflow)}
          </strong>
        </div>
        <div className="tx-summary-card">
          <span className="tx-summary-label">Page Income</span>
          <strong className="tx-summary-value tx-summary-value--income">
            +{compactCurrencyFormatter.format(pageSummary.income)}
          </strong>
        </div>
      </section>

      {/* Multi-Facet Filter Bar */}
      <div className="tx-filter-bar">
        <form
          className="tx-filter-form"
          role="search"
          aria-label="Filter transactions"
          onSubmit={event => {
            event.preventDefault();
            const formData = new FormData(event.currentTarget);
            const vendor = String(formData.get('vendor') || '').trim();
            const start_date = String(formData.get('start_date') || '').trim();
            const end_date = String(formData.get('end_date') || '').trim();
            const unchanged = (
              vendor === filters.vendor
              && start_date === filters.start_date
              && end_date === filters.end_date
            );
            if (unchanged) fetchTransactions(true);
            else setFilters({ ...filters, vendor, start_date, end_date });
          }}
        >
          <div className="tx-filter-field tx-filter-field--search">
            <label htmlFor="tx-filter-vendor" className="tx-filter-label">Vendor</label>
            <input
              id="tx-filter-vendor"
              className="tx-input"
              type="search"
              placeholder="Search vendor..."
              name="vendor"
              key={filters.vendor}
              defaultValue={filters.vendor}
            />
          </div>

          <div className="tx-filter-field">
            <label htmlFor="tx-filter-type" className="tx-filter-label">Type</label>
            <select
              id="tx-filter-type"
              className="tx-select"
              value={filters.transaction_type}
              onChange={e => setFilters({ ...filters, transaction_type: e.target.value })}
            >
              <option value="">All Types</option>
              <option value="expense">Expense</option>
              <option value="income">Income</option>
              <option value="salary">Payroll / Salary</option>
            </select>
          </div>

          <div className="tx-filter-field">
            <label htmlFor="tx-filter-status" className="tx-filter-label">Review Status</label>
            <select
              id="tx-filter-status"
              className="tx-select"
              value={filters.status}
              onChange={e => setFilters({ ...filters, status: e.target.value })}
            >
              <option value="">All Statuses</option>
              <option value="approved">Approved</option>
              <option value="auto_verified">Auto Verified</option>
              <option value="pending_review">Pending Review</option>
            </select>
          </div>

          <div className="tx-filter-field">
            <label htmlFor="tx-filter-start" className="tx-filter-label">Start Date</label>
            <input
              id="tx-filter-start"
              className="tx-input"
              type="date"
              name="start_date"
              key={`start-${filters.start_date}`}
              defaultValue={filters.start_date}
            />
          </div>

          <div className="tx-filter-field">
            <label htmlFor="tx-filter-end" className="tx-filter-label">End Date</label>
            <input
              id="tx-filter-end"
              className="tx-input"
              type="date"
              name="end_date"
              key={`end-${filters.end_date}`}
              defaultValue={filters.end_date}
            />
          </div>

          <button className="tx-btn tx-btn--primary" type="submit">Apply Filters</button>
        </form>

        {activeFilterChips.length > 0 && (
          <div className="tx-active-filters" aria-label="Active filters">
            {activeFilterChips.map((chip) => (
              <span key={chip.key} className="tx-filter-chip">{chip.label}</span>
            ))}
            <button type="button" className="tx-clear-btn" onClick={clearFilters}>
              Clear all
            </button>
          </div>
        )}
      </div>

      {/* Google Sheets Sync Bar */}
      <div className="tx-sheets-bar">
        <div className="tx-sheets-info">
          <span className="tx-sheets-label">Google Sheets Sync</span>
          <p className="tx-sheets-copy">
            Export the active organisation&apos;s 1M, 3M, 6M, and 12M tabs straight from your ledger. Edits inside Google Sheets do not overwrite SPARK records.
          </p>
          {sheetError ? (
            <p className="tx-sheets-status error" role="alert">{sheetError}</p>
          ) : sheetInfo?.selected_tab ? (
            <p className="tx-sheets-status" role="status" aria-live="polite">
              Last synced {sheetInfo.selected_tab.label} with {sheetInfo.selected_tab.row_count} transactions on {new Date(sheetInfo.synced_at).toLocaleString()}.{' '}
              <a href={sheetInfo.selected_tab.url} target="_blank" rel="noopener noreferrer" className="legal-link">
                Open Google Sheets
                <ExternalLinkCue />
              </a>
            </p>
          ) : null}
        </div>
        <div className="tx-sheets-controls">
          <select
            className="tx-select"
            aria-label="Google Sheets sync range"
            value={sheetRange}
            onChange={e => setSheetRange(e.target.value)}
          >
            {GOOGLE_SHEET_WINDOWS.map((window) => (
              <option key={window.value} value={window.value}>
                Window: {window.label}
              </option>
            ))}
          </select>
          <button
            className="tx-btn"
            type="button"
            onClick={handleOpenGoogleSheets}
            disabled={sheetSyncing || !organizationId}
          >
            {sheetSyncing ? 'Syncing Sheet...' : 'Sync Google Sheets'}
          </button>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="tx-table-wrapper">
        {pageError && (
          <p className="error" role="alert" style={{ margin: '16px' }}>
            {pageError}{' '}
            <button type="button" className="tx-ghost-btn" onClick={() => fetchTransactions(true)}>
              Retry
            </button>
          </p>
        )}
        <table className="tx-table">
          <caption className="sr-only">Organization transactions</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Vendor</th>
              <th scope="col">Type</th>
              <th scope="col">Category</th>
              <th scope="col">Amount</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan="7" role="status" aria-live="polite" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-secondary)' }}>
                  Loading transactions...
                </td>
              </tr>
            )}
            {!loading && !transactions.length && !pageError && (
              <tr>
                <td colSpan="7" style={{ padding: '28px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  No transactions match these filters.
                </td>
              </tr>
            )}
            {!loading && transactions.map((tx) => {
              const statusMeta = getReviewStatusMeta(tx);
              const typeMeta = getTypeMeta(tx.transaction_type);
              const isIncome = tx.transaction_type === 'income';
              const ocrPanelId = `transaction-ocr-${tx.id}`;

              return (
                <React.Fragment key={tx.id}>
                  <tr
                    onKeyDown={(event) => {
                      if (editingId === tx.id && event.key === 'Escape') {
                        handleCancelEdit();
                      }
                    }}
                  >
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {new Date(tx.transaction_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {editingId === tx.id
                          ? (
                            <input
                              className="tx-input"
                              aria-label={`Vendor for ${tx.vendor}`}
                              style={{ width: '100%', height: '34px' }}
                              value={editForm.vendor}
                              onChange={e => setEditForm({ ...editForm, vendor: e.target.value })}
                            />
                          )
                          : <span style={{ fontWeight: 600 }}>{tx.vendor}</span>
                        }
                        {tx.duplicate_score > 0.8 && (
                          <span className="tx-badge tx-badge-red">Possible Dup</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <span className={`tx-badge ${typeMeta.badgeClass}`}>
                        {typeMeta.label}
                      </span>
                    </td>
                    <td>
                      {editingId === tx.id
                        ? (
                          <input
                            className="tx-input"
                            aria-label={`Category for ${tx.vendor}`}
                            style={{ width: '100%', height: '34px' }}
                            value={editForm.category}
                            onChange={e => setEditForm({ ...editForm, category: e.target.value })}
                          />
                        )
                        : <span style={{ color: 'var(--text-secondary)' }}>{tx.category}</span>
                      }
                    </td>
                    <td className={`tx-amount ${isIncome ? 'tx-amount--income' : ''}`}>
                      {editingId === tx.id
                        ? (
                          <input
                            className="tx-input"
                            type="number"
                            step="0.01"
                            min="0.01"
                            aria-label={`Amount for ${tx.vendor}`}
                            style={{ width: '110px', height: '34px' }}
                            value={editForm.amount}
                            onChange={e => setEditForm({ ...editForm, amount: e.target.value })}
                          />
                        )
                        : `${isIncome ? '+' : '−'}${formatAmount(tx.amount)}`
                      }
                    </td>
                    <td>
                      <span className={`tx-badge ${statusMeta.badgeClass}`}>
                        {statusMeta.label}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'nowrap', alignItems: 'center' }}>
                        <button
                          type="button"
                          className="tx-ghost-btn"
                          aria-expanded={expandedId === tx.id}
                          aria-controls={ocrPanelId}
                          aria-label={`${expandedId === tx.id ? 'Hide' : 'View'} OCR details for ${tx.vendor}`}
                          onClick={() => handleExpand(tx.id)}
                        >
                          {expandedId === tx.id ? 'Hide OCR' : 'View OCR'}
                        </button>
                        {canEdit && (editingId === tx.id
                          ? (
                            <>
                              <button
                                type="button"
                                className="tx-ghost-btn tx-ghost-btn--save"
                                disabled={Boolean(savingId)}
                                aria-label={`Save changes for ${tx.vendor}`}
                                onClick={() => handleSave(tx.id)}
                              >
                                {savingId === tx.id ? 'Saving...' : 'Save'}
                              </button>
                              <button
                                type="button"
                                className="tx-ghost-btn tx-ghost-btn--muted"
                                disabled={Boolean(savingId)}
                                aria-label={`Cancel editing ${tx.vendor}`}
                                onClick={handleCancelEdit}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="tx-ghost-btn"
                              aria-label={`Edit transaction for ${tx.vendor}`}
                              onClick={() => handleEdit(tx)}
                            >
                              Edit
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                  {expandedId === tx.id && (
                    <tr>
                      <td colSpan="7" style={{ padding: 0 }}>
                        <div id={ocrPanelId} className="tx-ocr-panel" role="region" aria-label={`OCR details for ${tx.vendor}`}>
                          {expandedData ? (
                            <div className="tx-ocr-grid">
                              <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
                                <div>
                                  <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase', marginBottom: '4px' }}>Extraction Confidence</span>
                                  <strong style={{ color: (expandedData.document?.extraction_confidence || tx.confidence_score) > 0.8 ? 'var(--accent-green)' : 'var(--accent-amber)' }}>
                                    {Number((expandedData.document?.extraction_confidence || tx.confidence_score) * 100).toFixed(1)}%
                                  </strong>
                                </div>
                                {tx.duplicate_score > 0.8 && (
                                  <div>
                                    <span style={{ color: 'var(--accent-red)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase', marginBottom: '4px' }}>Duplicate Warning</span>
                                    <strong>Matches #{tx.duplicate_of_transaction_id?.substring(0, 8)}...</strong>
                                  </div>
                                )}
                              </div>
                              <div style={{ marginTop: '12px' }}>
                                <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase', marginBottom: '8px' }}>Raw Extracted Text</span>
                                <div className="tx-ocr-pre">
                                  {expandedData.document?.extracted_text || expandedData.document?.text_content || 'No raw text available'}
                                </div>
                              </div>
                              <div style={{ marginTop: '12px' }}>
                                <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase', marginBottom: '8px' }}>
                                  Source Document
                                </span>
                                {loadingPreview ? (
                                  <span role="status" aria-live="polite" style={{ color: 'var(--text-secondary)' }}>Loading document preview...</span>
                                ) : previewError ? (
                                  <span role="alert" style={{ color: 'var(--accent-red)' }}>{previewError}</span>
                                ) : previewUrl && expandedData.document?.file_type?.startsWith('image/') ? (
                                  <img
                                    src={previewUrl}
                                    alt={expandedData.document?.original_name || 'Uploaded document'}
                                    style={{ maxWidth: '100%', maxHeight: '480px', borderRadius: '8px', border: '1px solid var(--border)' }}
                                  />
                                ) : previewUrl && expandedData.document?.file_type === 'application/pdf' ? (
                                  <iframe
                                    src={previewUrl}
                                    title={expandedData.document?.original_name || 'Uploaded document'}
                                    style={{ width: '100%', height: '480px', border: '1px solid var(--border)', borderRadius: '8px', background: 'var(--bg)' }}
                                  />
                                ) : previewUrl ? (
                                  <a
                                    href={previewUrl}
                                    download={expandedData.document?.original_name || 'document'}
                                    rel="noreferrer"
                                    className="tx-ghost-btn"
                                    style={{ padding: 0 }}
                                  >
                                    Download document
                                  </a>
                                ) : (
                                  <span style={{ color: 'var(--text-secondary)' }}>No document preview available</span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span role={previewError ? 'alert' : 'status'} aria-live="polite" style={{ color: previewError ? 'var(--accent-red)' : 'var(--text-secondary)' }}>
                              {previewError || 'Loading receipt details...'}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        <nav aria-label="Transactions pagination" className="tx-pagination">
          <span aria-live="polite" style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
            Page {page} · {transactions.length} shown · {total} total
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="tx-btn" disabled={loading || page === 1} onClick={() => setPage(page - 1)}>Previous</button>
            <button type="button" className="tx-btn" disabled={loading || page * pageSize >= total} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </nav>
      </div>
    </div>
  );
}
