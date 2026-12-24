const { PrismaClient } = require('@prisma/client');
const audit = require('../utils/audit');
const { encryptToken } = require('../utils/integrationSecurity');
const { isSqlSourceHostAllowed } = require('../utils/sqlSourceConnection');
const { validateDataSourceConnection } = require('../services/dataSourceConnection');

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
  if (!isSqlSourceHostAllowed(host.trim())) {
    return res.status(403).json({ error: 'This data source host is not allowed' });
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

async function updateDataSource(req, res, next) {
  const { id } = req.params;
  const { workspace_id, org_id } = req.user;
  if (!workspace_id || !org_id) {
    return res.status(403).json({ error: 'Data source management requires an organization and workspace' });
  }

  const body = req.body || {};
  const fields = Object.keys(body);
  if (!fields.length || fields.some((field) => field !== 'name' && field !== 'password')) {
    return res.status(400).json({ error: 'Provide a name or password to update' });
  }
  const rename = Object.hasOwn(body, 'name');
  const rotatePassword = Object.hasOwn(body, 'password');
  const { name, password } = body;
  if (rename && (typeof name !== 'string' || !name.trim())) {
    return res.status(400).json({ error: 'Name must not be empty' });
  }
  if (rotatePassword && (typeof password !== 'string' || !password.length)) {
    return res.status(400).json({ error: 'Password must not be empty' });
  }

  const where = { id, workspace_id, workspace: { org_id } };
  try {
    const source = await prisma.dataSource.findFirst({
      where,
      select: { name: true, host: true, port: true, database: true, user: true, policy_version: true },
    });
    if (!source) return res.status(404).json({ error: 'Data source not found' });

    const data = rename ? { name: name.trim() } : {};
    if (rotatePassword) {
      if (!isSqlSourceHostAllowed(source.host)) {
        return res.status(403).json({ error: 'This data source host is not allowed' });
      }
      const failure = await validateDataSourceConnection(source, password);
      if (failure) return res.status(failure.status).json(failure.body);

      data.encrypted_password = encryptToken(password);
      data.connection_verified_at = new Date();
      data.policy_version = { increment: 1 };
    }

    const dataSource = await prisma.dataSource.update({
      where: { ...where, name: source.name, policy_version: source.policy_version },
      data,
      select: publicFields,
    });
    await audit.log(req, 'data_source.update', { type: 'data_source', id, label: dataSource.name }, {
      changed_fields: fields,
    });
    return res.json({ data_source: dataSource });
  } catch (error) {
    if (error.code === 'P2025') return res.status(409).json({ error: 'Data source changed. Reload and try again.' });
    return next(error);
  }
}

async function deleteDataSource(req, res, next) {
  const { id } = req.params;
  const { workspace_id, org_id } = req.user;
  if (!workspace_id || !org_id) {
    return res.status(403).json({ error: 'Data source management requires an organization and workspace' });
  }

  try {
    const { name } = await prisma.dataSource.delete({
      where: { id, workspace_id, workspace: { org_id } },
      select: { name: true },
    });

    await audit.log(req, 'data_source.delete', { type: 'data_source', id, label: name });
    return res.status(204).end();
  } catch (error) {
    if (error.code === 'P2025') return res.status(404).json({ error: 'Data source not found' });
    return next(error);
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

module.exports = { createDataSource, listDataSources, updateDataSource, deleteDataSource, listQueryableDataSources };
