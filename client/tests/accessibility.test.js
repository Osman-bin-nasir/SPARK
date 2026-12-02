import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getContrastRatio,
  getNextMenuIndex,
  getNextTabIndex,
  getRouteAccessibilityMeta,
  isInputValidationError,
  meetsWcagAA
} from '../src/lib/accessibility.js';
import { routeLoaders } from '../src/app/route-loaders.js';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.resolve(TESTS_DIR, '..');
const SRC_DIR = path.join(CLIENT_DIR, 'src');

function collectFiles(dir, extension) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, extension));
    } else if (entry.name.endsWith(extension)) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractCssVariables(cssContent, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const blockMatch = cssContent.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  assert.ok(blockMatch, `Expected CSS block for selector "${selector}"`);

  const vars = {};
  for (const match of blockMatch[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

test('WCAG contrast calculation matches known reference ratios', () => {
  assert.equal(Number(getContrastRatio('#000000', '#ffffff').toFixed(2)), 21);
  assert.equal(Number(getContrastRatio('#ffffff', '#ffffff').toFixed(2)), 1);
  assert.equal(meetsWcagAA('#1d4ed8', '#ffffff'), true);
  assert.equal(meetsWcagAA('#9ca3af', '#ffffff'), false);
  assert.equal(meetsWcagAA('#767676', '#ffffff'), true);
});

test('light and dark theme CSS tokens meet WCAG 2.1 AA contrast ratios', () => {
  const appCss = fs.readFileSync(path.join(SRC_DIR, 'App.css'), 'utf8');
  const light = extractCssVariables(appCss, ':root');
  const dark = extractCssVariables(appCss, '.dark');

  const lightPairs = [
    ['--text-primary on --bg', light['--text-primary'], light['--bg']],
    ['--text-primary on --card', light['--text-primary'], light['--card']],
    ['--text-secondary on --bg', light['--text-secondary'], light['--bg']],
    ['--text-secondary on --card', light['--text-secondary'], light['--card']],
    ['--accent-blue on --card', light['--accent-blue'], light['--card']],
    ['--accent-green on --card', light['--accent-green'], light['--card']],
    ['--accent-red on --card', light['--accent-red'], light['--card']],
    ['--accent-purple on --card', light['--accent-purple'], light['--card']],
    ['--accent-amber on --card', light['--accent-amber'], light['--card']],
    ['--accent-indigo on --card', light['--accent-indigo'], light['--card']],
    ['--accent-telegram on --card', light['--accent-telegram'], light['--card']],
    ['--accent-whatsapp on --card', light['--accent-whatsapp'], light['--card']],
    ['white on --btn-primary-bg', '#ffffff', light['--btn-primary-bg']],
    ['white on --btn-success-bg', '#ffffff', light['--btn-success-bg']],
    ['white on --btn-danger-bg', '#ffffff', light['--btn-danger-bg']],
    ['white on --btn-purple-bg', '#ffffff', light['--btn-purple-bg']],
    ['--error-text on --error-bg', light['--error-text'], light['--error-bg']],
    ['--notice-text on --notice-bg', light['--notice-text'], light['--notice-bg']],
    ['--warning-text on --warning-bg', light['--warning-text'], light['--warning-bg']],
    ['--success-text on --success-bg', light['--success-text'], light['--success-bg']]
  ];

  const darkPairs = [
    ['--text-primary on --bg', dark['--text-primary'], dark['--bg']],
    ['--text-primary on --card', dark['--text-primary'], dark['--card']],
    ['--text-secondary on --card', dark['--text-secondary'], dark['--card']],
    ['--text-secondary on --panel-strong', dark['--text-secondary'], dark['--panel-strong']],
    ['--accent-blue on --card', dark['--accent-blue'], dark['--card']],
    ['--accent-green on --card', dark['--accent-green'], dark['--card']],
    ['--accent-red on --card', dark['--accent-red'], dark['--card']],
    ['--accent-purple on --card', dark['--accent-purple'], dark['--card']],
    ['--accent-amber on --card', dark['--accent-amber'], dark['--card']],
    ['--accent-indigo on --card', dark['--accent-indigo'], dark['--card']],
    ['--accent-telegram on --card', dark['--accent-telegram'], dark['--card']],
    ['--accent-whatsapp on --card', dark['--accent-whatsapp'], dark['--card']],
    ['white on --btn-primary-bg', '#ffffff', dark['--btn-primary-bg']],
    ['white on --btn-success-bg', '#ffffff', dark['--btn-success-bg']],
    ['white on --btn-danger-bg', '#ffffff', dark['--btn-danger-bg']],
    ['white on --btn-purple-bg', '#ffffff', dark['--btn-purple-bg']],
    ['--error-text on --card', dark['--error-text'], dark['--card']],
    ['--notice-text on --card', dark['--notice-text'], dark['--card']],
    ['--warning-text on --card', dark['--warning-text'], dark['--card']],
    ['--success-text on --card', dark['--success-text'], dark['--card']]
  ];

  for (const [label, fg, bg] of [...lightPairs, ...darkPairs]) {
    const ratio = getContrastRatio(fg, bg);
    assert.ok(
      meetsWcagAA(fg, bg),
      `Expected WCAG AA (>= 4.5:1) for ${label} (${fg} on ${bg}), got ${ratio.toFixed(2)}:1`
    );
  }
});

test('every registered route provides a descriptive WCAG 2.4.2 page title and announcement', () => {
  const routes = [...Object.keys(routeLoaders), '/telegram-login', '/whatsapp-login'];

  for (const route of routes) {
    const meta = getRouteAccessibilityMeta(route, false);
    assert.ok(meta.title && meta.title.includes('SPARK'), `Missing SPARK title for ${route}`);
    assert.ok(meta.announcement && meta.announcement.length > 0, `Missing announcement for ${route}`);
  }

  assert.equal(getRouteAccessibilityMeta('/dashboard/', true).title, 'Dashboard — SPARK');
  assert.equal(getRouteAccessibilityMeta('/telegram-login', false).title, 'Link Telegram Account — SPARK');
  assert.equal(getRouteAccessibilityMeta('/telegram-login', true).title, 'Dashboard — SPARK');
});

test('WAI-ARIA keyboard helpers wrap cleanly across menu and tab items', () => {
  assert.equal(getNextMenuIndex(0, 'ArrowDown', 5), 1);
  assert.equal(getNextMenuIndex(4, 'ArrowDown', 5), 0);
  assert.equal(getNextMenuIndex(0, 'ArrowUp', 5), 4);
  assert.equal(getNextMenuIndex(2, 'Home', 5), 0);
  assert.equal(getNextMenuIndex(2, 'End', 5), 4);
  assert.equal(getNextMenuIndex(2, 'Enter', 5), -1);

  assert.equal(getNextTabIndex(0, 'ArrowRight', 2), 1);
  assert.equal(getNextTabIndex(1, 'ArrowRight', 2), 0);
  assert.equal(getNextTabIndex(0, 'ArrowLeft', 2), 1);
  assert.equal(getNextTabIndex(1, 'Home', 2), 0);
  assert.equal(getNextTabIndex(0, 'End', 2), 1);
  assert.equal(getNextTabIndex(0, 'Space', 2), -1);
});

test('index.html and global stylesheets enforce WCAG language, zoom, focus, skip-link, and reduced-motion rules', () => {
  const indexHtml = fs.readFileSync(path.join(CLIENT_DIR, 'index.html'), 'utf8');
  assert.match(indexHtml, /<html[^>]+lang="en"/i);
  assert.doesNotMatch(indexHtml, /user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?/i);

  const appCss = fs.readFileSync(path.join(SRC_DIR, 'App.css'), 'utf8');
  assert.match(appCss, /\.skip-link\b/);
  assert.match(appCss, /\.sr-only\b/);
  assert.match(appCss, /:focus-visible\b/);
  assert.match(appCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(appCss, /@media\s*\(forced-colors:\s*active\)/);

  const dashboardCss = fs.readFileSync(path.join(SRC_DIR, 'styles/dashboard.css'), 'utf8');
  assert.match(dashboardCss, /\.toggle-switch\s+input:focus-visible\s*\+\s*\.slider/);
});

test('layout shells expose skip links and non-nested main landmarks', () => {
  const shellFiles = [
    'components/layout/app-shell.jsx',
    'features/auth/auth-layout.jsx',
    'pages/Landing.jsx',
    'pages/legal/public-page-shell.jsx'
  ];

  for (const relativePath of shellFiles) {
    const content = fs.readFileSync(path.join(SRC_DIR, relativePath), 'utf8');
    assert.match(content, /<SkipLink\b/, `${relativePath} should render <SkipLink />`);
    assert.match(content, /<main[^>]+id="main-content"[^>]+tabIndex=\{-1\}/, `${relativePath} should expose focusable #main-content landmark`);
  }

  const landingContent = fs.readFileSync(path.join(SRC_DIR, 'pages/Landing.jsx'), 'utf8');
  assert.doesNotMatch(landingContent, /text-\[#9CA3AF\]/, 'Landing page should not use low-contrast #9CA3AF text');
});

test('JSX components follow WCAG markup invariants for images, tables, labels, and external links', () => {
  const jsxFiles = collectFiles(SRC_DIR, '.jsx').filter((filePath) => fs.statSync(filePath).size > 0);
  assert.ok(jsxFiles.length > 0);

  for (const filePath of jsxFiles) {
    const rel = path.relative(SRC_DIR, filePath);
    const content = fs.readFileSync(filePath, 'utf8');

    // WCAG 1.1.1: Every <img> must specify an alt attribute
    for (const imgMatch of content.matchAll(/<img\b[^>]*>/gs)) {
      assert.match(imgMatch[0], /\balt=/, `${rel} contains <img> without alt attribute: ${imgMatch[0]}`);
    }

    // WCAG 1.3.1: Every <table> should include a <caption> and column header scope
    if (/<table\b/.test(content)) {
      assert.match(content, /<caption\b/, `${rel} contains <table> without <caption>`);
      assert.match(content, /<th[^>]+scope="col"/, `${rel} contains <table> without scope="col" on <th>`);
    }

    // WCAG 2.4.4 / 3.2.5: External links opening new tabs must announce it
    const externalLinkMatches = [...content.matchAll(/<a\b[^>]*target="_blank"[^>]*>([\s\S]*?)<\/a>/g)];
    for (const match of externalLinkMatches) {
      assert.match(match[0], /\brel=/, `${rel} contains target="_blank" link without rel attribute`);
      assert.match(match[1], /<ExternalLinkCue\s*\/>/, `${rel} contains target="_blank" link without <ExternalLinkCue />`);
    }

    // WCAG 1.3.1 / 3.3.2: Every <label> must either use htmlFor or wrap a form control
    for (const labelMatch of content.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/g)) {
      const attrs = labelMatch[1];
      const inner = labelMatch[2];
      const hasHtmlFor = /\bhtmlFor=/.test(attrs);
      const wrapsControl = /<(input|select|textarea)\b/.test(inner);
      assert.ok(
        hasHtmlFor || wrapsControl,
        `${rel} contains unassociated <label>: ${labelMatch[0].slice(0, 120)}`
      );
    }

    // Avoid blocking native browser window.confirm dialogs
    assert.doesNotMatch(content, /\bwindow\.confirm\s*\(/, `${rel} should use ConfirmDialog instead of window.confirm`);
  }
});

test('every routed view exposes a top-level h1 heading and avoids nested main landmarks', () => {
  const pageFiles = [
    'features/dashboard/dashboard.page.jsx',
    'features/login/login.page.jsx',
    'features/signup/signup.page.jsx',
    'pages/Analytics.jsx',
    'pages/Approvals.jsx',
    'pages/Finance.jsx',
    'pages/Insights.jsx',
    'pages/Integrations.jsx',
    'pages/Invitation.jsx',
    'pages/Landing.jsx',
    'pages/Settings.jsx',
    'pages/Team.jsx',
    'pages/Transactions.jsx',
    'pages/legal/public-page-shell.jsx'
  ];

  for (const relativePath of pageFiles) {
    const content = fs.readFileSync(path.join(SRC_DIR, relativePath), 'utf8');
    assert.match(content, /<h1\b/, `${relativePath} should provide a top-level <h1> heading`);
  }

  const appContent = fs.readFileSync(path.join(SRC_DIR, 'App.jsx'), 'utf8');
  assert.doesNotMatch(appContent, /<main[^>]*>\s*\{token \? renderAuthenticatedRoutes/, 'App.jsx must not wrap AppShell or AuthLayout inside another <main>');
  assert.doesNotMatch(appContent, /<main[^>]+role="status"/, 'App.jsx must not override <main> landmark role with role="status"');
  assert.match(appContent, /<RouteAnnouncer\b/, 'App.jsx should mount <RouteAnnouncer />');
});

test('validation error classifier separates input errors from transport and server failures', () => {
  assert.equal(isInputValidationError({ statusCode: 400 }), true);
  assert.equal(isInputValidationError({ statusCode: 401 }), true);
  assert.equal(isInputValidationError({ statusCode: 409 }), true);
  assert.equal(isInputValidationError({ statusCode: 422 }), true);
  assert.equal(isInputValidationError({ statusCode: 408 }), false);
  assert.equal(isInputValidationError({ statusCode: 429 }), false);
  assert.equal(isInputValidationError({ statusCode: 500 }), false);
  assert.equal(isInputValidationError(new Error('Network error')), false);
});

test('charts, tabpanels, and validation descriptions follow WAI-ARIA focus and error-association rules', () => {
  const chartPages = [
    'features/dashboard/dashboard.page.jsx',
    'pages/Analytics.jsx'
  ];

  for (const relativePath of chartPages) {
    const content = fs.readFileSync(path.join(SRC_DIR, relativePath), 'utf8');
    for (const match of content.matchAll(/<(PieChart|AreaChart|BarChart)\b[^>]*>/g)) {
      assert.match(match[0], /accessibilityLayer=\{false\}/, `${relativePath} chart should set accessibilityLayer={false}`);
      assert.match(match[0], /tabIndex=\{-1\}/, `${relativePath} chart should set tabIndex={-1}`);
    }
  }

  const insightsContent = fs.readFileSync(path.join(SRC_DIR, 'pages/Insights.jsx'), 'utf8');
  assert.match(insightsContent, /role="tabpanel"[\s\S]*?tabIndex=\{0\}/, 'Insights tabpanel should be keyboard focusable');

  const signupContent = fs.readFileSync(path.join(SRC_DIR, 'features/signup/signup.page.jsx'), 'utf8');
  assert.match(signupContent, /id="signup-workspace"[\s\S]*?aria-describedby=/, 'Signup workspace input should expose aria-describedby');

  const approvalsContent = fs.readFileSync(path.join(SRC_DIR, 'pages/Approvals.jsx'), 'utf8');
  assert.match(approvalsContent, /id="approval-feedback"/, 'Approvals feedback banner should define id="approval-feedback"');
  assert.match(approvalsContent, /aria-describedby=\{vendorInvalid \? 'approval-feedback' : undefined\}/);
});
