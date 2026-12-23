const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

const { pool, buildPoolOptions } = require('../src/db/pool');
const {
  escapeCsvField,
  sanitizeCsvCell,
  serializeTransactionsCsv
} = require('../src/utils/csv');
const { resolveRequestId } = require('../src/middleware/request-id.middleware');
const { errorHandler } = require('../src/middleware/error.middleware');
const {
  MAX_SAMPLES_PER_ROUTE,
  MAX_TRACKED_ROUTES,
  getSearchMetricsSnapshot,
  recordSearchMetric,
  resetSearchMetrics
} = require('../src/services/search-metrics.service');
const transactionsRepository = require('../src/db/transactions.repository');
const transactionService = require('../src/services/transaction.service');
const { env } = require('../src/config/env');

env.jwtSecret = env.jwtSecret || 'test-only-backend-reliability-jwt-secret-key';
env.webhookSecret = env.webhookSecret || 'test-only-backend-reliability-webhook-secret';
const app = require('../src/app');

function createPglitePoolAdapter(db) {
  const client = {
    query: (sql, params) => db.query(sql, params),
    release: () => {}
  };
  return {
    query: (sql, params) => db.query(sql, params),
    connect: async () => client
  };
}

async function createPostMigration004Schema(db) {
  await db.exec(`
    CREATE TABLE organizations (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE users (
      id UUID PRIMARY KEY,
      email TEXT NOT NULL UNIQUE
    );
    CREATE TABLE vendors (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      canonical_name TEXT NOT NULL,
      normalized_name TEXT NOT NULL
    );
    CREATE TABLE vendor_aliases (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
      alias TEXT NOT NULL,
      normalized_alias TEXT NOT NULL
    );
    CREATE TABLE transactions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      amount NUMERIC(12, 2) NOT NULL,
      raw_vendor TEXT NOT NULL,
      vendor_id UUID NOT NULL REFERENCES vendors(id),
      transaction_type TEXT NOT NULL,
      category TEXT NOT NULL,
      transaction_date DATE NOT NULL,
      confidence_score NUMERIC(4, 3),
      duplicate_of_transaction_id UUID,
      duplicate_score NUMERIC(4, 3),
      status TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE documents (
      id UUID PRIMARY KEY,
      transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      organization_id UUID NOT NULL,
      storage_kind TEXT,
      drive_file_id TEXT,
      drive_folder_id TEXT,
      original_name TEXT,
      stored_name TEXT,
      file_type TEXT,
      content_hash TEXT,
      text_content TEXT,
      extracted_text TEXT,
      extraction_confidence NUMERIC(4, 3),
      extraction_method TEXT,
      extraction_version TEXT,
      extraction_error TEXT,
      uploaded_at TIMESTAMPTZ
    );
    CREATE TABLE approvals (
      id UUID PRIMARY KEY,
      transaction_id UUID NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
      approved_by UUID NOT NULL,
      approved_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE audit_logs (
      id UUID PRIMARY KEY,
      user_id UUID,
      transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      previous_value JSONB,
      new_value JSONB,
      "timestamp" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

test('CSV utility neutralizes formula injection, preserves numbers, and quotes RFC 4180 fields', () => {
  assert.equal(sanitizeCsvCell('=CMD|"/C calc"!A0'), '\'=CMD|"/C calc"!A0');
  assert.equal(sanitizeCsvCell('+SUM(A1:A5)'), '\'+SUM(A1:A5)');
  assert.equal(sanitizeCsvCell('@HYPERLINK("https://evil.example")'), '\'@HYPERLINK("https://evil.example")');
  assert.equal(sanitizeCsvCell('-2+3'), '\'-2+3');
  assert.equal(sanitizeCsvCell('  =1+1'), '\'  =1+1');
  assert.equal(sanitizeCsvCell('14500.00'), '14500.00');
  assert.equal(sanitizeCsvCell('-42.50'), '-42.50');
  assert.equal(escapeCsvField('Acme, "Labs"\nInc.'), '"Acme, ""Labs""\nInc."');

  const csv = serializeTransactionsCsv([
    {
      id: 'tx-1',
      transaction_date: '2026-12-19',
      vendor: '=Malicious, Vendor',
      transaction_type: 'expense',
      category: 'cloud',
      amount: 1250.5,
      review_status: 'approved',
      confidence_score: 0.95,
      duplicate_score: 0.05
    }
  ]);

  const [header, row] = csv.split('\r\n');
  assert.match(header, /^Date,Vendor,Type,Category,Amount \(USD\),Review Status/);
  assert.equal(row, '2026-12-19,"\'=Malicious, Vendor",expense,cloud,1250.50,approved,95.0,0.050,tx-1');
});

test('pool configures statement_timeout and attaches an idle error listener to prevent crashes', () => {
  const defaultOpts = buildPoolOptions({ databaseUrl: 'postgres://u:p@127.0.0.1/db', databaseSsl: false, databasePoolMax: 8 });
  assert.equal(defaultOpts.statement_timeout, 30000);

  const customOpts = buildPoolOptions({
    databaseUrl: 'postgres://u:p@127.0.0.1/db',
    databaseSsl: false,
    databasePoolMax: 8,
    databaseStatementTimeoutMs: 12000
  });
  assert.equal(customOpts.statement_timeout, 12000);
  assert.ok(pool.listenerCount('error') >= 1, 'Expected pool error listener to be registered');
});

test('request ID resolution preserves valid correlation IDs and replaces unsafe headers', () => {
  assert.equal(resolveRequestId('req_abc-123.45'), 'req_abc-123.45');
  assert.notEqual(resolveRequestId('bad header\r\ninjection'), 'bad header\r\ninjection');
  assert.notEqual(resolveRequestId('a'.repeat(100)), 'a'.repeat(100));
  assert.match(resolveRequestId(undefined), /^[0-9a-f-]{36}$/i);
});

test('errorHandler maps PostgreSQL syntax/timeout errors and includes request_id on 5xx', () => {
  const runHandler = (error, req = { id: 'req-42' }) => {
    let statusCode = null;
    let body = null;
    const res = {
      status(code) { statusCode = code; return this; },
      json(payload) { body = payload; }
    };
    errorHandler(error, req, res, () => {});
    return { statusCode, body };
  };

  const invalidUuid = runHandler({ code: '22P02', message: 'invalid input syntax for type uuid' });
  assert.equal(invalidUuid.statusCode, 400);
  assert.equal(invalidUuid.body.error, 'Invalid identifier or parameter format');

  const invalidDate = runHandler({ code: '22007', message: 'invalid input syntax for type date' });
  assert.equal(invalidDate.statusCode, 400);

  const dateOverflow = runHandler({ code: '22008', message: 'date/time field value out of range' });
  assert.equal(dateOverflow.statusCode, 400);

  const timeout = runHandler({ code: '57014', message: 'canceling statement due to statement timeout' });
  assert.equal(timeout.statusCode, 503);
  assert.equal(timeout.body.request_id, 'req-42');

  const internal = runHandler(new Error('sensitive db secret'));
  assert.equal(internal.statusCode, 500);
  assert.equal(internal.body.error, 'Internal server error');
  assert.equal(internal.body.request_id, 'req-42');
});

test('search-metrics ring buffer wraps cleanly past capacity and bounds route cardinality', () => {
  resetSearchMetrics();

  for (let i = 1; i <= MAX_SAMPLES_PER_ROUTE + 50; i += 1) {
    recordSearchMetric({ routeKey: '/api/transactions/search', durationMs: i, statusCode: 200 });
  }

  const wrapped = getSearchMetricsSnapshot().routes.find((r) => r.route === '/api/transactions/search');
  assert.equal(wrapped.request_count, MAX_SAMPLES_PER_ROUTE + 50);
  assert.equal(wrapped.max_duration_ms, MAX_SAMPLES_PER_ROUTE + 50);
  // Most recent 500 samples are 51..550 -> p50 should be 300.
  assert.equal(wrapped.p50_duration_ms, 300);

  resetSearchMetrics();
  for (let i = 0; i < MAX_TRACKED_ROUTES + 25; i += 1) {
    recordSearchMetric({ routeKey: `/api/route-${i}`, durationMs: 10, statusCode: 200 });
  }
  const bounded = getSearchMetricsSnapshot();
  assert.equal(bounded.route_count, MAX_TRACKED_ROUTES + 1);
  const overflow = bounded.routes.find((r) => r.route === '__other__');
  assert.ok(overflow);
  assert.equal(overflow.request_count, 25);

  resetSearchMetrics();
});

test('HTTP readiness probe and X-Request-Id header respond accurately', async (t) => {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const base = `http://127.0.0.1:${server.address().port}`;

  const healthRes = await fetch(`${base}/health`, { headers: { 'x-request-id': 'trace-test-01' } });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('x-request-id'), 'trace-test-01');

  const queryMock = t.mock.method(pool, 'query', async () => ({ rows: [{ '?column?': 1 }] }));
  const readyOk = await fetch(`${base}/health/ready`);
  assert.equal(readyOk.status, 200);
  const okBody = await readyOk.json();
  assert.equal(okBody.status, 'ok');
  assert.equal(okBody.database, 'connected');
  assert.equal(typeof okBody.latency_ms, 'number');
  queryMock.mock.restore();

  const failMock = t.mock.method(pool, 'query', async () => {
    throw new Error('connection refused');
  });
  const readyFail = await fetch(`${base}/health/ready`);
  assert.equal(readyFail.status, 503);
  const failBody = await readyFail.json();
  assert.equal(failBody.status, 'degraded');
  assert.equal(failBody.database, 'unavailable');
  failMock.mock.restore();
});

