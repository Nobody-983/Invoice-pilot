import { createApp } from './app.js';
import { config } from './config/env.js';
import { query } from './db/pool.js';

const app = createApp();

async function start() {
  try {
    await query('SELECT 1');
    console.log('[DB] PostgreSQL connected');
  } catch (err) {
    console.error('[DB] Failed to connect to PostgreSQL:', err.message);
    process.exit(1);
  }

  app.listen(config.port, () => {
    console.log(`[API] InvoicePilot backend listening on http://localhost:${config.port}`);
    console.log(`[Stellar] Network: ${config.stellar.network} | RPC: ${config.stellar.rpcUrl}`);
  });
}

start();
