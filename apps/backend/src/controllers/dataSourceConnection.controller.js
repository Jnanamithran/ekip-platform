const { PrismaClient } = require('@prisma/client');
const { Client } = require('pg');
const { decryptToken } = require('../utils/integrationSecurity');
const { isSqlSourceHostAllowed, sqlSourceTlsOptions } = require('../utils/sqlSourceConnection');
const {
  hasPostgresWritePrivileges,
  hasPostgresRlsBypassPrivileges,
} = require('../utils/postgresReadOnly');

const prisma = new PrismaClient();
const TIMEOUT_MS = 5000;

const failureReasons = new Map([
  ['28P01', 'Database rejected the username or password'],
  ['28000', 'Database rejected the connection authorization'],
  ['3D000', 'Database does not exist'],
  ['42501', 'Database denied permission to connect or run the test query'],
  ['ENOTFOUND', 'Database hostname could not be resolved'],
  ['EAI_AGAIN', 'Database hostname could not be resolved'],
  ['ECONNREFUSED', 'Database host refused the connection'],
  ['ETIMEDOUT', 'Database connection timed out'],
  ['57014', 'Database test query was canceled or timed out'],
]);

function describeFailure(err, connected) {
  if (err.message === 'timeout expired') return 'Database connection timed out';
  if (err.message === 'Query read timeout') return 'Database test query timed out';
  return failureReasons.get(err.code) || (connected
    ? 'Database test query failed'
    : 'Could not connect to the database');
}

async function testDataSourceConnection(req, res, next) {
  const workspaceId = req.user.workspace_id;
  if (!workspaceId) {
    return res.status(403).json({ error: 'You do not have permission to do this' });
  }

  let source;
  let password;
  try {
    source = await prisma.dataSource.findFirst({
      where: { id: req.params.id, workspace_id: workspaceId },
      select: { host: true, port: true, database: true, user: true, encrypted_password: true },
    });
    if (!source) return res.status(404).json({ error: 'Data source not found' });
    if (!isSqlSourceHostAllowed(source.host)) {
      return res.status(403).json({ error: 'This data source host is not allowed' });
    }
    password = decryptToken(source.encrypted_password);
  } catch {
    return res.status(500).json({ error: 'Could not read saved data source credentials' });
  }

  let client;
  let connected = false;
  let error;
  let writable;
  let bypassesRls;
  try {
    client = new Client({
      host: source.host,
      port: source.port,
      database: source.database,
      user: source.user,
      password,
      connectionTimeoutMillis: TIMEOUT_MS,
      query_timeout: TIMEOUT_MS,
      ...sqlSourceTlsOptions(),
    });
    await client.connect();
    connected = true;
    writable = await hasPostgresWritePrivileges(client);
    if (!writable) {
      bypassesRls = await hasPostgresRlsBypassPrivileges(client);
    }
  } catch (err) {
    error = describeFailure(err, connected);
  } finally {
    if (client) await client.end().catch(() => {});
  }

  if (error) return res.status(502).json({ success: false, error });
  if (writable) {
    return res.status(422).json({
      success: false,
      code: 'DATA_SOURCE_ROLE_NOT_READ_ONLY',
      error: 'The database role has write privileges. Use a PostgreSQL role with read-only access.',
    });
  }
  if (bypassesRls) {
    return res.status(422).json({
      success: false,
      code: 'DATA_SOURCE_ROLE_BYPASSES_RLS',
      error: 'The database role can bypass row-level security. Use a restricted PostgreSQL role.',
    });
  }
  try {
    const { count } = await prisma.dataSource.updateMany({
      where: { id: req.params.id, workspace_id: workspaceId },
      data: { connection_verified_at: new Date() },
    });
    if (!count) return res.status(404).json({ error: 'Data source not found' });
  } catch (updateError) {
    return next(updateError);
  }
  return res.json({ success: true });
}

module.exports = { testDataSourceConnection };