test('listTransactions and exportTransactionsCsv reject invalid filter query parameters', async () => {
  for (const query of [
    { status: 'bogus' },
    { transaction_type: 'crypto' },
    { start_date: 'not-a-date' },
    { start_date: '2026-02-30' },
    { end_date: '2026-04-31' },
    { end_date: '2026-99-99' },
    { start_date: '2026-12-20', end_date: '2026-12-01' }
  ]) {
    await assert.rejects(
      () => transactionService.listTransactions({ organizationId: 'org-1', query }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => transactionService.exportTransactionsCsv({ organizationId: 'org-1', query }),
      (err) => err.statusCode === 400
    );
  }

  await assert.rejects(
    () => transactionService.exportTransactionsCsv({ organizationId: 'org-1', query: { limit: '50000' } }),
    (err) => err.statusCode === 400 && /limit must be/i.test(err.message)
  );
});

test('PostgreSQL integration: deleteTransaction, LIKE escaping, CSV export, and atomic bulk updates', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await createPostMigration004Schema(db);

  const orgA = crypto.randomUUID();
  const orgB = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const vendorAws = crypto.randomUUID();
  const vendorStripe = crypto.randomUUID();
  const tx1 = crypto.randomUUID();
  const tx2 = crypto.randomUUID();
  const txOtherOrg = crypto.randomUUID();

  await db.query('INSERT INTO organizations (id, name) VALUES ($1, $2), ($3, $4)', [orgA, 'Acme', orgB, 'OtherOrg']);
  await db.query('INSERT INTO users (id, email) VALUES ($1, $2)', [userId, 'founder@acme.test']);
  await db.query(
    'INSERT INTO vendors (id, organization_id, canonical_name, normalized_name) VALUES ($1, $2, $3, $4), ($5, $2, $6, $7), ($8, $9, $3, $4)',
    [vendorAws, orgA, 'Amazon Web Services', 'amazon web services', vendorStripe, 'Stripe', 'stripe', crypto.randomUUID(), orgB]
  );
  const { rows: otherOrgVendors } = await db.query('SELECT id FROM vendors WHERE organization_id = $1', [orgB]);
  const vendorOtherOrg = otherOrgVendors[0].id;

  await db.query(
    'INSERT INTO vendor_aliases (id, organization_id, vendor_id, alias, normalized_alias) VALUES ($1, $2, $3, $4, $5)',
    [crypto.randomUUID(), orgA, vendorAws, 'AWS', 'aws']
  );

  await db.query(
    `INSERT INTO transactions
       (id, organization_id, amount, raw_vendor, vendor_id, transaction_type, category, transaction_date, confidence_score, status)
     VALUES
       ($1, $2, 1200.00, 'AWS', $3, 'expense', 'other_income', '2026-12-10', 0.72, 'pending_review'),
       ($4, $2, 450.00, 'Stripe', $5, 'expense', 'otherXincome', '2026-12-12', 0.68, 'pending_review'),
       ($6, $7, 999.00, 'AWS', $8, 'expense', 'cloud', '2026-12-12', 0.90, 'pending_review')`,
    [tx1, orgA, vendorAws, tx2, vendorStripe, txOtherOrg, orgB, vendorOtherOrg]
  );

  const adapter = createPglitePoolAdapter(db);
  t.mock.method(pool, 'connect', adapter.connect);
  t.mock.method(pool, 'query', adapter.query);

  // 1. SQL LIKE wildcard escaping: 'other_income' must NOT match 'otherXincome'.
  const summary = await transactionsRepository.summarizeTransactions({
    organizationId: orgA,
    category: 'other_income',
    includePendingReview: true
  }, adapter);
  assert.equal(summary.totals.transaction_count, 1);
  assert.equal(summary.totals.total_amount, 1200);

  // 2. Atomic bulk update fails closed (404) if any ID belongs to another org — zero partial writes.
  await assert.rejects(
    () => transactionService.bulkUpdateTransactions({
      organizationId: orgA,
      userId,
      payload: { action: 'approve', ids: [tx1, txOtherOrg] }
    }),
    (err) => err.statusCode === 404
  );
  const { rows: afterFailedBulk } = await db.query('SELECT status FROM transactions WHERE id = $1', [tx1]);
  assert.equal(afterFailedBulk[0].status, 'pending_review');

  // 3. Atomic bulk approve normalizes uppercase/mixed-case UUIDs, deduplicates, creates approvals, and writes audit_logs.
  const bulkApprove = await transactionService.bulkUpdateTransactions({
    organizationId: orgA,
    userId,
    payload: { action: 'approve', ids: [tx1.toUpperCase(), tx1, tx2.toUpperCase()] }
  });
  assert.equal(bulkApprove.updated_count, 2);
  assert.ok(bulkApprove.items.every((item) => item.review_status === 'approved'));

  const { rows: approvalRows } = await db.query('SELECT transaction_id FROM approvals ORDER BY transaction_id');
  assert.equal(approvalRows.length, 2);
  const { rows: auditRows } = await db.query("SELECT action FROM audit_logs WHERE action = 'transaction.bulk_approve'");
  assert.equal(auditRows.length, 2);

  // 4. Bulk recategorize updates category atomically.
  const bulkRecat = await transactionService.bulkUpdateTransactions({
    organizationId: orgA,
    userId,
    payload: { action: 'recategorize', ids: [tx1, tx2], category: 'infrastructure' }
  });
  assert.ok(bulkRecat.items.every((item) => item.category === 'infrastructure'));

  // 5. CSV export returns exact stored YYYY-MM-DD dates in RFC 4180 CSV format without timezone shift.
  const exported = await transactionService.exportTransactionsCsv({
    organizationId: orgA,
    query: { status: 'approved', start_date: '2026-12-01', end_date: '2026-12-31' }
  });
  assert.equal(exported.row_count, 2);
  assert.match(exported.csv, /2026-12-10,Amazon Web Services,expense,infrastructure,1200\.00,approved/);
  assert.match(exported.csv, /2026-12-12,Stripe,expense,infrastructure,450\.00,approved/);

  // 6. deleteTransaction succeeds on post-migration-004 schema (no `vendor` column) and returns canonical vendor.
  const deleted = await transactionService.deleteTransaction({
    organizationId: orgA,
    transactionId: tx1
  });
  assert.equal(deleted.id, tx1);
  assert.equal(deleted.vendor, 'Amazon Web Services');
  const { rows: remaining } = await db.query('SELECT id FROM transactions WHERE organization_id = $1', [orgA]);
  assert.deepEqual(remaining.map((r) => r.id), [tx2]);
});


