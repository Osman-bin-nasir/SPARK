const app = require('./app');
const { env, validateEnv } = require('./config/env');
const { assertDatabaseReady } = require('./db/init');
const { startBackgroundWorkers, stopBackgroundWorkers } = require('./services/background-workers.service');
const { pool } = require('./db/pool');

const SHUTDOWN_TIMEOUT_MS = 10000;
let server;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`Received ${signal}. Starting graceful shutdown...`);

  const forceExitTimer = setTimeout(() => {
    console.error(`Graceful shutdown exceeded ${SHUTDOWN_TIMEOUT_MS}ms; forcing exit.`);
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExitTimer.unref?.();

  try {
    const closed = new Promise((resolve, reject) => {
      if (!server) {
        resolve();
        return;
      }
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeIdleConnections?.();
    });
    await stopBackgroundWorkers();
    await closed;
    await pool.end();
    clearTimeout(forceExitTimer);
    process.exit(0);
  } catch (error) {
    clearTimeout(forceExitTimer);
    console.error('Graceful shutdown failed:', error?.message || error);
    process.exit(1);
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    void shutdown(signal);
  });
}

async function start() {
  try {
    validateEnv();
    await assertDatabaseReady();
    server = app.listen(env.port, () => {
      console.log(`Server running on port ${env.port}`);
      if (env.automationRunInApi) startBackgroundWorkers();
    });
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
}

start();
