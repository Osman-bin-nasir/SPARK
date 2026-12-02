import { buildFormState, buildTransactionPayload } from '../lib/approval-form';
import { deferEffect } from '../lib/defer-effect';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { del, get, getBlob, patch } from '../services/http';
import { endpoints } from '../services/endpoints';
import { pageCache } from '../services/page-cache';
import { getStoredUser, getAccessToken } from '../services/session';
import { markDashboardSnapshotStale } from '../features/dashboard/dashboard.cache';
import { ConfirmDialog } from '../components/ui/accessibility';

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

function getFormValidationMessage(form) {
  if (!form.vendor.trim()) {
    return 'Vendor is required.';
  }

  if (!form.category.trim()) {
    return 'Category is required.';
  }

  const amount = Number(form.amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    return 'Amount must be a positive number.';
  }

  if (!form.transaction_date || Number.isNaN(Date.parse(form.transaction_date))) {
    return 'Transaction date must be valid.';
  }

  return '';
}

export default function ApprovalsPage({ activeOrganizationId, token: tokenProp, user: userProp }) {
  const token = tokenProp || getAccessToken() || '';
  const user = userProp || getStoredUser();
  const organizationId = activeOrganizationId || resolveActiveOrganizationId(user);
  const authHeaders = useMemo(() => ({
    token,
    headers: organizationId ? { 'X-Organization-Id': organizationId } : {}
  }), [token, organizationId]);
  const [queuePage, setQueuePage] = useState(1);
  const [totalPending, setTotalPending] = useState(0);
  const approvalsCacheKey = `${organizationId}:${queuePage}`;
  const listRequest = useRef(null);
  const canReview = ['founder', 'co-founder', 'admin'].includes(user?.organizations?.find(org => org.id === organizationId)?.role);

  const [pending, setPending] = useState([]);
  const [loading, setLoading] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [detail, setDetail] = useState(null);
  const [draft, setDraft] = useState({ identity: null, edits: {} });
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submittingAction, setSubmittingAction] = useState('');
  const [pageError, setPageError] = useState('');
  const [feedback, setFeedback] = useState({ tone: 'muted', text: '' });
  const [toast, setToast] = useState(null);

  useEffect(() => () => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
  }, [previewUrl]);

  useEffect(() => deferEffect(() => {
    if (currentIndex > pending.length - 1) {
      setCurrentIndex(Math.max(0, pending.length - 1));
    }
  }), [currentIndex, pending.length]);

  const fetchApprovals = useCallback(async () => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    if (!token || !organizationId) {
      setPending([]);
      setLoading(false);
      return;
    }

    const cached = pageCache.get('approvals', approvalsCacheKey);

    if (cached) {
      setPending(cached.data.items || []);
      setTotalPending(cached.data.pagination?.total || 0);
      setLoading(false);

      if (!pageCache.isStale('approvals', approvalsCacheKey)) {
        return;
      }
    }

    if (!cached) {
      setLoading(true);
    }

    setPageError('');

    try {
      const res = await get(`${endpoints.transactions}?status=pending_review&page=${queuePage}&page_size=20`, { ...authHeaders, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!res.items?.length && queuePage > 1) { setQueuePage(value => value - 1); return; }
      pageCache.set('approvals', approvalsCacheKey, res);
      setPending(res.items || []);
      setTotalPending(res.pagination?.total || 0);
    } catch (error) {
      if (!controller.signal.aborted && error.name !== 'AbortError') {
        setPageError(error.message || 'Failed to load pending approvals.');
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [token, organizationId, queuePage, authHeaders, approvalsCacheKey]);

  useEffect(() => deferEffect(() => {
    fetchApprovals();
    return () => listRequest.current?.abort();
  }), [fetchApprovals]);
  useEffect(() => deferEffect(() => {setCurrentIndex(0);setDetail(null);}),[organizationId,queuePage]);

  const tx = pending[currentIndex] || null;
  const reviewIdentity = tx ? `${organizationId}:${tx.id}` : null;
  // Keep only reviewer edits; untouched fields always use the latest queue data.
  if (draft.identity !== reviewIdentity) {
    setDraft({ identity: reviewIdentity, edits: {} });
  }
  const form = buildFormState(tx, draft.identity === reviewIdentity ? draft.edits : {});
  const updateFormField = (field, value) => {
    setDraft((current) => ({
      identity: reviewIdentity,
      edits: { ...(current.identity === reviewIdentity ? current.edits : {}), [field]: value }
    }));
  };

  const submittingActionRef = useRef('');
  useEffect(() => {
    submittingActionRef.current = submittingAction;
  }, [submittingAction]);

  useEffect(() => deferEffect(() => {
    if (submittingActionRef.current !== 'remove_duplicate') {
      setToast(null);
    }
  }), [tx]);

  useEffect(() => deferEffect(() => {
    setFeedback({ tone: 'muted', text: '' });
  }), [reviewIdentity]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function loadTransactionDetail() {
      setDetail(null);
      setPreviewError('');
      setLoadingPreview(false);
      setPreviewUrl('');

      if (!tx || !token || !organizationId) {
        return;
      }

      const shouldPreloadBlob = Boolean(
        tx.document && tx.document.storage_kind && tx.document.storage_kind !== 'inline_text'
      );

      if (shouldPreloadBlob) {
        setLoadingPreview(true);
      }

      const detailPromise = get(`${endpoints.transactions}/${tx.id}`, { ...authHeaders, signal: controller.signal });
      const blobPromise = shouldPreloadBlob
        ? getBlob(`${endpoints.transactions}/${tx.id}/document`, { ...authHeaders, signal: controller.signal })
            .then((blob) => ({ ok: true, blob }))
            .catch((error) => ({ ok: false, error }))
        : null;

      try {
        const transaction = await detailPromise;

        if (cancelled) {
          return;
        }

        setDetail(transaction);

        if (!transaction.document || transaction.document.storage_kind === 'inline_text') {
          setLoadingPreview(false);
          return;
        }

        if (blobPromise) {
          const docResult = await blobPromise;
          if (cancelled) {
            return;
          }

          if (docResult.ok) {
            const objectUrl = URL.createObjectURL(docResult.blob);
            setPreviewUrl(objectUrl);
          } else {
            setPreviewError(docResult.error?.message || 'Failed to load document preview.');
          }
          setLoadingPreview(false);
          return;
        }

        setLoadingPreview(true);

        try {
          const blob = await getBlob(`${endpoints.transactions}/${tx.id}/document`, { ...authHeaders, signal: controller.signal });
          const objectUrl = URL.createObjectURL(blob);

          if (cancelled) {
            URL.revokeObjectURL(objectUrl);
            return;
          }

          setPreviewUrl(objectUrl);
        } catch (error) {
          if (!cancelled) {
            setPreviewError(error.message || 'Failed to load document preview.');
          }
        } finally {
          if (!cancelled) {
            setLoadingPreview(false);
          }
        }
      } catch (error) {
        if (!cancelled) {
          setLoadingPreview(false);
          setPreviewError(error.message || 'Failed to load transaction details.');
        }
      }
    }

    loadTransactionDetail();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [tx, organizationId, token, authHeaders]);

  const activeTransaction = detail || tx;
  const document = activeTransaction?.document || null;
  const confidenceValue = Number(activeTransaction?.document?.extraction_confidence ?? activeTransaction?.confidence_score ?? 0);
  const confidence = Number.isFinite(confidenceValue) ? Math.max(0, Math.min(1, confidenceValue)) : 0;
  const strokeDash = 282 - (282 * confidence);
  const confidenceColor = confidence > 0.9 ? 'var(--accent-green)' : confidence > 0.7 ? 'var(--accent-amber)' : 'var(--accent-red)';
  const extractedText = document?.extracted_text || document?.text_content || '';

  const updatePendingTransaction = (updatedTransaction) => {
    setPending((items) => items.map((item) => (item.id === updatedTransaction.id ? { ...item, ...updatedTransaction } : item)));
  };

  const handleSaveChanges = async () => {
    if (!tx || submittingAction || !canReview) {
      return;
    }

    const validationMessage = getFormValidationMessage(form);

    if (validationMessage) {
      setFeedback({ tone: 'error', text: validationMessage });
      return;
    }

    const payload = buildTransactionPayload(form, tx);

    if (!Object.keys(payload).length) {
      setFeedback({ tone: 'muted', text: 'No changes to save yet.' });
      return;
    }

    setSubmittingAction('save');
    setFeedback({ tone: 'muted', text: '' });

    try {
      const updatedTransaction = await patch(`${endpoints.transactions}/${tx.id}`, payload, authHeaders);
      updatePendingTransaction(updatedTransaction);
      setDetail(updatedTransaction);
      setDraft({ identity: reviewIdentity, edits: {} });
      pageCache.bustNs('approvals');
      pageCache.bustNs('transactions');
      pageCache.bustNs('analytics');
      pageCache.bustNs('insights');
      pageCache.bustNs('finance_recent');
      markDashboardSnapshotStale(organizationId);
      setFeedback({ tone: 'success', text: 'Changes saved. This receipt is still pending review.' });
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message || 'Failed to save changes.' });
    } finally {
      setSubmittingAction('');
    }
  };

  const handleApprove = async () => {
    if (!tx || submittingAction || !canReview) {
      return;
    }

    const validationMessage = getFormValidationMessage(form);

    if (validationMessage) {
      setFeedback({ tone: 'error', text: validationMessage });
      return;
    }

    const payload = {
      ...buildTransactionPayload(form, tx),
      status: 'approved'
    };

    setSubmittingAction('approve');
    setFeedback({ tone: 'muted', text: '' });

    try {
      await patch(`${endpoints.transactions}/${tx.id}`, payload, authHeaders);

      const nextPending = pending.filter((item) => item.id !== tx.id);
      setPending(nextPending);
      setDetail(null);
      pageCache.bustNs('approvals');
      pageCache.bustNs('transactions');
      pageCache.bustNs('analytics');
      pageCache.bustNs('insights');
      pageCache.bustNs('finance_recent');
      markDashboardSnapshotStale(organizationId);
      await fetchApprovals();
      setCurrentIndex((current) => Math.min(current, Math.max(0, nextPending.length - 1)));
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message || 'Failed to approve receipt.' });
    } finally {
      setSubmittingAction('');
    }
  };

  const confirmRemoveDuplicate = () => {
    if (!tx) {
      return;
    }

    setToast({
      tone: 'warning',
      title: 'Remove duplicate transaction?',
      message: 'This will delete the duplicate receipt from SPARK and cannot be undone.'
    });
  };

  const handleRemoveDuplicate = async () => {
    if (!tx || submittingAction || !canReview) {
      return;
    }

    setSubmittingAction('remove_duplicate');
    setFeedback({ tone: 'muted', text: '' });

    try {
      await del(`${endpoints.transactions}/${tx.id}`, authHeaders);

      const nextPending = pending.filter((item) => item.id !== tx.id);
      setPending(nextPending);
      setDetail(null);
      pageCache.bustNs('approvals');
      pageCache.bustNs('transactions');
      pageCache.bustNs('analytics');
      pageCache.bustNs('insights');
      pageCache.bustNs('finance_recent');
      markDashboardSnapshotStale(organizationId);
      await fetchApprovals();
      setCurrentIndex((current) => Math.min(current, Math.max(0, nextPending.length - 1)));
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message || 'Failed to remove duplicate transaction.' });
    } finally {
      setSubmittingAction('');
      setToast(null);
    }
  };

  if (!token) {
    return (
      <div className="premium-page-container" style={{ padding: '40px' }}>
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Sign in to review receipts.</h1>
      </div>
    );
  }

  if (!organizationId) {
    return (
      <div className="premium-page-container" style={{ padding: '40px' }}>
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Select an organization to review receipts.</h1>
      </div>
    );
  }

  if (loading && pending.length === 0) {
    return <div className="premium-page-container" role="status" aria-live="polite" style={{ padding: '40px', color: 'var(--text-secondary)' }}>Loading pending approvals...</div>;
  }

  if (!loading && pageError && pending.length === 0) {
    return (
      <div className="premium-page-container" style={{ padding: '40px' }}>
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Approval queue unavailable</h1>
        <p role="alert" style={{ color: 'var(--accent-red)' }}>{pageError}</p>
        <button type="button" onClick={fetchApprovals}>Retry approvals</button>
      </div>
    );
  }

  if (!loading && pending.length === 0) {
    return (
      <div className="premium-page-container" style={{ padding: '40px' }}>
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Inbox Zero!</h1>
        <p style={{ color: 'var(--text-secondary)' }}>No receipts pending review.</p>
      </div>
    );
  }

  if (!activeTransaction) {
    return null;
  }

  const confidencePercent = Number(confidence * 100).toFixed(0);
  const hasValidationError = feedback.tone === 'error';
  const vendorInvalid = hasValidationError && !form.vendor.trim();
  const dateInvalid = hasValidationError && (!form.transaction_date || Number.isNaN(Date.parse(form.transaction_date)));
  const amountInvalid = hasValidationError && (!Number.isFinite(Number(form.amount)) || Number(form.amount) <= 0);
  const categoryInvalid = hasValidationError && !form.category.trim();

  return (
    <div className="premium-page-container" style={{ padding: '0', display: 'flex', flexDirection: 'column', height: '100%' }}>
      <style>
        {`
          .approvals-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; gap: 12px; flex-wrap: wrap; }
          .approvals-title { font-size: 1.5rem; font-weight: 600; margin: 0; }
          .approvals-subtitle { margin: 6px 0 0; color: var(--text-secondary); font-size: 0.9rem; }
          .approvals-layout { display: grid; grid-template-columns: 1fr 1.2fr; gap: 32px; flex: 1; min-height: 0; }
          @media (max-width: 768px) { .approvals-layout { grid-template-columns: minmax(0, 1fr); } }
          .approvals-left { background: var(--card); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; position: relative; min-height: 560px; }
          .document-preview { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.02); padding: 20px; }
          .dark .document-preview { background: rgba(255,255,255,0.02); }
          .document-preview img, .document-preview iframe { width: 100%; height: 100%; border: none; border-radius: 10px; }
          .document-preview-text { width: 100%; height: 100%; overflow: auto; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); padding: 20px; white-space: pre-wrap; font-family: monospace; color: var(--text-secondary); }
          .document-preview-empty { display: grid; gap: 10px; justify-items: center; text-align: center; color: var(--text-secondary); }
          .approvals-right { display: flex; flex-direction: column; gap: 24px; }
          .ocr-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 32px; position: relative; }
          .ocr-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 32px; gap: 20px; }
          .ocr-top-info h2 { margin: 0; font-size: 1.8rem; font-weight: 700; }
          .ocr-top-info p { margin: 4px 0 0; color: var(--text-secondary); font-size: 0.95rem; }
          .review-chip { margin-top: 12px; display: inline-flex; align-items: center; padding: 6px 10px; border-radius: 999px; font-size: 0.75rem; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; background: var(--warning-bg); color: var(--warning-text); border: 1px solid var(--warning-border); }
          .confidence-ring { position: relative; width: 64px; height: 64px; flex-shrink: 0; }
          .confidence-text { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 0.85rem; font-weight: 700; }
          .ocr-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
          .ocr-field { display: flex; flex-direction: column; gap: 6px; }
          .ocr-field label { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary); font-weight: 600; }
          .ocr-field input { background: transparent; border: 1px solid var(--border-strong); color: var(--text-primary); padding: 10px 14px; border-radius: 8px; font-size: 1rem; font-weight: 500; transition: border-color 150ms ease; }
          .ocr-field input:focus { border-color: var(--focus-ring); }
          .audit-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 24px; flex: 1; display: flex; flex-direction: column; gap: 18px; }
          .audit-card h3 { margin: 0; font-size: 0.9rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary); }
          .review-meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 20px; }
          .review-meta-item { display: grid; gap: 4px; }
          .review-meta-item span { color: var(--text-secondary); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.05em; }
          .review-meta-item strong { font-size: 0.95rem; }
          .ocr-text-block { margin: 0; max-height: 180px; overflow: auto; border: 1px solid var(--border); border-radius: 10px; background: rgba(0,0,0,0.02); padding: 14px; color: var(--text-secondary); white-space: pre-wrap; font-family: monospace; font-size: 0.84rem; }
          .dark .ocr-text-block { background: rgba(255,255,255,0.02); }
          .feedback-banner { border-radius: 10px; padding: 12px 14px; font-size: 0.9rem; }
          .feedback-banner.success { background: var(--success-bg); color: var(--success-text); border: 1px solid var(--success-border); }
          .feedback-banner.error { background: var(--error-bg); color: var(--error-text); border: 1px solid var(--error-border); }
          .feedback-banner.muted { background: rgba(148, 163, 184, 0.08); color: var(--text-secondary); border: 1px solid var(--border); }
          .duplicate-actions { display: flex; justify-content: flex-start; }
          .btn-danger,
          .btn-secondary,
          .btn-approve {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            text-align: center;
            line-height: 1.2;
            min-height: 56px;
            padding: 0 16px;
            box-sizing: border-box;
            width: 100%;
          }
          .btn-danger { background: var(--error-bg); border: 1px solid var(--error-border); color: var(--error-text); border-radius: 8px; font-size: 0.92rem; font-weight: 600; cursor: pointer; transition: all 150ms ease; }
          .btn-danger:hover:not(:disabled) { background: var(--btn-danger-bg); border-color: var(--btn-danger-bg); color: #ffffff; }
          .approvals-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: auto; }
          .btn-secondary { background: transparent; border: 1px solid var(--border-strong); color: var(--text-primary); border-radius: 8px; font-size: 1rem; font-weight: 600; cursor: pointer; transition: all 150ms ease; }
          .btn-secondary:hover:not(:disabled) { background: rgba(59, 130, 246, 0.08); border-color: var(--accent-blue); color: var(--text-primary); }
          .btn-approve { background: var(--btn-primary-bg); border: 1px solid transparent; color: #ffffff; border-radius: 8px; font-size: 1rem; font-weight: 600; cursor: pointer; transition: transform 150ms ease, box-shadow 150ms ease, background 150ms ease; box-shadow: var(--glow-shadow); }
          .btn-approve:hover:not(:disabled) { background: var(--btn-primary-hover); transform: scale(0.99); box-shadow: 0 4px 20px rgba(37, 99, 235, 0.3); }
          .btn-secondary:disabled, .btn-approve:disabled, .btn-danger:disabled { opacity: 0.6; cursor: not-allowed; }
          .pagination-controls { display: flex; gap: 8px; align-items: center; }
          .page-btn { background: var(--card); border: 1px solid var(--border-strong); color: var(--text-primary); width: 36px; height: 36px; border-radius: 6px; display: flex; align-items: center; justify-content: center; cursor: pointer; }
          .page-btn:hover:not(:disabled) { background: var(--border); color: var(--text-primary); }
          .page-btn:disabled { opacity: 0.5; cursor: not-allowed; }
          @media (max-width: 1024px) {
            .approvals-layout { grid-template-columns: 1fr; }
            .approvals-left { min-height: 360px; }
          }
          @media (max-width: 640px) {
            .ocr-grid, .review-meta, .approvals-actions { grid-template-columns: 1fr; }
            .ocr-card { padding: 24px; }
          }
        `}
      </style>

      <ConfirmDialog
        open={Boolean(toast)}
        title={toast?.title || 'Remove duplicate transaction?'}
        message={toast?.message || 'This will delete the duplicate receipt from SPARK and cannot be undone.'}
        confirmLabel={submittingAction === 'remove_duplicate' ? 'Removing...' : 'Remove'}
        cancelLabel="Cancel"
        tone="danger"
        busy={submittingAction === 'remove_duplicate'}
        onCancel={() => setToast(null)}
        onConfirm={handleRemoveDuplicate}
      />

      <div className="approvals-header">
        <div>
          <h1 className="approvals-title">Pending Approvals <span>({totalPending})</span></h1>
          <p className="approvals-subtitle">Review the extracted fields, save corrections if needed, then approve the transaction.</p>
        </div>
        <nav className="pagination-controls" aria-label="Approval queue navigation">
          <span aria-live="polite" style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginRight: '8px' }}>
            {(queuePage - 1) * 20 + currentIndex + 1} of {totalPending}
          </span>
          <button
            type="button"
            className="page-btn"
            aria-label="Previous receipt"
            disabled={Boolean(submittingAction) || loading || (currentIndex === 0 && queuePage === 1)}
            onClick={() => currentIndex > 0 ? setCurrentIndex(currentIndex - 1) : setQueuePage(value => value - 1)}
          >
            <span aria-hidden="true">&lt;</span>
          </button>
          <button
            type="button"
            className="page-btn"
            aria-label="Next receipt"
            disabled={Boolean(submittingAction) || loading || (queuePage - 1) * 20 + currentIndex + 1 >= totalPending}
            onClick={() => currentIndex < pending.length - 1 ? setCurrentIndex(currentIndex + 1) : setQueuePage(value => value + 1)}
          >
            <span aria-hidden="true">&gt;</span>
          </button>
        </nav>
      </div>

      {pageError && <p className="error" role="alert" style={{ marginBottom: '16px' }}>{pageError}</p>}
      <div className="approvals-layout">
        <section className="approvals-left" aria-label="Receipt document preview">
          <div className="document-preview">
            {loadingPreview ? (
              <div className="document-preview-empty" role="status" aria-live="polite">
                <span>Loading receipt preview...</span>
              </div>
            ) : document?.storage_kind === 'inline_text' ? (
              <pre className="document-preview-text">{extractedText || 'No extracted text available.'}</pre>
            ) : previewError ? (
              <div className="document-preview-empty" role="alert">
                <span style={{ color: 'var(--accent-red)' }}>{previewError}</span>
              </div>
            ) : previewUrl && document?.file_type?.startsWith('image/') ? (
              <img src={previewUrl} alt={document?.original_name || 'Uploaded receipt'} />
            ) : previewUrl && document?.file_type === 'application/pdf' ? (
              <iframe src={previewUrl} title={document?.original_name || 'Uploaded receipt'} />
            ) : previewUrl ? (
              <div className="document-preview-empty">
                <a href={previewUrl} download={document?.original_name || 'document'}>Download document</a>
              </div>
            ) : (
              <div className="document-preview-empty">
                <span>No document preview available.</span>
                <span style={{ fontSize: '0.78rem' }}>{document?.original_name || document?.stored_name || 'Document not attached'}</span>
              </div>
            )}
          </div>
        </section>

        <div className="approvals-right">
          <section className="ocr-card" aria-label="Extracted transaction details">
            <div className="ocr-header">
              <div className="ocr-top-info">
                <h2>${Number(activeTransaction.amount).toFixed(2)}</h2>
                <p>{activeTransaction.vendor}</p>
                <span className="review-chip">Pending Review</span>
              </div>
              <div
                className="confidence-ring"
                role="img"
                aria-label={`Extraction confidence: ${confidencePercent}%`}
              >
                <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false" style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }}>
                  <circle cx="50" cy="50" r="45" fill="none" stroke="var(--border)" strokeWidth="8" />
                  <circle cx="50" cy="50" r="45" fill="none" stroke={confidenceColor} strokeWidth="8" strokeDasharray="282" strokeDashoffset={strokeDash} style={{ transition: 'stroke-dashoffset 1s ease' }} />
                </svg>
                <div className="confidence-text" aria-hidden="true" style={{ color: confidenceColor }}>
                  {confidencePercent}%
                </div>
              </div>
            </div>

            <div className="ocr-grid">
              <div className="ocr-field">
                <label htmlFor="approval-vendor">Merchant</label>
                <input
                  id="approval-vendor"
                  type="text"
                  value={form.vendor}
                  aria-invalid={vendorInvalid}
                  aria-describedby={vendorInvalid ? 'approval-feedback' : undefined}
                  onChange={(event) => updateFormField('vendor', event.target.value)}
                />
              </div>
              <div className="ocr-field">
                <label htmlFor="approval-date">Date</label>
                <input
                  id="approval-date"
                  type="date"
                  value={form.transaction_date}
                  aria-invalid={dateInvalid}
                  aria-describedby={dateInvalid ? 'approval-feedback' : undefined}
                  onChange={(event) => updateFormField('transaction_date', event.target.value)}
                />
              </div>
              <div className="ocr-field">
                <label htmlFor="approval-amount">Amount</label>
                <input
                  id="approval-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.amount}
                  aria-invalid={amountInvalid}
                  aria-describedby={amountInvalid ? 'approval-feedback' : undefined}
                  onChange={(event) => updateFormField('amount', event.target.value)}
                />
              </div>
              <div className="ocr-field">
                <label htmlFor="approval-category">Category</label>
                <input
                  id="approval-category"
                  type="text"
                  value={form.category}
                  aria-invalid={categoryInvalid}
                  aria-describedby={categoryInvalid ? 'approval-feedback' : undefined}
                  onChange={(event) => updateFormField('category', event.target.value)}
                />
              </div>
            </div>
          </section>

          <section className="audit-card" aria-labelledby="approval-context-heading">
            <h3 id="approval-context-heading">Review Context</h3>

            <div className="review-meta">
              <div className="review-meta-item">
                <span>Submitted</span>
                <strong>{new Date(activeTransaction.created_at).toLocaleString()}</strong>
              </div>
              <div className="review-meta-item">
                <span>Document</span>
                <strong>{document?.original_name || document?.stored_name || 'No attachment'}</strong>
              </div>
              <div className="review-meta-item">
                <span>Duplicate Check</span>
                <strong>{activeTransaction.duplicate_score > 0.8 ? `Possible duplicate (${Math.round(activeTransaction.duplicate_score * 100)}%)` : 'No duplicate flagged'}</strong>
              </div>
              <div className="review-meta-item">
                <span>Review Outcome</span>
                <strong>Approving will mark this transaction as Approved.</strong>
              </div>
            </div>

            <div>
              <h3 style={{ marginBottom: '12px' }}>Extracted Text</h3>
              <pre className="ocr-text-block">{extractedText || 'No extracted text available for this document yet.'}</pre>
            </div>

            {feedback.text ? (
              <div
                id="approval-feedback"
                className={`feedback-banner ${feedback.tone}`}
                role={feedback.tone === 'error' ? 'alert' : 'status'}
                aria-live={feedback.tone === 'error' ? 'assertive' : 'polite'}
              >
                {feedback.text}
              </div>
            ) : null}

            {activeTransaction.duplicate_score > 0.8 ? (
              <div className="duplicate-actions">
                <button
                  key={activeTransaction.id}
                  type="button"
                  className="btn-danger"
                  disabled={submittingAction !== '' || !canReview}
                  onClick={confirmRemoveDuplicate}
                >
                  Remove Duplicate
                </button>
              </div>
            ) : null}

            <div className="approvals-actions">
              <button type="button" className="btn-secondary" disabled={submittingAction !== '' || !canReview} onClick={handleSaveChanges}>
                {submittingAction === 'save' ? 'Saving...' : 'Save Changes'}
              </button>
              <button type="button" className="btn-approve" disabled={submittingAction !== '' || !canReview} onClick={handleApprove}>
                {submittingAction === 'approve' ? 'Approving...' : 'Approve'}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
