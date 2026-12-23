import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { prefetchRoute } from '../../app/route-loaders';
import { getNextMenuIndex } from '../../lib/accessibility';
import { buildCommandItems } from '../../lib/command-palette';

export default function CommandPalette({
  open,
  onClose,
  isDarkMode,
  toggleTheme,
  organizations = [],
  activeOrganizationId = '',
  onSelectOrganization
}) {
  const navigate = useNavigate();
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const previousFocusRef = useRef(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const titleId = useId();
  const listboxId = useId();

  const items = useMemo(
    () => buildCommandItems({ query, isDarkMode, organizations, activeOrganizationId }),
    [query, isDarkMode, organizations, activeOrganizationId]
  );

  const clampedIndex = items.length > 0 ? Math.min(activeIndex, items.length - 1) : -1;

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

    inputRef.current?.focus();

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

  useEffect(() => {
    if (!open) {
      return;
    }
    const activeItem = items[clampedIndex];
    if (activeItem?.type === 'route' && activeItem.to) {
      prefetchRoute(activeItem.to);
    }
  }, [open, items, clampedIndex]);

  function handleClose() {
    setQuery('');
    setActiveIndex(0);
    onClose?.();
  }

  function executeCommand(item) {
    if (!item) {
      return;
    }

    handleClose();

    if (item.type === 'route' && item.to) {
      navigate(item.to);
      return;
    }

    if (item.type === 'theme') {
      toggleTheme?.();
      return;
    }

    if (item.type === 'organization' && item.organizationId) {
      onSelectOrganization?.(item.organizationId);
      return;
    }

    if (item.type === 'vendor-search') {
      const vendor = String(item.vendorQuery || '').trim();
      navigate(`/transactions${vendor ? `?vendor=${encodeURIComponent(vendor)}` : ''}`);
    }
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleClose();
      return;
    }

    if (event.key === 'Enter' && clampedIndex >= 0 && items[clampedIndex]) {
      event.preventDefault();
      executeCommand(items[clampedIndex]);
      return;
    }

    const nextIndex = getNextMenuIndex(clampedIndex, event.key, items.length);
    if (nextIndex !== -1) {
      event.preventDefault();
      setActiveIndex(nextIndex);
    }
  }

  if (!open) {
    return null;
  }

  const groupedEntries = [];
  const groupLookup = new Map();

  items.forEach((item, flatIndex) => {
    if (!groupLookup.has(item.group)) {
      const bucket = { group: item.group, items: [] };
      groupLookup.set(item.group, bucket);
      groupedEntries.push(bucket);
    }
    groupLookup.get(item.group).items.push({ ...item, flatIndex });
  });

  const activeOptionId = clampedIndex >= 0 && items[clampedIndex]
    ? `${listboxId}-option-${items[clampedIndex].id}`
    : undefined;

  return (
    <dialog
      ref={dialogRef}
      className="command-palette-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          handleClose();
        }
      }}
    >
      <div className="command-palette-surface">
        <h2 id={titleId} className="sr-only">Quick Command Palette</h2>
        <div className="command-palette-input-row">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
            className="command-palette-search-icon"
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            aria-label="Type a page, action, or vendor to search"
            className="command-palette-input"
            placeholder="Jump to page, switch theme, or search a vendor..."
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
          />
          <button
            type="button"
            className="command-palette-esc"
            onClick={handleClose}
            aria-label="Close command palette"
          >
            Esc
          </button>
        </div>

        <div className="sr-only" role="status" aria-live="polite">
          {items.length} command{items.length === 1 ? '' : 's'} available
        </div>

        <div id={listboxId} role="listbox" aria-label="Available commands" className="command-palette-list">
          {groupedEntries.map((section) => (
            <div key={section.group} className="command-palette-group">
              <div className="command-palette-group-label" aria-hidden="true">
                {section.group}
              </div>
              {section.items.map((item) => {
                const isSelected = item.flatIndex === clampedIndex;
                return (
                  <button
                    key={item.id}
                    id={`${listboxId}-option-${item.id}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`command-palette-item ${isSelected ? 'is-selected' : ''}`}
                    onMouseEnter={() => {
                      setActiveIndex(item.flatIndex);
                      if (item.type === 'route' && item.to) {
                        prefetchRoute(item.to);
                      }
                    }}
                    onClick={() => executeCommand(item)}
                  >
                    <span className="command-palette-item-main">
                      <span className="command-palette-item-label">{item.label}</span>
                      <span className="command-palette-item-desc">{item.description}</span>
                    </span>
                    <span className="command-palette-item-enter" aria-hidden="true">
                      ↵
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="command-palette-footer" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd> Navigate</span>
          <span><kbd>↵</kbd> Select</span>
          <span><kbd>Esc</kbd> Close</span>
        </div>
      </div>
    </dialog>
  );
}
