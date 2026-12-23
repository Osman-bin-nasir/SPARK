export const NAVIGATION_COMMANDS = [
  {
    id: 'nav-dashboard',
    type: 'route',
    group: 'Navigate',
    label: 'Dashboard',
    description: 'Cash balance, monthly burn, runway, and budget alerts',
    to: '/dashboard',
    keywords: ['home', 'overview', 'runway', 'burn', 'cash', 'kpi']
  },
  {
    id: 'nav-transactions',
    type: 'route',
    group: 'Navigate',
    label: 'Transactions',
    description: 'Filter, inspect OCR receipts, edit, and export CSV ledger',
    to: '/transactions',
    keywords: ['ledger', 'expenses', 'income', 'csv', 'export', 'receipts', 'sheets']
  },
  {
    id: 'nav-approvals',
    type: 'route',
    group: 'Navigate',
    label: 'Approvals',
    description: 'Review pending receipts and resolve duplicates',
    to: '/approvals',
    keywords: ['review', 'queue', 'pending', 'ocr', 'duplicate']
  },
  {
    id: 'nav-analytics',
    type: 'route',
    group: 'Navigate',
    label: 'Analytics',
    description: 'Deep dive into spend trajectories and category totals',
    to: '/analytics',
    keywords: ['charts', 'performance', 'trends', 'reports']
  },
  {
    id: 'nav-insights',
    type: 'route',
    group: 'Navigate',
    label: 'AI Insights',
    description: 'Weekly and monthly AI financial briefings and audits',
    to: '/insights',
    keywords: ['ai', 'briefing', 'digest', 'weekly', 'monthly', 'budget']
  },
  {
    id: 'nav-finance',
    type: 'route',
    group: 'Navigate',
    label: 'Finance & Entry',
    description: 'Record manual income, expenses, payroll, or run AI finance search',
    to: '/finance',
    keywords: ['record', 'add', 'entry', 'funding', 'salary', 'rag', 'search']
  },
  {
    id: 'nav-team',
    type: 'route',
    group: 'Navigate',
    label: 'Team',
    description: 'Manage workspace members, roles, and invitations',
    to: '/team',
    keywords: ['members', 'invite', 'roles', 'join code']
  },
  {
    id: 'nav-integrations',
    type: 'route',
    group: 'Navigate',
    label: 'Integrations',
    description: 'Connect Google Drive, Telegram, and WhatsApp bots',
    to: '/integrations',
    keywords: ['google drive', 'telegram', 'whatsapp', 'bot', 'connect']
  },
  {
    id: 'nav-settings',
    type: 'route',
    group: 'Navigate',
    label: 'Settings',
    description: 'Theme, density, table page size, and workspace preferences',
    to: '/settings',
    keywords: ['preferences', 'theme', 'dark mode', 'density']
  }
];

export function buildCommandItems({
  query = '',
  isDarkMode = false,
  organizations = [],
  activeOrganizationId = ''
} = {}) {
  const trimmed = String(query || '').trim();
  const normalized = trimmed.toLowerCase();

  const quickActions = [
    {
      id: 'action-record-entry',
      type: 'route',
      group: 'Quick Actions',
      label: 'Record New Financial Entry',
      description: 'Log income, funding, expense, or payroll in Finance',
      to: '/finance',
      keywords: ['new', 'create', 'log', 'add', 'income', 'expense', 'entry']
    },
    {
      id: 'action-toggle-theme',
      type: 'theme',
      group: 'Quick Actions',
      label: isDarkMode ? 'Switch to Light Theme' : 'Switch to Dark Theme',
      description: `Change appearance from ${isDarkMode ? 'dark' : 'light'} mode`,
      keywords: ['theme', 'dark', 'light', 'appearance', 'color']
    }
  ];

  const workspaceActions = (Array.isArray(organizations) ? organizations : [])
    .filter((org) => org?.id && org.id !== activeOrganizationId)
    .map((org) => ({
      id: `org-${org.id}`,
      type: 'organization',
      group: 'Switch Workspace',
      label: `Switch to ${org.name}`,
      description: `Active role: ${String(org.role || 'member').replace(/_/g, ' ')}`,
      organizationId: org.id,
      keywords: ['workspace', 'organization', 'switch', org.name, org.role || '']
    }));

  const allItems = [...quickActions, ...NAVIGATION_COMMANDS, ...workspaceActions];

  if (!normalized) {
    return allItems;
  }

  const tokens = normalized.split(/\s+/).filter(Boolean);

  const matched = allItems.filter((item) => {
    const haystack = [
      item.label,
      item.description,
      item.group,
      ...(item.keywords || [])
    ]
      .join(' ')
      .toLowerCase();

    return tokens.every((token) => haystack.includes(token));
  });

  matched.push({
    id: `search-vendor-${normalized}`,
    type: 'vendor-search',
    group: 'Transactions Search',
    label: `Search transactions for "${trimmed}"`,
    description: 'Open Transactions filtered by vendor name',
    vendorQuery: trimmed,
    keywords: []
  });

  return matched;
}

export function isCommandPaletteShortcut(event) {
  if (!event) {
    return false;
  }

  const key = String(event.key || '').toLowerCase();
  return key === 'k' && Boolean(event.metaKey || event.ctrlKey) && !event.altKey;
}
