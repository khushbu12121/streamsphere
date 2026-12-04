import './env.js';

export default async function setup() {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error('DATABASE_URL is required for API tests');
  }

  const databaseName = decodeURIComponent(
    new URL(connectionString).pathname.replace(/^\/+/, '')
  );

  if (databaseName !== 'streamsphere_test') {
    throw new Error(
      `SAFETY STOP: Refusing to reset database "${databaseName}". Only streamsphere_test is permitted.`
    );
  }

  const { pool } = await import('../src/lib/db.js');

  try {
    const result = await pool.query('SELECT current_database() AS name');

    if (result.rows[0]?.name !== 'streamsphere_test') {
      throw new Error('SAFETY STOP: Connected to an unexpected database');
    }

    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');

    const { migrate } = await import('../src/db/migrate.js');
    await migrate(() => undefined);

    console.log('API test database prepared safely: streamsphere_test');
  } finally {
    await pool.end();
  }
}