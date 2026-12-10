const { PrismaClient } = require('@prisma/client');
const { encryptToken } = require('../utils/integrationSecurity');

const prisma = new PrismaClient();

const publicFields = {
  id: true,
  workspace_id: true,
  name: true,
  host: true,
  port: true,
  database: true,
  user: true,
  authorization_mode: true,
  is_active: true,
  policy_version: true,
  connection_verified_at: true,
};

async function createDataSource(req, res) {
  const { name, host, port, database, user, password } = req.body || {};
  const hasText = (value) => typeof value === 'string' && value.trim().length > 0;
  if (![name, host, database, user].every(hasText) || typeof password !== 'string' || !password.length) {
    return res.status(400).json({ error: 'Name, host, database, user and password are required' });
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return res.status(400).json({ error: 'Port must be an integer between 1 and 65535' });
  }

  try {
    const dataSource = await prisma.dataSource.create({
      data: {
        workspace_id: req.user.workspace_id,
        name: name.trim(),
        host: host.trim(),
        port,
        database,
        user,
        encrypted_password: encryptToken(password),
      },
      select: publicFields,
    });
    return res.status(201).json({ data_source: dataSource });
  } catch {
    console.error('[data sources] Failed to create data source');
    return res.status(500).json({ error: 'Could not create data source' });
  }
}

async function listDataSources(req, res) {
  try {
    const dataSources = await prisma.dataSource.findMany({
      where: { workspace_id: req.user.workspace_id },
      select: publicFields,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return res.json({ data_sources: dataSources });
  } catch {
    console.error('[data sources] Failed to list data sources');
    return res.status(500).json({ error: 'Could not list data sources' });
  }
}

async function listQueryableDataSources(req, res, next) {
  const { workspace_id, org_id, is_owner, role_id } = req.user;
  if (!workspace_id || !org_id) {
    return res.status(403).json({ error: 'SQL queries require an organization and workspace' });
  }
  if (!is_owner && !role_id) {
    return res.json({ data_sources: [] });
  }
  try {
    const data_sources = await prisma.dataSource.findMany({
      where: {
        workspace_id,
        workspace: { org_id },
        is_active: true,
        authorization_mode: { not: 'UNCONFIGURED' },
        ...(!is_owner && {
          table_grants: {
            some: {
              role_id,
              role: { org_id },
              OR: [{ all_columns: true }, { columns: { some: {} } }],
            },
          },
        }),
      },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return res.json({ data_sources });
  } catch (error) {
    return next(error);
  }
}

module.exports = { createDataSource, listDataSources, listQueryableDataSources };
