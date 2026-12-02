import { useEffect, useId, useRef, useState } from 'react';
import { deferEffect } from '../../lib/defer-effect';
import { focusElementById, getRouteAccessibilityMeta } from '../../lib/accessibility';

function getDestinationMainLandmark() {
  const mainTarget = document.getElementById('main-content');
  if (!mainTarget || mainTarget.hasAttribute('data-route-fallback')) {
    return null;
  }
  return mainTarget;
}

function isFocusableRestoreTarget(element) {
  return Boolean(
    element
    && document.contains(element)
    && !element.disabled
    && !element.hasAttribute('disabled')
    && element.getAttribute('aria-disabled') !== 'true'
    && !element.closest('[inert]')
  );
}

/**
 * WCAG 2.4.1 Bypass Blocks: lets keyboard and screen-reader users jump past repeated navigation.
 */
export function SkipLink({ targetId = 'main-content', label = 'Skip to main content' }) {
  function handleClick(event) {
    if (focusElementById(targetId)) {
      event.preventDefault();
    }
  }

  return (
    <a className="skip-link" href={`#${targetId}`} onClick={handleClick}>
      {label}
    </a>
  );
}

/**
 * WCAG 2.4.2 Page Titled & 4.1.3 Status Messages:
 * Synchronizes document.title on every route, announces client-side navigation,
 * and moves focus to the resolved destination main landmark once lazy chunks finish loading.
 */
export function RouteAnnouncer({ pathname, isAuthenticated }) {
  const [announcement, setAnnouncement] = useState('');
  const previousPathnameRef = useRef(pathname);

  useEffect(() => {
    const meta = getRouteAccessibilityMeta(pathname, isAuthenticated);
    document.title = meta.title;

    if (previousPathnameRef.current === pathname) {
      return undefined;
    }

    previousPathnameRef.current = pathname;

    return deferEffect(() => {
      setAnnouncement(`Navigated to ${meta.announcement}`);

      const focusDestination = () => {
        const mainTarget = getDestinationMainLandmark();
        if (!mainTarget) {
          return false;
        }
        if (!mainTarget.contains(document.activeElement)) {
          mainTarget.focus({ preventScroll: true });
        }
        return true;
      };

      if (focusDestination() || typeof MutationObserver !== 'function' || !document.body) {
        return undefined;
      }

      const observer = new MutationObserver(() => {
        if (focusDestination()) {
          observer.disconnect();
        }
      });

      observer.observe(document.body, { childList: true, subtree: true });
      return () => observer.disconnect();
    });
  }, [pathname, isAuthenticated]);

  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {announcement}
    </div>
  );
}

/**
 * WCAG 2.4.4 / 3.2.5: informs assistive technology users when a link opens a new browser tab.
 */
export function ExternalLinkCue() {
  return <span className="sr-only"> (opens in a new tab)</span>;
}

/**
 * WAI-ARIA Alert Dialog pattern using native <dialog> for focus containment,
 * inert background, Escape dismissal, and focus restoration.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onCancel,
  onConfirm
}) {
  const dialogRef = useRef(null);
  const cancelButtonRef = useRef(null);
  const previousFocusRef = useRef(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const dialog = dialogRef.current;
    if (!dialog) {
      return undefined;
    }

    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    if (!dialog.open && typeof dialog.showModal === 'function') {
      dialog.showModal();
    }

    cancelButtonRef.current?.focus();

    return () => {
      if (dialog.open) {
        dialog.close();
      }
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (isFocusableRestoreTarget(previous)) {
        previous.focus();
      } else {
        getDestinationMainLandmark()?.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      className="spark-confirm-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) {
          onCancel?.();
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onCancel?.();
        }
      }}
    >
      <div className="spark-confirm-dialog-body">
        <h2 id={titleId} className="spark-confirm-dialog-title">{title}</h2>
        <p id={descriptionId} className="spark-confirm-dialog-copy">{message}</p>
        <div className="spark-confirm-dialog-actions">
          <button
            ref={cancelButtonRef}
            type="button"
            className="secondary-btn spark-confirm-dialog-btn"
            disabled={busy}
            onClick={() => onCancel?.()}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`spark-confirm-dialog-btn spark-confirm-dialog-btn--${tone}`}
            disabled={busy}
            onClick={() => onConfirm?.()}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/**
 * WCAG 1.1.1 Non-text Content: wraps visual charts with an accessible figure label,
 * narrative summary, and screen-reader data table fallback.
 */
export function AccessibleChartFigure({
  label,
  summary,
  columns = [],
  rows = [],
  className = '',
  style,
  children
}) {
  return (
    <figure
      className={`spark-chart-figure ${className}`.trim()}
      style={style}
      role="group"
      aria-label={label}
    >
      <figcaption className="sr-only">{summary || label}</figcaption>
      <div aria-hidden="true" style={{ width: '100%', height: '100%' }}>
        {children}
      </div>
      {rows.length > 0 && columns.length > 0 && (
        <table className="sr-only">
          <caption>{label}</caption>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  cellIndex === 0
                    ? <th key={cellIndex} scope="row">{cell}</th>
                    : <td key={cellIndex}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}
