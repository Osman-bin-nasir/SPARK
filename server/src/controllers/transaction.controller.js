const transactionService = require('../services/transaction.service');

async function listTransactions(req, res, next) {
  try {
    const result = await transactionService.listTransactions({
      organizationId: req.organization.id,
      query: req.query
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

async function getTransaction(req, res, next) {
  try {
    const result = await transactionService.getTransaction({
      organizationId: req.organization.id,
      transactionId: req.params.id
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

async function searchTransactions(req, res, next) {
  try {
    const result = await transactionService.searchTransactions({
      organizationId: req.organization.id,
      payload: req.body
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

async function getTransactionsGoogleSheet(req, res, next) {
  try {
    const result = await transactionService.getTransactionsGoogleSheet({
      organizationId: req.organization.id,
      query: req.query
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

async function getTransactionDocument(req, res, next) {
  try {
    const result = await transactionService.getTransactionDocument({
      organizationId: req.organization.id,
      transactionId: req.params.id
    });

    res.setHeader('Content-Type', result.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(result.file_name)}"`);
    res.status(200).send(result.buffer);
  } catch (error) {
    next(error);
  }
}

async function updateTransaction(req, res, next) {
  try {
    const result = await transactionService.updateTransaction({
      organizationId: req.organization.id,
      transactionId: req.params.id,
      userId: req.auth.userId,
      payload: req.body
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

async function createTransaction(req, res, next) {
  try {
    const result = await transactionService.createTransaction({
      organizationId: req.organization.id,
      userId: req.auth.userId,
      payload: req.body
    });
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
}

async function deleteTransaction(req, res, next) {
  try {
    const result = await transactionService.deleteTransaction({
      organizationId: req.organization.id,
      transactionId: req.params.id
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

async function getExpenses(req, res, next) {
  try {
    const { vendor, vendor_id } = req.query;
    const result = await transactionService.listExpensesByVendor({
      organizationId: req.organization.id,
      vendor: vendor || null,
      vendorId: vendor_id || null
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

async function exportTransactionsCsv(req, res, next) {
  try {
    const result = await transactionService.exportTransactionsCsv({
      organizationId: req.organization.id,
      query: req.query
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Export-Row-Count', String(result.row_count));
    res.status(200).send(result.csv);
  } catch (error) {
    next(error);
  }
}

async function bulkUpdateTransactions(req, res, next) {
  try {
    const result = await transactionService.bulkUpdateTransactions({
      organizationId: req.organization.id,
      userId: req.auth.userId,
      payload: req.body
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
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
  getExpenses
};
