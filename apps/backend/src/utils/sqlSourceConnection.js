function isSqlSourceHostAllowed(host) {
  const allowed = (process.env.SQL_SOURCE_ALLOWED_HOSTS || '')
    .split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  return allowed.length > 0 && allowed.includes(String(host || '').toLowerCase());
}

function sqlSourceTlsOptions() {
  return process.env.SQL_SOURCE_REQUIRE_TLS === 'true'
    ? { ssl: { rejectUnauthorized: true } }
    : {};
}

module.exports = { isSqlSourceHostAllowed, sqlSourceTlsOptions };
