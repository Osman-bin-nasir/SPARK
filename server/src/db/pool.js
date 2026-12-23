const { Pool } = require('pg');
const { env } = require('../config/env');

function buildPoolOptions(config = env) {
  let connectionString = config.databaseUrl;
  const tls = Boolean(connectionString && config.databaseSsl);
  if (tls) {
    const url = new URL(connectionString);
    // pg connection-string options override the explicit ssl object.
    url.searchParams.delete('uselibpqcompat');
    url.searchParams.set('sslmode', 'verify-full');
    connectionString = url.toString();
  }
  const statementTimeout = Number.isInteger(config.databaseStatementTimeoutMs) && config.databaseStatementTimeoutMs > 0
    ? config.databaseStatementTimeoutMs
    : 30000;
  return {
    connectionString,
    ssl: tls ? { rejectUnauthorized: true } : false,
    max: config.databasePoolMax,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    statement_timeout: statementTimeout
  };
}

const pool = new Pool(buildPoolOptions());

// Prevent transient idle connection drops from crashing the process with an unhandled EventEmitter error.
pool.on('error', (error) => {
  console.error('Unexpected idle PostgreSQL client error:', error?.message || error);
});

module.exports = { pool, buildPoolOptions };
