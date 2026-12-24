const { PrismaClient } = require('@prisma/client');
const { decryptToken } = require('../utils/integrationSecurity');
const { isSqlSourceHostAllowed } = require('../utils/sqlSourceConnection');
const { validateDataSourceConnection } = require('../services/dataSourceConnection');

const prisma = new PrismaClient();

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

  const failure = await validateDataSourceConnection(source, password);
  if (failure) return res.status(failure.status).json(failure.body);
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
