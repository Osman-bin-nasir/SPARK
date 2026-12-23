const crypto = require('crypto');
const { pool } = require('../db/pool');
const transactionsRepository = require('../db/transactions.repository');
const googleSheetsService = require('./google-sheets.service');
const vendorService = require('./vendor.service');
const googleDriveService = require('./google-drive.service');
const { env } = require('../config/env');
const { HttpError } = require('../utils/http-error');
const { serializeTransactionsCsv } = require('../utils/csv');

const ALLOWED_TRANSACTION_TYPES = ['expense', 'income', 'salary'];
const ALLOWED_STATUSES = ['approved', 'auto_verified', 'pending_review'];
const ALLOWED_BULK_ACTIONS = ['approve', 'set_pending', 'recategorize'];
const MAX_BULK_TRANSACTION_IDS = 100;
const MAX_CSV_EXPORT_ROWS = 10000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const INCOME_CATEGORIES = ['funding', 'revenue', 'grant', 'loan', 'other_income'];
const EXPENSE_CATEGORIES = ['software', 'cloud', 'payroll', 'marketing', 'office', 'travel', 'legal', 'hardware', 'other'];

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

function validateDate(value, fieldName) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized || Number.isNaN(Date.parse(normalized))) {
    throw new HttpError(400, `${fieldName} must be a valid date`);
  }

  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    const utcDate = new Date(Date.UTC(year, month - 1, day));
    if (
      utcDate.getUTCFullYear() !== year
      || utcDate.getUTCMonth() + 1 !== month
      || utcDate.getUTCDate() !== day
    ) {
      throw new HttpError(400, `${fieldName} must be a valid calendar date`);
    }
  }
}

function parseSearchLimit(value) {
  const fallback = 10;

  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new HttpError(400, 'top_k must be a positive integer');
  }

  return Math.min(parsed, env.ragMaxTopK);
}

function normalizeRequestedStatus(status) {
  if (!ALLOWED_STATUSES.includes(status)) {
    throw new HttpError(400, 'status must be approved, auto_verified, or pending_review');
  }

  if (status === 'approved') {
    return {
      persistedStatus: 'auto_verified',
      approvalAction: 'upsert'
    };
  }

  return {
    persistedStatus: status,
    approvalAction: 'delete'
  };
}

function validateTransactionUpdatePayload(payload) {
  const changes = {};
  const body = payload || {};
  let statusUpdate = null;

  if (body.amount !== undefined) {
    const amount = Number(body.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new HttpError(400, 'amount must be a positive number');
    }

    changes.amount = amount.toFixed(2);
  }

  if (body.vendor !== undefined) {
    const vendor = String(body.vendor).trim();

    if (!vendor) {
      throw new HttpError(400, 'vendor is required');
    }

    changes.vendor = vendor;
  }

  if (body.transaction_type !== undefined) {
    if (!ALLOWED_TRANSACTION_TYPES.includes(body.transaction_type)) {
      throw new HttpError(400, 'transaction_type must be expense, income, or salary');
    }

    changes.transaction_type = body.transaction_type;
  }

  if (body.category !== undefined) {
    const category = String(body.category).trim();

    if (!category) {
      throw new HttpError(400, 'category is required');
    }

    changes.category = category;
  }

  if (body.transaction_date !== undefined) {
    validateDate(body.transaction_date, 'transaction_date');
    changes.transaction_date = body.transaction_date;
  }

  if (body.status !== undefined) {
    statusUpdate = normalizeRequestedStatus(body.status);
    changes.status = statusUpdate.persistedStatus;
  }

  if (body.confidence_score !== undefined) {
    const score = Number(body.confidence_score);

    if (!Number.isFinite(score) || score < 0 || score > 1) {
      throw new HttpError(400, 'confidence_score must be between 0 and 1');
    }

    changes.confidence_score = score;
  }

  return {
    changes,
    statusUpdate
  };
}

function validateListFilters(query = {}) {
  const status = query.status ? String(query.status).trim() : undefined;
  if (status && !ALLOWED_STATUSES.includes(status)) {
    throw new HttpError(400, 'status must be approved, auto_verified, or pending_review');
  }

  const transactionType = query.transaction_type ? String(query.transaction_type).trim() : undefined;
  if (transactionType && !ALLOWED_TRANSACTION_TYPES.includes(transactionType)) {
    throw new HttpError(400, 'transaction_type must be expense, income, or salary');
  }

  const startDate = query.start_date ? String(query.start_date).trim() : undefined;
  if (startDate) {
    validateDate(startDate, 'start_date');
  }

  const endDate = query.end_date ? String(query.end_date).trim() : undefined;
  if (endDate) {
    validateDate(endDate, 'end_date');
  }

  if (startDate && endDate && Date.parse(startDate) > Date.parse(endDate)) {
    throw new HttpError(400, 'start_date must be on or before end_date');
  }

  return {
    status,
    transactionType,
    startDate,
    endDate
  };
}

