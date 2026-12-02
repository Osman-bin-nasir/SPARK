const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Readable } = require('node:stream');
const zlib = require('node:zlib');
const express = require('express');
const { PGlite } = require('@electric-sql/pglite');

const {
  createCompressionMiddleware,
  parseAcceptEncoding
} = require('../src/middleware/compression.middleware');
const { pool } = require('../src/db/pool');
const { runMigrations } = require('../src/db/migrate');
const { migrations } = require('../src/db/migrations');
const queryPerformanceIndexesMigration = require('../src/db/migrations/015_query_performance_indexes');
const performanceRepository = require('../src/db/performance.repository');
const performanceService = require('../src/services/performance.service');
const dashboardRepository = require('../src/db/dashboard.repository');
const dashboardService = require('../src/services/dashboard.service');
const organizationsRepository = require('../src/db/organizations.repository');
const organizationService = require('../src/services/organization.service');
const transactionsRepository = require('../src/db/transactions.repository');
const transactionService = require('../src/services/transaction.service');
const { VendorCache } = require('../src/utils/vendor-cache');

function rawHttpRequest(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks)
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test('parseAcceptEncoding respects quality values and prefers br over gzip', () => {
  assert.equal(parseAcceptEncoding('gzip, deflate, br'), 'br');
  assert.equal(parseAcceptEncoding('gzip, br;q=0'), 'gzip');
  assert.equal(parseAcceptEncoding('br;q=0.5, gzip;q=0.9'), 'gzip');
  assert.equal(parseAcceptEncoding('br;q=0, gzip;q=0'), null);
  assert.equal(parseAcceptEncoding('br;q=0, gzip;q=0, *;q=1'), null);
  assert.equal(parseAcceptEncoding('br;q=0, *;q=1'), 'gzip');
  assert.equal(parseAcceptEncoding('*, br;q=0'), 'gzip');
  assert.equal(parseAcceptEncoding('*'), 'br');
  assert.equal(parseAcceptEncoding('identity'), null);
});

