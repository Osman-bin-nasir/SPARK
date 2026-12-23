const FORMULA_PREFIX_PATTERN = /^[\t\r\n ]*[=+\-@]/;
const PLAIN_NUMBER_PATTERN = /^-?\d+(\.\d+)?$/;

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) while keeping
 * plain numeric values parseable by Excel and Google Sheets.
 */
function sanitizeCsvCell(value) {
  if (value === null || value === undefined) {
    return '';
  }

  const text = String(value);
  if (!text) {
    return '';
  }

  if (PLAIN_NUMBER_PATTERN.test(text.trim())) {
    return text.trim();
  }

  if (FORMULA_PREFIX_PATTERN.test(text)) {
    return `'${text}`;
  }

  return text;
}

function escapeCsvField(value) {
  const safe = sanitizeCsvCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function formatDateIso(value) {
  if (!value) {
    return '';
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return '';
    }
    return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
  }

  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    return text.slice(0, 10);
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) {
    return text;
  }

  return parsed.toISOString().slice(0, 10);
}

const TRANSACTION_CSV_HEADERS = [
  'Date',
  'Vendor',
  'Type',
  'Category',
  'Amount (USD)',
  'Review Status',
  'Confidence (%)',
  'Duplicate Score',
  'Transaction ID'
];

function serializeTransactionsCsv(transactions = []) {
  const rows = (Array.isArray(transactions) ? transactions : []).map((tx) => {
    const amount = Number(tx?.amount);
    const formattedAmount = Number.isFinite(amount) ? amount.toFixed(2) : '';
    const confidence = tx?.confidence_score === null || tx?.confidence_score === undefined
      ? null
      : Number(tx.confidence_score);
    const formattedConfidence = confidence !== null && Number.isFinite(confidence)
      ? (confidence * 100).toFixed(1)
      : '';
    const dupScore = tx?.duplicate_score === null || tx?.duplicate_score === undefined
      ? null
      : Number(tx.duplicate_score);
    const formattedDupScore = dupScore !== null && Number.isFinite(dupScore)
      ? dupScore.toFixed(3)
      : '';

    return [
      formatDateIso(tx?.transaction_date),
      tx?.vendor || tx?.raw_vendor || '',
      tx?.transaction_type || '',
      tx?.category || '',
      formattedAmount,
      tx?.review_status || tx?.status || '',
      formattedConfidence,
      formattedDupScore,
      tx?.id || ''
    ].map(escapeCsvField).join(',');
  });

  return [TRANSACTION_CSV_HEADERS.map(escapeCsvField).join(','), ...rows].join('\r\n');
}

module.exports = {
  TRANSACTION_CSV_HEADERS,
  escapeCsvField,
  sanitizeCsvCell,
  serializeTransactionsCsv
};
