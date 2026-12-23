const FORMULA_PREFIX_PATTERN = /^[\t\r\n ]*[=+\-@]/;
const PLAIN_NUMBER_PATTERN = /^-?\d+(\.\d+)?$/;

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) while keeping
 * genuine numeric strings intact for Excel / Google Sheets.
 */
export function sanitizeCsvCell(value) {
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

export function escapeCsvField(value) {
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

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }

  return parsed.toISOString().slice(0, 10);
}

/**
 * Builds an RFC 4180 CSV string for a list of SPARK transactions.
 */
export function buildTransactionsCsv(transactions = []) {
  const headers = [
    'Date',
    'Vendor',
    'Type',
    'Category',
    'Amount (USD)',
    'Review Status',
    'Confidence (%)'
  ];

  const rows = (Array.isArray(transactions) ? transactions : []).map((tx) => {
    const amount = Number(tx?.amount);
    const formattedAmount = Number.isFinite(amount) ? amount.toFixed(2) : '';
    const confidence = Number(tx?.confidence_score);
    const formattedConfidence = Number.isFinite(confidence) ? (confidence * 100).toFixed(1) : '';
    const reviewStatus = tx?.review_status || tx?.status || 'pending_review';

    return [
      formatDateIso(tx?.transaction_date),
      tx?.vendor || '',
      tx?.transaction_type || 'expense',
      tx?.category || '',
      formattedAmount,
      reviewStatus,
      formattedConfidence
    ].map(escapeCsvField).join(',');
  });

  return [headers.map(escapeCsvField).join(','), ...rows].join('\r\n');
}

export function downloadCsvFile(csvContent, filename = 'spark-transactions.csv') {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return false;
  }

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