test('compression middleware compresses large JSON and streamed text while skipping small or binary payloads', async () => {
  const app = express();
  app.use(createCompressionMiddleware({ threshold: 1024 }));

  const largePayload = { items: Array.from({ length: 80 }, (_, index) => ({ id: index, vendor: 'Amazon Web Services', amount: 125.5 })) };
  app.get('/large-json', (_req, res) => {
    res.setHeader('ETag', '"strong-tag"');
    res.json(largePayload);
  });
  app.get('/small-json', (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/binary', (_req, res) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.send(Buffer.alloc(4096, 65));
  });
  app.get('/streamed', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.write('spark-stream-chunk-'.repeat(80));
    res.write('second-stream-chunk-'.repeat(80));
    res.end();
  });
  const pipedChunk = Buffer.from('A'.repeat(32 * 1024));
  const pipedChunkCount = 16; // 512 KB total, well above zlib highWaterMark
  app.get('/piped-large', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    let sent = 0;
    const source = new Readable({
      read() {
        if (sent >= pipedChunkCount) {
          this.push(null);
          return;
        }
        sent += 1;
        this.push(pipedChunk);
      }
    });
    source.pipe(res);
  });
  app.get('/empty', (_req, res) => {
    res.status(204).end();
  });

  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });

  try {
    const { port } = server.address();

    const brResponse = await rawHttpRequest(port, '/large-json', { 'accept-encoding': 'gzip, br' });
    assert.equal(brResponse.statusCode, 200);
    assert.equal(brResponse.headers['content-encoding'], 'br');
    assert.match(brResponse.headers.vary || '', /Accept-Encoding/i);
    assert.equal(brResponse.headers.etag, 'W/"strong-tag"');
    assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(brResponse.body).toString('utf8')), largePayload);

    const gzipResponse = await rawHttpRequest(port, '/large-json', { 'accept-encoding': 'gzip' });
    assert.equal(gzipResponse.statusCode, 200);
    assert.equal(gzipResponse.headers['content-encoding'], 'gzip');
    assert.deepEqual(JSON.parse(zlib.gunzipSync(gzipResponse.body).toString('utf8')), largePayload);

    const smallResponse = await rawHttpRequest(port, '/small-json', { 'accept-encoding': 'br, gzip' });
    assert.equal(smallResponse.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(smallResponse.body.toString('utf8')), { ok: true });

    const binaryResponse = await rawHttpRequest(port, '/binary', { 'accept-encoding': 'br, gzip' });
    assert.equal(binaryResponse.headers['content-encoding'], undefined);
    assert.equal(binaryResponse.body.length, 4096);

    const streamedResponse = await rawHttpRequest(port, '/streamed', { 'accept-encoding': 'gzip' });
    assert.equal(streamedResponse.headers['content-encoding'], 'gzip');
    assert.equal(
      zlib.gunzipSync(streamedResponse.body).toString('utf8'),
      'spark-stream-chunk-'.repeat(80) + 'second-stream-chunk-'.repeat(80)
    );

    const expectedPipedLength = pipedChunk.length * pipedChunkCount;
    for (const [encoding, decompress] of [
      ['br', zlib.brotliDecompressSync],
      ['gzip', zlib.gunzipSync]
    ]) {
      const pipedResponse = await rawHttpRequest(port, '/piped-large', { 'accept-encoding': encoding });
      assert.equal(pipedResponse.statusCode, 200);
      assert.equal(pipedResponse.headers['content-encoding'], encoding);
      assert.ok(pipedResponse.body.length < expectedPipedLength / 10);
      const decompressed = decompress(pipedResponse.body);
      assert.equal(decompressed.length, expectedPipedLength);
    }

    const emptyResponse = await rawHttpRequest(port, '/empty', { 'accept-encoding': 'br, gzip' });
    assert.equal(emptyResponse.statusCode, 204);
    assert.equal(emptyResponse.headers['content-encoding'], undefined);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('migration 015 creates hot-path indexes, repairs invalid ones, and is idempotent', async (t) => {
  const db = new PGlite();

  try {
    await db.exec(`
      CREATE TABLE vendor_aliases (id UUID, organization_id UUID, normalized_alias TEXT);
      CREATE TABLE transactions (id UUID, organization_id UUID, vendor_id UUID, status TEXT, transaction_date DATE, created_at TIMESTAMPTZ);
      CREATE TABLE auth_sessions (token_hash TEXT, family_id UUID, user_id UUID, expires_at TIMESTAMPTZ, revoked_at TIMESTAMPTZ);
      CREATE TABLE audit_logs (id UUID, transaction_id UUID);
      CREATE INDEX idx_vendor_aliases_org_normalized ON vendor_aliases (organization_id);
      UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'idx_vendor_aliases_org_normalized'::regclass;
      CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    `);

    for (const migration of migrations.filter((item) => item !== queryPerformanceIndexesMigration)) {
      await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [migration.name]);
    }

    t.mock.method(pool, 'connect', async () => ({
      query: (statement, params) => db.query(statement, params),
      release: (destroy) => {
        assert.equal(destroy, true);
        return db.query('SELECT pg_advisory_unlock_all()');
      }
    }));

    const first = await runMigrations();
    assert.deepEqual(first.executed_migrations, [queryPerformanceIndexesMigration.name]);
    assert.deepEqual((await runMigrations()).executed_migrations, []);

    const { rows } = await db.query(
      `SELECT c.relname, i.indisvalid
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid
       WHERE c.relname LIKE 'idx_%'
       ORDER BY c.relname`
    );

    assert.deepEqual(rows.map((row) => [row.relname, row.indisvalid]), [
      ['idx_audit_logs_transaction_id', true],
      ['idx_auth_sessions_active_family_user', true],
      ['idx_transactions_org_pending_date', true],
      ['idx_transactions_org_vendor_date', true],
      ['idx_vendor_aliases_org_normalized', true]
    ]);
  } finally {
    await db.close();
  }
});

test('performance service skips date-bounds and summary scans for bounded ranges while preserving totals', async (t) => {
  const boundsSpy = t.mock.method(performanceRepository, 'getTransactionDateBounds', async () => {
    throw new Error('getTransactionDateBounds should not be called for bounded ranges');
  });
  const summarySpy = t.mock.method(performanceRepository, 'getPerformanceSummary', async () => {
    throw new Error('getPerformanceSummary should not be called');
  });
  t.mock.method(performanceRepository, 'listMonthlyPerformanceBreakdown', async () => ([
    { period: '2026-04', total_income: 5000, total_expense: 1200, total_salary: 800, transaction_count: 6 },
    { period: '2026-05', total_income: 3000, total_expense: 500, total_salary: 500, transaction_count: 4 }
  ]));
  t.mock.method(performanceRepository, 'listCategoryPerformanceBreakdown', async () => ([
    { category: 'Software', total_income: 0, total_expense: 1700, total_salary: 0, transaction_count: 5 }
  ]));

  const result = await performanceService.getPerformance({
    organizationId: 'org-1',
    query: { range: '6m' }
  });

  assert.equal(boundsSpy.mock.callCount(), 0);
  assert.equal(summarySpy.mock.callCount(), 0);
  assert.equal(result.summary.total_income, 8000);
  assert.equal(result.summary.total_expense, 1700);
  assert.equal(result.summary.total_salary, 1300);
  assert.equal(result.summary.total_outflow, 3000);
  assert.equal(result.summary.total_return, 5000);
  assert.equal(result.summary.transaction_count, 10);
});

