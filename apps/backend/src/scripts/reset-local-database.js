require('dotenv').config();
const { spawnSync } = require('node:child_process');

function resetLocalDatabase() {
  const url = process.env.DATABASE_URL;
  let target;
  try {
    target = new URL(url);
  } catch {
    console.error('Set DATABASE_URL in apps/backend/.env before resetting.');
    return 1;
  }

  const schemaOptions = target.searchParams.getAll('schema');
  const supportedOptions = ['schema', 'sslmode', 'sslaccept'];
  if (
    !['postgres:', 'postgresql:'].includes(target.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    target.pathname !== '/ekip' ||
    schemaOptions.length > 1 ||
    schemaOptions.some((schema) => schema !== 'public') ||
    [...target.searchParams.keys()].some((option) => !supportedOptions.includes(option))
  ) {
    console.error('This reset is limited to the public schema of the local ekip database.');
    return 1;
  }

  const prisma = require.resolve('prisma/build/index.js');
  const result = spawnSync(process.execPath, [
    prisma, 'migrate', 'reset', '--skip-seed', '--skip-generate',
  ], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
  if (result.error) console.error('Could not start the local Prisma CLI.');
  return result.status ?? 1;
}

process.exitCode = resetLocalDatabase();
