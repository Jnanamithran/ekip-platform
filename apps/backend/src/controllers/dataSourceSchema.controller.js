const { PrismaClient } = require('@prisma/client');
const axios = require('axios');
const { decryptToken } = require('../utils/integrationSecurity');
const { isSqlSourceHostAllowed } = require('../utils/sqlSourceConnection');

const prisma = new PrismaClient();
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';

async function serveSchema(req, res, next, refresh) {
  const workspaceId = req.user.workspace_id;
  if (!workspaceId) return res.status(403).json({ error: 'You do not have permission to do this' });

  const where = { id: req.params.id, workspace_id: workspaceId };
  try {
    const source = await prisma.dataSource.findFirst({ where });
    if (!source) return res.status(404).json({ error: 'Data source not found' });
    if (!isSqlSourceHostAllowed(source.host)) {
      return res.status(403).json({ error: 'This data source host is not allowed' });
    }

    if (!refresh && source.schema_cache !== null) {
      return res.json({ schema: source.schema_cache, refreshed_at: source.schema_refreshed_at });
    }

    const password = decryptToken(source.encrypted_password);
    let schema;
    try {
      const response = await axios.post(`${AI_SERVICE_URL}/data-sources/introspect`, {
        host: source.host,
        port: source.port,
        database: source.database,
        user: source.user,
        password,
      }, {
        headers: { 'x-ekip-service-key': process.env.AI_SERVICE_API_KEY },
        timeout: 12_000,
      });
      schema = response.data;
    } catch {
      return res.status(502).json({ error: 'Could not introspect data source schema' });
    }
    if (!Array.isArray(schema?.tables)) {
      return res.status(502).json({ error: 'Invalid data source schema response' });
    }

    const previousVersion = source.schema_refreshed_at?.getTime() ?? 0;
    const refreshedAt = new Date(Math.max(Date.now(), previousVersion + 1));
    const { count } = await prisma.dataSource.updateMany({
      where: { ...where, schema_refreshed_at: source.schema_refreshed_at },
      data: { schema_cache: schema, schema_refreshed_at: refreshedAt },
    });
    if (count === 1) return res.json({ schema, refreshed_at: refreshedAt });

    // A concurrent request changed the cache. Return the stored snapshot.
    const current = await prisma.dataSource.findFirst({
      where,
      select: { schema_cache: true, schema_refreshed_at: true },
    });
    if (!current) return res.status(404).json({ error: 'Data source not found' });
    return res.json({ schema: current.schema_cache, refreshed_at: current.schema_refreshed_at });
  } catch (err) {
    return next(err);
  }
}

function getDataSourceSchema(req, res, next) {
  return serveSchema(req, res, next, false);
}

function refreshDataSourceSchema(req, res, next) {
  return serveSchema(req, res, next, true);
}

module.exports = { getDataSourceSchema, refreshDataSourceSchema };