async function listTransactions({ organizationId, query }) {
  const page = parsePositiveInteger(query.page, 1);
  const pageSize = Math.min(parsePositiveInteger(query.page_size || query.pageSize, 20), 100);
  const includeTotal = String(query.include_total ?? query.includeTotal ?? 'true').toLowerCase() !== 'false';
  const { status, transactionType, startDate, endDate } = validateListFilters(query);

  let vendorId = undefined;
  if (query.vendor) {
    const resolved = await vendorService.resolveVendor(query.vendor, organizationId, { mode: 'read' });
    if (!resolved) {
      return {
        items: [],
        pagination: {
          page,
          page_size: pageSize,
          total: includeTotal ? 0 : null
        }
      };
    }
    vendorId = resolved.vendor_id;
  }

  const result = await transactionsRepository.listTransactions({
    organizationId,
    page,
    pageSize,
    status,
    transactionType,
    vendorId,
    startDate,
    endDate,
    includeTotal
  });

  return {
    items: result.items,
    pagination: {
      page,
      page_size: pageSize,
      total: result.total
    }
  };
}

async function exportTransactionsCsv({ organizationId, query = {} }) {
  const { status, transactionType, startDate, endDate } = validateListFilters(query);
  const requestedLimit = query.limit === undefined || query.limit === ''
    ? MAX_CSV_EXPORT_ROWS
    : Number(query.limit);

  if (!Number.isInteger(requestedLimit) || requestedLimit <= 0 || requestedLimit > MAX_CSV_EXPORT_ROWS) {
    throw new HttpError(400, `limit must be an integer between 1 and ${MAX_CSV_EXPORT_ROWS}`);
  }

  let vendorId = undefined;
  if (query.vendor) {
    const resolved = await vendorService.resolveVendor(query.vendor, organizationId, { mode: 'read' });
    if (!resolved) {
      return {
        filename: `spark-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
        row_count: 0,
        csv: serializeTransactionsCsv([])
      };
    }
    vendorId = resolved.vendor_id;
  }

  const items = await transactionsRepository.listTransactionsForExport({
    organizationId,
    status,
    transactionType,
    vendorId,
    startDate,
    endDate,
    limit: requestedLimit
  });

  return {
    filename: `spark-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
    row_count: items.length,
    csv: serializeTransactionsCsv(items)
  };
}

function validateBulkPayload(payload) {
  const body = payload || {};
  const action = String(body.action || '').trim();

  if (!ALLOWED_BULK_ACTIONS.includes(action)) {
    throw new HttpError(400, `action must be one of ${ALLOWED_BULK_ACTIONS.join(', ')}`);
  }

  if (!Array.isArray(body.ids) || body.ids.length === 0) {
    throw new HttpError(400, 'ids must be a non-empty array of transaction UUIDs');
  }

  const uniqueIds = [];
  const seen = new Set();

  for (const rawId of body.ids) {
    const id = String(rawId || '').trim().toLowerCase();
    if (!UUID_PATTERN.test(id)) {
      throw new HttpError(400, `Invalid transaction id: ${rawId}`);
    }
    if (!seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }

  if (uniqueIds.length > MAX_BULK_TRANSACTION_IDS) {
    throw new HttpError(400, `At most ${MAX_BULK_TRANSACTION_IDS} transactions can be updated per bulk request`);
  }

  let category = null;
  if (action === 'recategorize') {
    category = String(body.category || '').trim();
    if (!category) {
      throw new HttpError(400, 'category is required for recategorize action');
    }
  }

  return {
    action,
    ids: uniqueIds,
    category
  };
}

async function bulkUpdateTransactions({ organizationId, userId, payload }) {
  const { action, ids, category } = validateBulkPayload(payload);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const existingRows = await transactionsRepository.findTransactionsByIds({
      organizationId,
      transactionIds: ids
    }, client);

    const existingById = new Map(existingRows.map((row) => [row.id, row]));
    const missingIds = ids.filter((id) => !existingById.has(id));

    if (missingIds.length > 0) {
      throw new HttpError(404, `Transaction(s) not found in organization: ${missingIds.slice(0, 5).join(', ')}`);
    }

    const updatedItems = [];
    const nowIso = new Date().toISOString();

    for (const transactionId of ids) {
      const previous = existingById.get(transactionId);
      const changes = action === 'recategorize'
        ? { category }
        : { status: action === 'approve' ? 'auto_verified' : 'pending_review' };

      await transactionsRepository.updateTransaction({
        organizationId,
        transactionId,
        changes
      }, client);

      if (action === 'approve') {
        await transactionsRepository.upsertApproval({
          id: crypto.randomUUID(),
          transactionId,
          approvedBy: userId,
          approvedAt: nowIso
        }, client);
      } else if (action === 'set_pending') {
        await transactionsRepository.deleteApproval({ transactionId }, client);
      }

      const updated = await transactionsRepository.findTransactionById({
        organizationId,
        transactionId
      }, client);

      await transactionsRepository.insertAuditLog({
        id: crypto.randomUUID(),
        userId,
        transactionId,
        action: `transaction.bulk_${action}`,
        previousValue: previous,
        newValue: updated
      }, client);

      updatedItems.push(updated);
    }

    await client.query('COMMIT');

    return {
      action,
      updated_count: updatedItems.length,
      items: updatedItems
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function searchTransactions({ organizationId, payload }) {
  const normalizedQuery = String(payload?.query || '').trim();

  if (!normalizedQuery) {
    throw new HttpError(400, 'query is required');
  }

  if (normalizedQuery.length > env.ragMaxQueryChars) {
    throw new HttpError(400, `query must be at most ${env.ragMaxQueryChars} characters`);
  }

  const topK = parseSearchLimit(payload?.top_k ?? payload?.topK);
  const includePendingReview = payload?.include_pending_review === true || payload?.includePendingReview === true;

  let vendorId = undefined;
  if (payload?.vendor) {
    const resolved = await vendorService.resolveVendor(payload.vendor, organizationId, { mode: 'read' });
    if (!resolved) {
      return {
        query: normalizedQuery,
        mode: 'keyword',
        top_k: topK,
        include_pending_review: includePendingReview,
        total: 0,
        items: []
      };
    }
    vendorId = resolved.vendor_id;
  }

  const items = await transactionsRepository.searchTransactionsByText({
    organizationId,
    query: normalizedQuery,
    limit: topK,
    includePendingReview,
    vendorId,
    category: payload?.category,
    transactionType: payload?.transaction_type || payload?.transactionType,
    startDate: payload?.start_date || payload?.startDate,
    endDate: payload?.end_date || payload?.endDate
  });

  return {
    query: normalizedQuery,
    mode: 'keyword',
    top_k: topK,
    include_pending_review: includePendingReview,
    total: items.length,
    items
  };
}

async function getTransaction({ organizationId, transactionId }) {
  const transaction = await transactionsRepository.findTransactionById({
    organizationId,
    transactionId
  });

  if (!transaction) {
    throw new HttpError(404, 'Transaction not found');
  }

  return transaction;
}

async function getTransactionDocument({ organizationId, transactionId }) {
  const transaction = await getTransaction({ organizationId, transactionId });
  const document = transaction.document;

  if (!document) {
    throw new HttpError(404, 'Document not found');
  }

  if (document.storage_kind === 'inline_text') {
    const text = document.text_content || document.extracted_text || '';

    return {
      file_name: document.original_name || document.stored_name || 'document.txt',
      mime_type: document.file_type || 'text/plain; charset=utf-8',
      buffer: Buffer.from(text, 'utf8')
    };
  }

  const file = await googleDriveService.getOrganizationDocumentFile({
    organizationId,
    driveFileId: document.drive_file_id
  });

  return {
    file_name: document.original_name || document.stored_name || 'document',
    mime_type: document.file_type || 'application/octet-stream',
    buffer: file.buffer
  };
}

async function updateTransaction({ organizationId, transactionId, userId, payload }) {
  const { changes, statusUpdate } = validateTransactionUpdatePayload(payload);

  if (Object.keys(changes).length === 0) {
    throw new HttpError(400, 'At least one editable field is required');
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const existingTransaction = await transactionsRepository.findTransactionById({
      organizationId,
      transactionId
    }, client);

    if (!existingTransaction) {
      throw new HttpError(404, 'Transaction not found');
    }

    if (changes.vendor !== undefined) {
      const { vendor_id, confidence_score } = await vendorService.resolveVendor(changes.vendor, organizationId, { mode: 'write', client });
      changes.vendor_id = vendor_id;
      changes.raw_vendor = changes.vendor;
      changes.confidence_score = confidence_score;
      delete changes.vendor;
    }

    await transactionsRepository.updateTransaction({
      organizationId,
      transactionId,
      changes
    }, client);

    if (statusUpdate?.approvalAction === 'upsert') {
      await transactionsRepository.upsertApproval({
        id: crypto.randomUUID(),
        transactionId,
        approvedBy: userId,
        approvedAt: new Date().toISOString()
      }, client);
    }

    if (statusUpdate?.approvalAction === 'delete') {
      await transactionsRepository.deleteApproval({ transactionId }, client);
    }

    const updatedTransaction = await transactionsRepository.findTransactionById({
      organizationId,
      transactionId
    }, client);

    await transactionsRepository.insertAuditLog({
      id: crypto.randomUUID(),
      userId,
      transactionId,
      action: 'transaction.updated',
      previousValue: existingTransaction,
      newValue: updatedTransaction
    }, client);

    await client.query('COMMIT');
    return updatedTransaction;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function deleteTransaction({ organizationId, transactionId }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const existingTransaction = await transactionsRepository.findTransactionById({
      organizationId,
      transactionId
    }, client);

    if (!existingTransaction) {
      throw new HttpError(404, 'Transaction not found');
    }

    const deletedTransaction = await transactionsRepository.deleteTransaction({
      organizationId,
      transactionId
    }, client);

    await client.query('COMMIT');
    return deletedTransaction;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function createTransaction({ organizationId, userId, payload }) {
  const body = payload || {};

  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new HttpError(400, 'amount must be a positive number');
  }

  const vendor = String(body.vendor || '').trim();
  if (!vendor) {
    throw new HttpError(400, 'vendor / source is required');
  }

  const transactionType = body.transaction_type;
  if (!ALLOWED_TRANSACTION_TYPES.includes(transactionType)) {
    throw new HttpError(400, 'transaction_type must be expense, income, or salary');
  }

  const category = String(body.category || '').trim().toLowerCase();
  if (!category) {
    throw new HttpError(400, 'category is required');
  }

  const transactionDate = body.transaction_date || new Date().toISOString().slice(0, 10);
  if (Number.isNaN(Date.parse(transactionDate))) {
    throw new HttpError(400, 'transaction_date must be a valid date');
  }

  const notes = String(body.notes || '').trim();

  const id = crypto.randomUUID();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const { vendor_id, confidence_score } = await vendorService.resolveVendor(vendor, organizationId, { mode: 'write', client });

    const { rows } = await client.query(
      `INSERT INTO transactions (
         id, organization_id, amount, raw_vendor, vendor_id, transaction_type,
         category, transaction_date, confidence_score, status, created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'auto_verified', NOW())
       RETURNING *`,
      [id, organizationId, amount.toFixed(2), vendor, vendor_id, transactionType, category, transactionDate, confidence_score]
    );

    const transaction = rows[0];
    const { rows: vRows } = await client.query('SELECT canonical_name FROM vendors WHERE id = $1', [vendor_id]);
    transaction.vendor = vRows[0]?.canonical_name || vendor;

    await transactionsRepository.insertAuditLog({
      id: crypto.randomUUID(),
      userId,
      transactionId: id,
      action: 'transaction.manual_entry',
      previousValue: null,
      newValue: transaction
    }, client);

    await client.query('COMMIT');
    return transaction;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function getTransactionsGoogleSheet({ organizationId, query }) {
  const range = String(query.range || '1m').toLowerCase();

  return googleSheetsService.getOrganizationTransactionsSheet({
    organizationId,
    selectedRangeKey: range
  });
}

async function listExpensesByVendor({ organizationId, vendor, vendorId }) {
  let resolvedVendorId = vendorId;

  if (!resolvedVendorId && vendor) {
    const resolved = await vendorService.resolveVendor(vendor, organizationId, { mode: 'read' });
    if (!resolved) {
      return [];
    }
    resolvedVendorId = resolved.vendor_id;
  }

  if (!resolvedVendorId) {
    return [];
  }

  const result = await transactionsRepository.listTransactions({
    organizationId,
    page: 1,
    pageSize: 10000,
    transactionType: 'expense',
    vendorId: resolvedVendorId,
    // This caller only needs the rows.
    includeTotal: false
  });

  return result.items;
}

module.exports = {
  bulkUpdateTransactions,
  exportTransactionsCsv,
  getTransactionDocument,
  getTransaction,
  getTransactionsGoogleSheet,
  listTransactions,
  searchTransactions,
  updateTransaction,
  deleteTransaction,
  createTransaction,
  listExpensesByVendor
};
