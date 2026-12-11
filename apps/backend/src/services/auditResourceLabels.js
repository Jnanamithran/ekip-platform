function recordedLabel(row) {
  const { resource_type, resource_id, metadata } = row;
  if (typeof metadata?.resource_label === 'string') return metadata.resource_label;
  if (resource_type === 'role' || resource_type === 'department') {
    return metadata?.after?.name || metadata?.before?.name;
  }
  if (resource_type === 'user' && resource_id === row.actor_id) return row.actor_email;
  if (resource_type === 'integration' && resource_id === 'google') return 'Google Drive';
  if (resource_type === 'search' || resource_type === 'query') {
    return typeof metadata?.question === 'string' ? metadata.question : null;
  }
  return null;
}

async function labelAuditResources(prisma, rows, orgId) {
  const workspace = { workspace: { org_id: orgId } };
  const department = { department: workspace };
  const lookups = {
    user: ['user', 'email', department],
    role: ['organizationRole', 'name', { org_id: orgId }],
    workspace: ['workspace', 'name', { org_id: orgId }],
    department: ['department', 'name', workspace],
    document: ['document', 'filename', department],
    document_folder: ['documentFolder', 'relative_path', workspace],
    data_source: ['dataSource', 'name', workspace],
  };

  const page = rows.map((row) => ({ row, label: recordedLabel(row) }));
  const labelsByType = new Map(await Promise.all(Object.entries(lookups).map(async ([type, [model, field, scope]]) => {
    const ids = new Set(page.filter(({ row, label }) =>
      row.resource_type === type && row.resource_id && !label).map(({ row }) => row.resource_id));
    const records = ids.size ? await prisma[model].findMany({
      where: { id: { in: [...ids] }, ...scope },
      select: { id: true, [field]: true },
    }) : [];
    return [type, new Map(records.map((record) => [record.id, record[field]]))];
  })));

  return page.map(({ row, label }) => {
    const name = label || labelsByType.get(row.resource_type)?.get(row.resource_id);
    return name ? { ...row, resource_label: name } : row;
  });
}

module.exports = { labelAuditResources };
