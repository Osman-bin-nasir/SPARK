import { useEffect, useId, useRef, useState } from 'react';
import { deferEffect } from '../../lib/defer-effect';
import {
  getDashboardBudgets,
  getDashboardConfig,
  updateDashboardBudgets,
  updateDashboardConfig
} from './dashboard.api';

function getTodayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function BudgetConfigDialog({
  open,
  onClose,
  onSaved,
  token,
  organizationId,
  canEdit = false
}) {
  const dialogRef = useRef(null);
  const previousFocusRef = useRef(null);
  const titleId = useId();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [openingCash, setOpeningCash] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(getTodayIso);
  const [budgetRows, setBudgetRows] = useState([]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return undefined;
    }

    if (!open) {
      if (dialog.open) {
        dialog.close();
      }
      return undefined;
    }

    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    if (!dialog.open && typeof dialog.showModal === 'function') {
      dialog.showModal();
    }

    return () => {
      if (dialog.open) {
        dialog.close();
      }
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous && document.contains(previous) && !previous.disabled) {
        previous.focus();
      }
    };
  }, [open]);

  useEffect(() => deferEffect(() => {
    if (!open || !token || !organizationId) {
      return undefined;
    }

    let active = true;
    setLoading(true);
    setError('');
    setNotice('');

    Promise.all([
      getDashboardConfig({ token, organizationId }),
      getDashboardBudgets({ token, organizationId })
    ])
      .then(([config, budgets]) => {
        if (!active) return;
        setOpeningCash(
          config?.opening_cash_balance != null ? String(config.opening_cash_balance) : ''
        );
        setEffectiveDate(config?.opening_cash_effective_date || getTodayIso());
        const items = Array.isArray(budgets?.items) ? budgets.items : [];
        setBudgetRows(
          items.map((item, idx) => ({
            id: `budget-${idx}-${item.category}`,
            category: item.category || '',
            monthly_limit: item.monthly_limit != null ? String(item.monthly_limit) : ''
          }))
        );
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError.message || 'Failed to load finance configuration.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }), [open, token, organizationId]);

  function addBudgetRow() {
    setBudgetRows((rows) => [
      ...rows,
      { id: `budget-new-${Date.now()}-${rows.length}`, category: '', monthly_limit: '' }
    ]);
  }

  function updateBudgetRow(id, field, value) {
    setBudgetRows((rows) =>
      rows.map((row) => (row.id === id ? { ...row, [field]: value } : row))
    );
  }

  function removeBudgetRow(id) {
    setBudgetRows((rows) => rows.filter((row) => row.id !== id));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!canEdit || saving) return;

    setError('');
    setNotice('');

    const hasOpeningCashInput = String(openingCash).trim() !== '';
    const parsedCash = Number(openingCash);
    if (hasOpeningCashInput && (!Number.isFinite(parsedCash) || parsedCash < 0)) {
      setError('Opening cash balance must be zero or a positive number.');
      return;
    }

    if (hasOpeningCashInput && (!effectiveDate || Number.isNaN(Date.parse(effectiveDate)))) {
      setError('Select a valid effective date for your opening cash balance.');
      return;
    }

    const cleanedBudgets = [];
    const seenCategories = new Set();

    for (const row of budgetRows) {
      const category = String(row.category || '').trim();
      const limitStr = String(row.monthly_limit || '').trim();
      if (!category && !limitStr) {
        continue;
      }
      if (!category) {
        setError('Each budget row must include a category name.');
        return;
      }
      const normalized = category.toLowerCase();
      if (seenCategories.has(normalized)) {
        setError(`Duplicate category budget: ${category}.`);
        return;
      }
      seenCategories.add(normalized);

      const monthlyLimit = Number(limitStr);
      if (!Number.isFinite(monthlyLimit) || monthlyLimit <= 0) {
        setError(`Monthly limit for "${category}" must be a positive number.`);
        return;
      }
      cleanedBudgets.push({ category, monthly_limit: monthlyLimit });
    }

    setSaving(true);
    try {
      const tasks = [
        updateDashboardBudgets({
          token,
          organizationId,
          payload: { items: cleanedBudgets }
        })
      ];

      if (hasOpeningCashInput) {
        tasks.push(
          updateDashboardConfig({
            token,
            organizationId,
            payload: {
              opening_cash_balance: parsedCash,
              opening_cash_effective_date: effectiveDate
            }
          })
        );
      }

      await Promise.all(tasks);
      setNotice('Saved finance baseline and category budgets.');
      onSaved?.();
      onClose?.();
    } catch (requestError) {
      setError(requestError.message || 'Unable to save finance settings.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      className="budget-config-dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose?.();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) {
          onClose?.();
        }
      }}
    >
      <form className="budget-config-form" onSubmit={handleSubmit}>
        <div className="budget-config-header">
          <div>
            <h2 id={titleId} className="budget-config-title">Budgets & Cash Baseline</h2>
            <p className="budget-config-subtitle">
              Configure your opening cash balance and monthly category spend caps to power runway and proactive budget alerts.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close budgets and cash dialog"
            disabled={saving}
            onClick={() => onClose?.()}
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        {loading ? (
          <div className="budget-config-loading" role="status" aria-live="polite">
            Loading workspace finance configuration...
          </div>
        ) : (
          <div className="budget-config-body">
            {error && <p className="error" role="alert">{error}</p>}
            {notice && <p className="notice" role="status" aria-live="polite">{notice}</p>}
            {!canEdit && (
              <p className="notice" role="status">
                Only workspace founders and admins can edit opening cash or monthly budget limits.
              </p>
            )}

            <fieldset className="budget-config-section" disabled={!canEdit || saving}>
              <legend className="budget-config-legend">Opening Cash Balance</legend>
              <div className="budget-config-grid">
                <div className="budget-config-field">
                  <label htmlFor="budget-opening-cash">Opening Cash (USD)</label>
                  <input
                    id="budget-opening-cash"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="e.g. 250000"
                    value={openingCash}
                    onChange={(event) => setOpeningCash(event.target.value)}
                  />
                </div>
                <div className="budget-config-field">
                  <label htmlFor="budget-effective-date">Effective Date</label>
                  <input
                    id="budget-effective-date"
                    type="date"
                    value={effectiveDate}
                    onChange={(event) => setEffectiveDate(event.target.value)}
                  />
                </div>
              </div>
            </fieldset>

            <fieldset className="budget-config-section" disabled={!canEdit || saving}>
              <div className="budget-config-section-head">
                <legend className="budget-config-legend">Monthly Category Budgets</legend>
                {canEdit && (
                  <button
                    type="button"
                    className="secondary-btn budget-add-row-btn"
                    onClick={addBudgetRow}
                  >
                    + Add Category
                  </button>
                )}
              </div>

              {budgetRows.length === 0 ? (
                <p className="budget-empty-hint">
                  No category caps configured yet. Add categories like Cloud Infrastructure, Software &amp; SaaS, or Marketing.
                </p>
              ) : (
                <div className="budget-rows-stack">
                  {budgetRows.map((row, index) => (
                    <div key={row.id} className="budget-edit-row">
                      <div className="budget-config-field">
                        <label htmlFor={`budget-cat-${row.id}`} className={index > 0 ? 'sr-only' : ''}>
                          Category
                        </label>
                        <input
                          id={`budget-cat-${row.id}`}
                          type="text"
                          placeholder="e.g. Cloud Infrastructure"
                          value={row.category}
                          onChange={(event) => updateBudgetRow(row.id, 'category', event.target.value)}
                        />
                      </div>
                      <div className="budget-config-field">
                        <label htmlFor={`budget-limit-${row.id}`} className={index > 0 ? 'sr-only' : ''}>
                          Monthly Limit (USD)
                        </label>
                        <input
                          id={`budget-limit-${row.id}`}
                          type="number"
                          min="1"
                          step="1"
                          placeholder="5000"
                          value={row.monthly_limit}
                          onChange={(event) => updateBudgetRow(row.id, 'monthly_limit', event.target.value)}
                        />
                      </div>
                      {canEdit && (
                        <button
                          type="button"
                          className="secondary-btn budget-remove-row-btn"
                          aria-label={`Remove budget for ${row.category || `row ${index + 1}`}`}
                          onClick={() => removeBudgetRow(row.id)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </fieldset>
          </div>
        )}

        <div className="budget-config-footer">
          <button
            type="button"
            className="secondary-btn budget-footer-btn"
            disabled={saving}
            onClick={() => onClose?.()}
          >
            Cancel
          </button>
          {canEdit && (
            <button
              type="submit"
              className="budget-footer-btn"
              disabled={loading || saving}
            >
              {saving ? 'Saving...' : 'Save Configuration'}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