test('dashboard snapshot skips duplicate current-month query when category_window is this_month', async (t) => {
  const currentMonthSpy = t.mock.method(dashboardRepository, 'listCurrentMonthCategorySpend', async () => {
    throw new Error('listCurrentMonthCategorySpend should not be called for this_month');
  });
  t.mock.method(dashboardRepository, 'getFinanceSettings', async () => null);
  t.mock.method(dashboardRepository, 'listCategoryBudgets', async () => []);
  t.mock.method(dashboardRepository, 'listMonthlyOutflowTotals', async () => []);
  t.mock.method(dashboardRepository, 'listCategorySpendByRange', async () => ([
    { category: 'Cloud', amount: 420 }
  ]));
  t.mock.method(dashboardRepository, 'getCurrentMonthRevenue', async () => 1000);
  t.mock.method(dashboardRepository, 'listTopVendorsBySpend', async () => []);
  t.mock.method(dashboardRepository, 'listHistoricalCategorySpend', async () => []);
  t.mock.method(dashboardRepository, 'getEarliestTransactionDate', async () => '2026-01-01');
  t.mock.method(dashboardRepository, 'getCashFlowTotalsSince', async () => ({ income_total: 1000, outflow_total: 420 }));

  const snapshot = await dashboardService.getDashboardSnapshot({
    organization: { id: 'org-this-month' },
    query: { months: 6, category_window: 'this_month' }
  });

  assert.equal(currentMonthSpy.mock.callCount(), 0);
  assert.equal(snapshot.metrics.current_month_expense_total, 420);
  assert.deepEqual(snapshot.category_breakdown, [{ category: 'Cloud', amount: 420 }]);
});

test('dashboard repository omits null date bounds in listCategorySpendByRange', async (t) => {
  const recorded = [];
  t.mock.method(pool, 'query', async (sql, params) => {
    recorded.push({ sql, params });
    return { rows: [] };
  });

  await dashboardRepository.listCategorySpendByRange({
    organizationId: 'org-1',
    startDate: null,
    endDate: '2026-07-01'
  });

  assert.equal(recorded.length, 1);
  assert.doesNotMatch(recorded[0].sql, /IS NULL/);
  assert.match(recorded[0].sql, /transaction_date < \$2/);
  assert.deepEqual(recorded[0].params, ['org-1', '2026-07-01']);
});

test('organization service fetches organization details and members in parallel', async (t) => {
  const order = [];
  let releaseOrg;
  let releaseMembers;

  t.mock.method(organizationsRepository, 'findOrganizationById', () => {
    order.push('org:start');
    return new Promise((resolve) => {
      releaseOrg = () => resolve({ id: 'org-1', name: 'Acme', join_code: 'abc1234567' });
    });
  });
  t.mock.method(organizationsRepository, 'listOrganizationMembers', () => {
    order.push('members:start');
    return new Promise((resolve) => {
      releaseMembers = () => resolve([{ user_id: 'u-1', email: 'founder@acme.test', role: 'founder' }]);
    });
  });

  const pending = organizationService.getOrganizationTeam({ organizationId: 'org-1' });
  assert.deepEqual(order, ['org:start', 'members:start']);

  releaseOrg();
  releaseMembers();
  const team = await pending;
  assert.equal(team.organization.name, 'Acme');
  assert.equal(team.members.length, 1);
});

test('transaction list honors include_total=false and summarizeTransactions omits unused vendor joins', async (t) => {
  const statements = [];
  t.mock.method(pool, 'query', async (sql) => {
    statements.push(sql);
    return { rows: [], rowCount: 0 };
  });

  const listResult = await transactionService.listTransactions({
    organizationId: 'org-1',
    query: { page_size: '8', include_total: 'false' }
  });

  assert.equal(listResult.pagination.total, null);
  assert.equal(statements.length, 1);
  assert.match(statements[0], /d\.storage_kind/);

  statements.length = 0;
  await transactionsRepository.summarizeTransactions({
    organizationId: 'org-1',
    groupBy: 'category'
  });

  assert.equal(statements.length, 3);
  assert.doesNotMatch(statements[0], /JOIN vendors/);
  assert.doesNotMatch(statements[1], /JOIN vendors/);

  statements.length = 0;
  await transactionsRepository.searchTransactionsByText({
    organizationId: 'org-1',
    query: 'aws'
  });
  assert.match(statements[0], /FROM vendor_aliases WHERE organization_id = \$1 AND normalized_alias = \$4/);
});

test('VendorCache enforces bounded LRU capacity and promotes active entries', () => {
  const cache = new VendorCache(60_000, 2);
  cache.set('org-1', 'aws', 'v-aws');
  cache.set('org-1', 'gcp', 'v-gcp');

  // Touch aws so gcp becomes least recently used
  assert.equal(cache.get('org-1', 'aws'), 'v-aws');

  cache.set('org-1', 'stripe', 'v-stripe');
  assert.equal(cache.get('org-1', 'aws'), 'v-aws');
  assert.equal(cache.get('org-1', 'stripe'), 'v-stripe');
  assert.equal(cache.get('org-1', 'gcp'), null);
});
