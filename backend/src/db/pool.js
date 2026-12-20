
import pg from 'pg';
import { config } from '../config/env.js';

const { Pool } = pg;

const isProduction =
  process.env.NODE_ENV === 'production' ||
  process.env.RENDER === 'true';

export const pool = new Pool({
  connectionString: config.databaseUrl,

  ...(isProduction && {
    ssl: {
      rejectUnauthorized: false,
    },
  }),
});

pool.on('error', (err) => {
  console.error('[PostgreSQL Pool Error]', err.message);
});

export async function query(text, params = []) {
  return pool.query(text, params);
}

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
