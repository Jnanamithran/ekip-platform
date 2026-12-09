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

module.exports = { createDataSource, listDataSources };