test('HTTP routes enforce RBAC on POST /api/transactions/bulk and serve CSV from GET /api/transactions/export', async (t) => {
  const organizations = require('../src/db/organizations.repository');
  const { signAccessToken } = require('../src/utils/jwt');
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const base = `http://127.0.0.1:${server.address().port}`;
  let role = 'member';
  t.mock.method(organizations, 'findMembership', async () => ({ role, organization_name: 'Acme' }));
  const exportMock = t.mock.method(transactionService, 'exportTransactionsCsv', async () => ({
    filename: 'spark-transactions-2026-12-23.csv',
    row_count: 1,
    csv: 'Date,Vendor\r\n2026-12-23,AWS'
  }));
  const bulkMock = t.mock.method(transactionService, 'bulkUpdateTransactions', async () => ({
    action: 'approve',
    updated_count: 1,
    items: []
  }));

  const token = signAccessToken({ id: 'user-1', email: 'u@acme.test' }, { organizationId: 'org-1' });
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  // Members can export CSV but cannot run bulk mutations.
  const exportRes = await fetch(`${base}/api/transactions/export?status=approved`, { headers });
  assert.equal(exportRes.status, 200);
  assert.match(exportRes.headers.get('content-type'), /^text\/csv/i);
  assert.equal(exportRes.headers.get('x-export-row-count'), '1');
  assert.equal(exportRes.headers.get('cache-control'), 'no-store');
  assert.match(await exportRes.text(), /2026-12-23,AWS/);
  assert.equal(exportMock.mock.callCount(), 1);

  const memberBulkRes = await fetch(`${base}/api/transactions/bulk`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'approve', ids: [crypto.randomUUID()] })
  });
  assert.equal(memberBulkRes.status, 403);
  assert.equal(bulkMock.mock.callCount(), 0);

  role = 'admin';
  const adminBulkRes = await fetch(`${base}/api/transactions/bulk`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'approve', ids: [crypto.randomUUID()] })
  });
  assert.equal(adminBulkRes.status, 200);
  assert.equal(bulkMock.mock.callCount(), 1);
});
