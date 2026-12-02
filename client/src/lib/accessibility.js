const ROUTE_META = {
  '/': {
    title: 'SPARK — Finance Operations for Startup Teams',
    announcement: 'SPARK Home'
  },
  '/login': {
    title: 'Sign In — SPARK',
    announcement: 'Sign In'
  },
  '/signup': {
    title: 'Create Account — SPARK',
    announcement: 'Create Account'
  },
  '/invite': {
    title: 'Workspace Invitation — SPARK',
    announcement: 'Workspace Invitation'
  },
  '/privacy-policy': {
    title: 'Privacy Policy — SPARK',
    announcement: 'Privacy Policy'
  },
  '/privacy-policy.html': {
    title: 'Privacy Policy — SPARK',
    announcement: 'Privacy Policy'
  },
  '/terms-of-service': {
    title: 'Terms of Service — SPARK',
    announcement: 'Terms of Service'
  },
  '/terms-of-service.html': {
    title: 'Terms of Service — SPARK',
    announcement: 'Terms of Service'
  },
  '/contact': {
    title: 'Contact Support — SPARK',
    announcement: 'Contact Support'
  },
  '/contact.html': {
    title: 'Contact Support — SPARK',
    announcement: 'Contact Support'
  },
  '/dashboard': {
    title: 'Dashboard — SPARK',
    announcement: 'Dashboard'
  },
  '/transactions': {
    title: 'Transactions — SPARK',
    announcement: 'Transactions'
  },
  '/approvals': {
    title: 'Pending Approvals — SPARK',
    announcement: 'Pending Approvals'
  },
  '/analytics': {
    title: 'Performance Analytics — SPARK',
    announcement: 'Performance Analytics'
  },
  '/insights': {
    title: 'AI Financial Insights — SPARK',
    announcement: 'AI Financial Insights'
  },
  '/finance': {
    title: 'Record Entry & Finance Search — SPARK',
    announcement: 'Record Entry and Finance Search'
  },
  '/team': {
    title: 'Team Management — SPARK',
    announcement: 'Team Management'
  },
  '/integrations': {
    title: 'Connected Services — SPARK',
    announcement: 'Connected Services'
  },
  '/settings': {
    title: 'Workspace Settings — SPARK',
    announcement: 'Workspace Settings'
  }
};

export function normalizeRoutePath(pathname) {
  if (!pathname || pathname === '/') {
    return '/';
  }

  return pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

export function getRouteAccessibilityMeta(pathname, isAuthenticated = false) {
  const normalized = normalizeRoutePath(pathname);

  if (normalized === '/telegram-login') {
    return isAuthenticated
      ? { title: 'Dashboard — SPARK', announcement: 'Dashboard, linking Telegram account' }
      : { title: 'Link Telegram Account — SPARK', announcement: 'Link Telegram Account' };
  }

  if (normalized === '/whatsapp-login') {
    return isAuthenticated
      ? { title: 'Dashboard — SPARK', announcement: 'Dashboard, linking WhatsApp account' }
      : { title: 'Link WhatsApp Account — SPARK', announcement: 'Link WhatsApp Account' };
  }

  return ROUTE_META[normalized] || {
    title: isAuthenticated ? 'Dashboard — SPARK' : 'SPARK',
    announcement: isAuthenticated ? 'Dashboard' : 'SPARK'
  };
}

export function getNextMenuIndex(currentIndex, key, totalItems) {
  if (!Number.isInteger(totalItems) || totalItems <= 0) {
    return -1;
  }

  const safeCurrent = currentIndex >= 0 && currentIndex < totalItems ? currentIndex : 0;

  switch (key) {
    case 'ArrowDown':
      return (safeCurrent + 1) % totalItems;
    case 'ArrowUp':
      return (safeCurrent - 1 + totalItems) % totalItems;
    case 'Home':
      return 0;
    case 'End':
      return totalItems - 1;
    default:
      return -1;
  }
}

export function getNextTabIndex(currentIndex, key, totalItems) {
  if (!Number.isInteger(totalItems) || totalItems <= 0) {
    return -1;
  }

  const safeCurrent = currentIndex >= 0 && currentIndex < totalItems ? currentIndex : 0;

  switch (key) {
    case 'ArrowRight':
      return (safeCurrent + 1) % totalItems;
    case 'ArrowLeft':
      return (safeCurrent - 1 + totalItems) % totalItems;
    case 'Home':
      return 0;
    case 'End':
      return totalItems - 1;
    default:
      return -1;
  }
}

export function prefersReducedMotion() {
  if (typeof document !== 'undefined' && document.documentElement?.classList?.contains('reduced-motion')) {
    return true;
  }

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  return false;
}

export function parseHexColor(hex) {
  const cleaned = String(hex || '').trim().replace(/^#/, '');

  if (!/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(cleaned)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }

  const full = cleaned.length === 3
    ? cleaned.split('').map((char) => char + char).join('')
    : cleaned;

  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16)
  };
}

function linearizeChannel(channelValue) {
  const normalized = channelValue / 255;
  return normalized <= 0.04045
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
}

/**
 * Compute relative luminance per WCAG 2.1 / 2.2 specification.
 */
export function getRelativeLuminance(hex) {
  const { r, g, b } = parseHexColor(hex);
  return (
    0.2126 * linearizeChannel(r)
    + 0.7152 * linearizeChannel(g)
    + 0.0722 * linearizeChannel(b)
  );
}

/**
 * Compute contrast ratio between two hex colors per WCAG 2.1 SC 1.4.3.
 */
export function getContrastRatio(foregroundHex, backgroundHex) {
  const lumA = getRelativeLuminance(foregroundHex);
  const lumB = getRelativeLuminance(backgroundHex);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Evaluate WCAG 2.1 AA contrast compliance (4.5:1 normal text, 3.0:1 large text or UI components).
 */
export function meetsWcagAA(foregroundHex, backgroundHex, { largeText = false } = {}) {
  const threshold = largeText ? 3 : 4.5;
  return getContrastRatio(foregroundHex, backgroundHex) >= threshold;
}

export function isInputValidationError(error) {
  const statusCode = Number(error?.statusCode);
  return statusCode === 400 || statusCode === 401 || statusCode === 409 || statusCode === 422;
}

export function focusElementById(elementId) {
  if (typeof document === 'undefined' || !elementId) {
    return false;
  }

  const target = document.getElementById(elementId);

  if (!target || typeof target.focus !== 'function') {
    return false;
  }

  target.focus({ preventScroll: false });
  return true;
}
