import { execSync } from 'node:child_process';
import path from 'node:path';

export default async function globalSetup() {
  if (process.env.E2E_SKIP_SEED) return;

  const root = path.resolve(__dirname, '../../..');
  const compose = 'docker compose -f docker-compose.yml -f docker-compose.e2e.yml';

  const runningUrl = execSync(
    `${compose} exec -T api printenv DATABASE_URL`,
    { cwd: root, encoding: 'utf8' }
  ).trim();

  const databaseName = decodeURIComponent(
    new URL(runningUrl).pathname.replace(/^\/+/, '')
  );

  if (databaseName !== 'streamsphere_test') {
    throw new Error(
      `Refusing to seed: API is connected to "${databaseName}", not streamsphere_test.`
    );
  }

  console.log('E2E database safety check passed.');

  execSync(
    `${compose} exec -T api node dist/db/seed.js`,
    { cwd: root, stdio: 'inherit' }
  );
}