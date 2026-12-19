require('dotenv').config();
const axios = require('axios');
const { PrismaClient } = require('@prisma/client');
const { effectiveDocumentRoles } = require('../services/documentAuthorization');
const { aclRevisionConditions } = require('../services/documentIndexOperations');

const prisma = new PrismaClient();
const QDRANT_URL = (process.env.QDRANT_URL || 'http://localhost:6333').replace(/\/$/, '');
const COLLECTIONS = ['ekip_documents_hybrid', 'ekip_documents', 'ekip_visual_documents', 'ekip_visual_documents_maxsim'];

async function collectionExists(collection) {
  try {
    await axios.get(`${QDRANT_URL}/collections/${collection}`);
    return true;
  } catch (err) {
    if (err.response?.status === 404) return false;
    throw err;
  }
}

async function syncCollection(collection, documents) {
  if (!(await collectionExists(collection))) {
    console.log(`${collection}: not present; skipping.`);
    return 0;
  }

  let updated = 0;
  for (const document of documents) {
    const response = await axios.post(
      `${QDRANT_URL}/collections/${collection}/points/payload?wait=true`,
      {
        payload: {
          allowed_role_ids: effectiveDocumentRoles(document),
          department_id: document.department_id,
          acl_revision: document.access_version,
        },
        filter: {
          must: [
            { key: 'document_id', match: { value: document.id } },
            { key: 'org_id', match: { value: document.department.workspace.org_id } },
            { key: 'workspace_id', match: { value: document.department.workspace_id } },
          ],
          should: aclRevisionConditions(document.access_version),
        },
      }
    );
    if (response.data.status !== 'ok') {
      throw new Error(`Qdrant did not confirm the role update for document ${document.id}`);
    }
    updated += 1;
  }
  return updated;
}

async function main() {
  const documents = await prisma.document.findMany({
    select: {
      id: true,
      department_id: true,
      access_version: true,
      inherits_folder_permissions: true,
      allowed_roles: { select: { role_id: true } },
      folder: { select: { allowed_roles: { select: { role_id: true } } } },
      department: {
        select: {
          workspace_id: true,
          workspace: { select: { org_id: true } },
        },
      },
    },
  });

  let total = 0;
  for (const collection of COLLECTIONS) {
    total += await syncCollection(collection, documents);
  }
  console.log(`Synchronized role access for ${total} document/collection entries.`);
}

main()
  .catch((err) => {
    console.error('[role-access-sync] migration failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
