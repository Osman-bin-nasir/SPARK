const test = require('node:test');
const assert = require('node:assert/strict');

const transactionsRepository = require('../src/db/transactions.repository');
const transactionService = require('../src/services/transaction.service');

test('listTransactions validates status, transaction_type, and date range filters cleanly', async () => {
  await assert.rejects(
    () => transactionService.listTransactions({
      organizationId: 'org-1',
      query: { status: 'invalid_status' }
    }),
    (error) => error.statusCode === 400 && /status must be/i.test(error.message)
  );

  await assert.rejects(
    () => transactionService.listTransactions({
      organizationId: 'org-1',
      query: { transaction_type: 'wire_transfer' }
    }),
    (error) => error.statusCode === 400 && /transaction_type must be/i.test(error.message)
  );

  await assert.rejects(
    () => transactionService.listTransactions({
      organizationId: 'org-1',
      query: { start_date: 'not-a-date' }
    }),
    (error) => error.statusCode === 400 && /start_date must be a valid date/i.test(error.message)
  );

  await assert.rejects(
    () => transactionService.listTransactions({
      organizationId: 'org-1',
      query: { start_date: '2026-12-20', end_date: '2026-12-01' }
    }),
    (error) => error.statusCode === 400 && /start_date must be on or before end_date/i.test(error.message)
  );
});

test('listTransactions forwards validated type and date range filters to repository', async () => {
  const originalList = transactionsRepository.listTransactions;
  let capturedArgs = null;

  transactionsRepository.listTransactions = async (args) => {
    capturedArgs = args;
    return { items: [], total: 0 };
  };

  try {
    const result = await transactionService.listTransactions({
      organizationId: 'org-1',
      query: {
        status: 'approved',
        transaction_type: 'expense',
        start_date: '2026-12-01',
        end_date: '2026-12-31'
      }
    });

    assert.equal(result.pagination.total, 0);
    assert.equal(capturedArgs.status, 'approved');
    assert.equal(capturedArgs.transactionType, 'expense');
    assert.equal(capturedArgs.startDate, '2026-12-01');
    assert.equal(capturedArgs.endDate, '2026-12-31');
  } finally {
    transactionsRepository.listTransactions = originalList;
  }
});
