import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCommandItems, isCommandPaletteShortcut } from '../src/lib/command-palette.js';

test('buildCommandItems includes navigation, quick actions, and other workspaces by default', () => {
  const items = buildCommandItems({
    query: '',
    isDarkMode: true,
    activeOrganizationId: 'org-1',
    organizations: [
      { id: 'org-1', name: 'Acme Labs', role: 'founder' },
      { id: 'org-2', name: 'Acme EU', role: 'admin' }
    ]
  });

  assert.ok(items.some((item) => item.id === 'nav-dashboard'));
  assert.ok(items.some((item) => item.id === 'action-toggle-theme' && item.label.includes('Light')));
  assert.ok(items.some((item) => item.id === 'org-org-2'));
  assert.ok(!items.some((item) => item.id === 'org-org-1'));
  assert.ok(!items.some((item) => item.type === 'vendor-search'));
});

test('buildCommandItems filters across labels/keywords and appends a vendor search fallback', () => {
  const items = buildCommandItems({
    query: 'aws',
    isDarkMode: false
  });

  const vendorSearch = items.find((item) => item.type === 'vendor-search');
  assert.ok(vendorSearch);
  assert.equal(vendorSearch.vendorQuery, 'aws');

  const csvMatches = buildCommandItems({ query: 'csv export' });
  assert.ok(csvMatches.some((item) => item.id === 'nav-transactions'));
});

test('isCommandPaletteShortcut matches Cmd+K and Ctrl+K without Alt', () => {
  assert.equal(isCommandPaletteShortcut({ key: 'k', metaKey: true, ctrlKey: false, altKey: false }), true);
  assert.equal(isCommandPaletteShortcut({ key: 'K', metaKey: false, ctrlKey: true, altKey: false }), true);
  assert.equal(isCommandPaletteShortcut({ key: 'k', metaKey: true, ctrlKey: false, altKey: true }), false);
  assert.equal(isCommandPaletteShortcut({ key: 'j', metaKey: true, ctrlKey: false, altKey: false }), false);
  assert.equal(isCommandPaletteShortcut({ key: 'k', metaKey: false, ctrlKey: false, altKey: false }), false);
});
