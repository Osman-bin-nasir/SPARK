import { deferEffect } from '../lib/defer-effect';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { get, getBlob, patch } from '../services/http';
import { endpoints } from '../services/endpoints';
import { pageCache } from '../services/page-cache';
import { getStoredUser, getAccessToken } from '../services/session';
import { markDashboardSnapshotStale } from '../features/dashboard/dashboard.cache';
import { ExternalLinkCue } from '../components/ui/accessibility';

const GOOGLE_SHEET_WINDOWS = [
  { value: '1m', label: '1M' },
  { value: '3m', label: '3M' },
  { value: '6m', label: '6M' },
  { value: '12m', label: '12M' }
];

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
    badgeClass: 'badge-green'
  },
  auto_verified: {
    label: 'Auto Verified',
    badgeClass: 'badge-blue'
  },
  pending_review: {
    label: 'Pending Review',
    badgeClass: 'badge-yellow'
  }
};

function getReviewStatusMeta(transaction) {
  const reviewStatus = transaction?.review_status || transaction?.status || 'pending_review';

  return REVIEW_STATUS_META[reviewStatus] || {
    label: reviewStatus.replace(/_/g, ' '),
    badgeClass: 'badge-yellow'
  };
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
  const filters = useMemo(() => ({ status: searchParams.get('status') || '', vendor: searchParams.get('vendor') || '' }), [searchParams]);
  const page = Math.max(1, Number.parseInt(searchParams.get('page'), 10) || 1);
  const listRequest = useRef(null);
  const detailRequest = useRef(null);
  const [total, setTotal] = useState(0);
  const [pageError, setPageError] = useState('');
  const [savingId, setSavingId] = useState('');

  function setFilters(nextFilters) {
    setSearchParams({ ...nextFilters, page: '1' });
  }
  function setPage(nextPage) {
    setSearchParams({ ...filters, page: String(nextPage) });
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
        page,
        pageSize,
        ...(filters.status && { status: filters.status }),
        ...(filters.vendor && { vendor: filters.vendor })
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
      // Bust namespace cache because edits change the list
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
    <div className="premium-page-container">
      <style>
        {`
          .premium-page-container { padding: 0; }
          .premium-table-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; margin-bottom: 12px; }
          .premium-table-title { font-size: 1.5rem; font-weight: 600; margin: 0; }
          .premium-controls { display: flex; gap: 12px; flex-wrap: wrap; }
          .premium-input, .premium-select { background: var(--card); border: 1px solid var(--border-strong); color: var(--text-primary); padding: 8px 12px; border-radius: 6px; font-size: 0.9rem; }
          .premium-btn { background: var(--card); border: 1px solid var(--border-strong); color: var(--text-primary); padding: 8px 16px; border-radius: 6px; font-size: 0.9rem; font-weight: 500; cursor: pointer; transition: all 150ms ease; }
          .premium-btn:hover:not(:disabled) { background: var(--border); color: var(--text-primary); transform: none; box-shadow: none; }
          .premium-btn:disabled { opacity: 0.6; cursor: not-allowed; }
          .premium-table-wrapper { background: var(--card); border: 1px solid var(--border); border-radius: 12px; overflow-x: auto; }
          .premium-table { width: 100%; border-collapse: collapse; text-align: left; }
          .premium-table th { padding: 16px; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary); border-bottom: 1px solid var(--border); font-weight: 600; }
          .premium-table td { padding: 16px; font-size: 0.9rem; border-bottom: 1px solid var(--border); color: var(--text-primary); transition: background 150ms ease; }
          .premium-table tbody tr:hover td { background: rgba(148, 163, 184, 0.06); }
          .premium-table tbody tr:last-child td { border-bottom: none; }
          .premium-badge { display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 100px; font-size: 0.75rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; }
          .badge-blue { background: var(--notice-bg); color: var(--notice-text); border: 1px solid var(--notice-border); }
          .badge-green { background: var(--success-bg); color: var(--success-text); border: 1px solid var(--success-border); }
          .badge-yellow { background: var(--warning-bg); color: var(--warning-text); border: 1px solid var(--warning-border); }
          .badge-red { background: var(--error-bg); color: var(--error-text); border: 1px solid var(--error-border); }
          .premium-ghost-btn { background: transparent; border: none; color: var(--accent-blue); font-size: 0.85rem; font-weight: 600; cursor: pointer; padding: 6px 10px; height: auto; min-height: 32px; border-radius: 4px; transition: background 150ms ease, color 150ms ease; box-shadow: none; }
          .premium-ghost-btn:hover:not(:disabled) { background: var(--notice-bg); color: var(--notice-text); transform: none; box-shadow: none; }
          .premium-ocr-panel { background: rgba(0,0,0,0.02); padding: 24px; border-bottom: 1px solid var(--border); }
          .dark .premium-ocr-panel { background: rgba(255,255,255,0.02); }
          .premium-ocr-grid { display: grid; gap: 12px; font-size: 0.85rem; }
          .premium-ocr-pre { background: var(--bg); padding: 12px; border-radius: 6px; border: 1px solid var(--border); white-space: pre-wrap; font-family: monospace; color: var(--text-secondary); max-height: 200px; overflow-y: auto; }
          .premium-sheets-note { margin-bottom: 24px; padding: 16px 18px; border-radius: 12px; border: 1px solid var(--success-border); background: var(--success-bg); display: grid; gap: 8px; }
          .premium-sheets-label { font-size: 0.72rem; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--success-text); }
          .premium-sheets-copy { margin: 0; color: var(--text-secondary); font-size: 0.9rem; line-height: 1.6; }
          .premium-sheets-status { margin: 0; color: var(--text-secondary); font-size: 0.85rem; }
          .premium-sheets-status.error { color: var(--accent-red); }
        `}
      </style>

      <div className="premium-table-header">
        <div>
          <h1 className="premium-table-title">Transactions</h1>
        </div>
        <form
          className="premium-controls"
          role="search"
          aria-label="Filter and export transactions"
          onSubmit={event => {
            event.preventDefault();
            const vendor = String(new FormData(event.currentTarget).get('vendor') || '').trim();
            if (vendor === filters.vendor) fetchTransactions(true);
            else setFilters({ ...filters, vendor });
          }}
        >
          <select
            className="premium-select"
            aria-label="Filter by review status"
            value={filters.status}
            onChange={e => setFilters({ ...filters, status: e.target.value })}
          >
            <option value="">All Statuses</option>
            <option value="approved">Approved</option>
            <option value="auto_verified">Auto Verified</option>
            <option value="pending_review">Pending Review</option>
          </select>
          <input
            className="premium-input"
            type="search"
            placeholder="Search vendor..."
            aria-label="Search vendor"
            name="vendor"
            key={filters.vendor}
            defaultValue={filters.vendor}
          />
          <button className="premium-btn" type="submit">Search</button>
          <select
            className="premium-select"
            aria-label="Google Sheets sync range"
            value={sheetRange}
            onChange={e => setSheetRange(e.target.value)}
          >
            {GOOGLE_SHEET_WINDOWS.map((window) => (
              <option key={window.value} value={window.value}>
                Google Sheets {window.label}
              </option>
            ))}
          </select>
          <button className="premium-btn" type="button" onClick={handleOpenGoogleSheets} disabled={sheetSyncing || !organizationId}>
            {sheetSyncing ? 'Syncing Sheet...' : 'Sync Google Sheets'}
          </button>
        </form>
      </div>

      <div className="premium-sheets-note">
        <span className="premium-sheets-label">Google Sheets View</span>
        <p className="premium-sheets-copy">
          Only the active organisation&apos;s transactions are exported into Google Sheets. The `1M`, `3M`, `6M`, and `12M` tabs are generated from your database, and edits inside Google Sheets do not update SPARK transactions.
        </p>
        {sheetError ? (
          <p className="premium-sheets-status error" role="alert">{sheetError}</p>
        ) : sheetInfo?.selected_tab ? (
          <p className="premium-sheets-status" role="status" aria-live="polite">
            Last synced {sheetInfo.selected_tab.label} with {sheetInfo.selected_tab.row_count} transactions on {new Date(sheetInfo.synced_at).toLocaleString()}.{' '}
            <a href={sheetInfo.selected_tab.url} target="_blank" rel="noopener noreferrer" className="legal-link">
              Open Google Sheets
              <ExternalLinkCue />
            </a>
          </p>
        ) : (
          <p className="premium-sheets-status">Pick a time window, then sync and open the matching Google Sheets tab.</p>
        )}
      </div>

      <div className="premium-table-wrapper">
        {pageError && <p role="alert" style={{ padding: '16px' }}>{pageError} <button type="button" onClick={() => fetchTransactions(true)}>Retry</button></p>}
        <table className="premium-table">
          <caption className="sr-only">Organization transactions</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Vendor</th>
              <th scope="col">Category</th>
              <th scope="col">Amount</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan="6" role="status" aria-live="polite" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-secondary)' }}>Loading transactions...</td></tr>}
            {!loading && !transactions.length && !pageError && <tr><td colSpan="6" style={{ padding: '24px' }}>No transactions match these filters.</td></tr>}
            {!loading && transactions.map((tx) => {
              const statusMeta = getReviewStatusMeta(tx);
              const ocrPanelId = `transaction-ocr-${tx.id}`;

              return (
                <React.Fragment key={tx.id}>
                  <tr>
                    <td>{new Date(tx.transaction_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {editingId === tx.id
                          ? <input className="premium-input" aria-label={`Vendor for ${tx.vendor}`} style={{ width: '100%', padding: '4px 8px' }} value={editForm.vendor} onChange={e => setEditForm({ ...editForm, vendor: e.target.value })} />
                          : <span style={{ fontWeight: 500 }}>{tx.vendor}</span>
                        }
                        {tx.duplicate_score > 0.8 && <span className="premium-badge badge-red" style={{ padding: '2px 6px', fontSize: '11px' }}>Possible Dup</span>}
                      </div>
                    </td>
                    <td>
                      {editingId === tx.id
                        ? <input className="premium-input" aria-label={`Category for ${tx.vendor}`} style={{ width: '100%', padding: '4px 8px' }} value={editForm.category} onChange={e => setEditForm({ ...editForm, category: e.target.value })} />
                        : <span style={{ color: 'var(--text-secondary)' }}>{tx.category}</span>
                      }
                    </td>
                    <td style={{ fontWeight: 600 }}>
                      {editingId === tx.id
                        ? <input className="premium-input" type="number" step="0.01" min="0.01" aria-label={`Amount for ${tx.vendor}`} style={{ width: '100%', padding: '4px 8px' }} value={editForm.amount} onChange={e => setEditForm({ ...editForm, amount: e.target.value })} />
                        : `$${Number(tx.amount).toFixed(2)}`
                      }
                    </td>
                    <td>
                      <span className={`premium-badge ${statusMeta.badgeClass}`}>
                        {statusMeta.label}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          type="button"
                          className="premium-ghost-btn"
                          aria-expanded={expandedId === tx.id}
                          aria-controls={ocrPanelId}
                          aria-label={`${expandedId === tx.id ? 'Hide' : 'View'} OCR details for ${tx.vendor}`}
                          onClick={() => handleExpand(tx.id)}
                        >
                          {expandedId === tx.id ? 'Hide OCR' : 'View OCR'}
                        </button>
                        {canEdit && (editingId === tx.id
                          ? (
                            <button
                              type="button"
                              className="premium-ghost-btn"
                              disabled={Boolean(savingId)}
                              style={{ color: 'var(--accent-green)' }}
                              aria-label={`Save changes for ${tx.vendor}`}
                              onClick={() => handleSave(tx.id)}
                            >
                              {savingId === tx.id ? 'Saving...' : 'Save'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="premium-ghost-btn"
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
                      <td colSpan="6" style={{ padding: 0 }}>
                        <div id={ocrPanelId} className="premium-ocr-panel" role="region" aria-label={`OCR details for ${tx.vendor}`}>
                          {expandedData ? (
                            <div className="premium-ocr-grid">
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
                                    <strong>Matches #{tx.duplicate_of_transaction_id?.substring(0,8)}...</strong>
                                  </div>
                                )}
                              </div>
                              <div style={{ marginTop: '12px' }}>
                                <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '0.75rem', textTransform: 'uppercase', marginBottom: '8px' }}>Raw Extracted Text</span>
                                <div className="premium-ocr-pre">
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
                                    className="premium-ghost-btn"
                                    style={{ padding: 0 }}
                                  >
                                    Download document
                                  </a>
                                ) : (
                                  <span style={{ color: 'var(--text-secondary)' }}>No document preview available</span>
                                )}
                              </div>
                            </div>
                          ) : <span role={previewError ? 'alert' : 'status'} aria-live="polite" style={{ color: previewError ? 'var(--accent-red)' : 'var(--text-secondary)' }}>{previewError || 'Loading receipt details...'}</span>}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        <nav aria-label="Transactions pagination" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px', borderTop: '1px solid var(--border)', flexWrap: 'wrap', gap: '12px' }}>
          <span aria-live="polite" style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Page {page} · {transactions.length} shown · {total} total</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="premium-btn" disabled={loading || page === 1} onClick={() => setPage(page - 1)}>Previous</button>
            <button type="button" className="premium-btn" disabled={loading || page * pageSize >= total} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </nav>
      </div>
    </div>
  );
}
