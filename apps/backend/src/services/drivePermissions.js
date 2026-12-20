const readableRoles = new Set(['owner', 'organizer', 'fileOrganizer', 'writer', 'commenter', 'reader']);

function drivePermissionSnapshot(rows, observedAt, intervalSecs) {
  const identities = new Set();
  let expires = observedAt + (intervalSecs + 60) * 1000;
  for (const row of rows) {
    if (row.type !== 'user' || row.deleted || !readableRoles.has(row.role) ||
        typeof row.id !== 'string' || !row.id || row.id.length > 250) continue;
    if (row.expirationTime) {
      const end = Date.parse(row.expirationTime);
      if (!Number.isFinite(end) || end <= observedAt) continue;
      expires = Math.min(expires, end);
    }
    identities.add(row.id);
  }
  return { identities: [...identities].sort(), expiresAt: new Date(expires) };
}

function sourceAclWhere(user) {
  if (!user.drive_permission_id) return { source_acl_source_id: null };
  return { NOT: {
    source_acl_source_id: { not: null },
    OR: [
      { source_acl_expires_at: null },
      { source_acl_expires_at: { lte: new Date() } },
      { NOT: { source_acl_identities: { has: user.drive_permission_id } } },
    ],
  } };
}

module.exports = { drivePermissionSnapshot, sourceAclWhere };
