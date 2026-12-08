const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function log(req, action, resource, meta) {
  try {
    const actor = req.user;
    await prisma.auditLog.create({
      data: {
        org_id: actor?.org_id,
        workspace_id: actor?.workspace_id,
        actor_id: actor?.user_id,
        actor_email: actor?.email,
        action,
        resource_type: resource?.type,
        resource_id: resource?.id,
        metadata: meta ?? undefined,
        ip: req.ip ?? req.socket?.remoteAddress,
        user_agent: req.headers?.['user-agent'],
        request_id: req.id ?? req.requestId ?? req.headers?.['x-request-id'],
        status: meta?.status,
      },
    });
  } catch (err) {
    console.error('[audit] Failed to write audit log', { action, name: err?.name, code: err?.code });
  }
}

module.exports = { log };
