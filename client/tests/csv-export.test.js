import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildTransactionsCsv,
  escapeCsvField,
  sanitizeCsvCell
} from '../src/lib/csv-export.js';

test('sanitizeCsvCell neutralizes spreadsheet formula injection while preserving numbers', () => {
  assert.equal(sanitizeCsvCell('=CMD|"/C calc"!A0'), '\'=CMD|"/C calc"!A0');
  assert.equal(sanitizeCsvCell('+SUM(A1:A5)'), '\'+SUM(A1:A5)');
  assert.equal(sanitizeCsvCell('@HYPERLINK("https://evil.example")'), '\'@HYPERLINK("https://evil.example")');
  assert.equal(sanitizeCsvCell('-2+3'), '\'-2+3');
  assert.equal(sanitizeCsvCell('  =1+1'), '\'  =1+1');

  // Genuine numeric strings remain unprefixed so spreadsheets parse them as numbers.
  assert.equal(sanitizeCsvCell('14500.00'), '14500.00');
  assert.equal(sanitizeCsvCell('-42.50'), '-42.50');
  assert.equal(sanitizeCsvCell('0'), '0');
  assert.equal(sanitizeCsvCell(null), '');
  assert.equal(sanitizeCsvCell(undefined), '');
});

test('escapeCsvField applies RFC 4180 quoting for commas, quotes, and newlines', () => {
  assert.equal(escapeCsvField('Acme, Inc.'), '"Acme, Inc."');
  assert.equal(escapeCsvField('Quote "Here"'), '"Quote ""Here"""');
  assert.equal(escapeCsvField('Line 1\nLine 2'), '"Line 1\nLine 2"');
  assert.equal(escapeCsvField('Plain Vendor'), 'Plain Vendor');
});

test('buildTransactionsCsv serializes headers and rows cleanly with CRLF line endings', () => {
  const csv = buildTransactionsCsv([
    {
      transaction_date: '2026-12-19',
      vendor: 'Amazon Web Services, Inc.',
      transaction_type: 'expense',
      category: 'Cloud Infrastructure',
      amount: 4820.5,
      review_status: 'approved',
      confidence_score: 0.962
    },
    {
      transaction_date: '2026-12-21',
      vendor: '=MaliciousVendor',
      transaction_type: 'income',
      category: 'revenue',
      amount: 14500,
      status: 'auto_verified',
      confidence_score: 0.99
    }
  ]);

  const lines = csv.split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'Date,Vendor,Type,Category,Amount (USD),Review Status,Confidence (%)');
  assert.equal(lines[1], '2026-12-19,"Amazon Web Services, Inc.",expense,Cloud Infrastructure,4820.50,approved,96.2');
  assert.equal(lines[2], "2026-12-21,'=MaliciousVendor,income,revenue,14500.00,auto_verified,99.0");
});
