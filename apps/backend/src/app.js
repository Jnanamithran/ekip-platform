require('dotenv').config();
const { STATUS_CODES } = require('node:http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { MulterError } = require('multer');
const { isIP } = require('node:net');
const { logInternalError } = require('./utils/logging');
const operationalMetrics = require('./services/operationalMetrics');

const app = express();
const trustedProxies = (process.env.TRUST_PROXY || '').split(',').map((entry) => entry.trim()).filter(Boolean);
for (const proxy of trustedProxies) {
  const [address, prefix, ...rest] = proxy.split('/');
  const version = isIP(address);
  if (!version || rest.length || (prefix !== undefined && (
    !/^\d+$/.test(prefix) || Number(prefix) < 1 || Number(prefix) > (version === 4 ? 32 : 128)
  ))) {
    throw new Error('TRUST_PROXY must contain specific proxy IP addresses or CIDR ranges');
  }
}
if (trustedProxies.length) app.set('trust proxy', trustedProxies);
const frontendOrigins = (
  process.env.FRONTEND_ORIGINS ||
  process.env.FRONTEND_ORIGIN ||
  'http://localhost:5173'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(helmet());
app.use(cors({ origin: frontendOrigins }));
app.use(operationalMetrics.observe);
app.use(express.json({ limit: '100kb' }));
app.get('/ops/metrics', operationalMetrics.snapshot);
app.get('/metrics', operationalMetrics.prometheus);

// Authentication and RBAC routes
app.use('/auth', require('./routes/auth.routes'));
app.use('/sso', require('./routes/sso.routes'));
app.use('/scim/v2', require('./routes/scim.routes'));
app.use('/admin', require('./routes/admin.routes'));
app.use('/roles', require('./routes/roles.routes'));
app.use('/organizations', require('./routes/organization.routes'));
app.use('/integrations', require('./routes/integrations.routes'));
app.use('/connectors', require('./routes/connectors.routes'));
// AI service proxy routes (query, ingest, health)
app.use('/ai', require('./routes/ai.routes'));
app.use('/v1', require('./routes/publicApi.routes'));
app.use('/knowledge', require('./routes/knowledge.routes'));
app.use('/knowledge-pages', require('./routes/knowledgePages.routes'));
app.use('/models', require('./routes/models.routes'));
app.use('/api/me', require('./routes/me.routes').router);
app.use('/api/projects', require('./routes/projects.routes'));
app.use('/api/model-registry', require('./routes/modelRegistry.routes'));

app.get('/', (req, res) => {
  res.send('EKIP backend is alive!');
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'ekip-backend' });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  let errorStatus = err.status || err.statusCode;
  if (err instanceof MulterError && err.code === 'LIMIT_FILE_SIZE') {
    errorStatus = 413;
  } else if (err.type === 'entity.parse.failed') {
    errorStatus = 400;
  }
  const status = Number.isInteger(errorStatus) && errorStatus >= 400 && errorStatus < 600
    ? errorStatus
    : 500;
  if (status >= 500) logInternalError('[backend] Unhandled request error', err, status);

  return res.status(status).json({ error: STATUS_CODES[status] || 'Request failed' });
});

// Exported without listening so tests can load the app directly (e.g. with supertest)
module.exports = app;
