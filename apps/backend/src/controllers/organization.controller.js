const { logInternalError } = require('../utils/logging');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { validatePassword } = require('../utils/passwordPolicy');
const { bootstrapOrganization } = require('../services/organizationBootstrap');

const prisma = new PrismaClient();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isText = (v) => typeof v === 'string' && v.trim().length > 0;

// POST /organizations  (public: onboarding of a new organization)
// Creates the organization, its first workspace and department, and its
// immutable Owner in one transaction.
async function createOrganization(req, res) {
  try {
    const {
      organization_name,
      admin_email,
      admin_password,
      workspace_name,
      department_name,
    } = req.body || {};

    if (![organization_name, workspace_name, department_name, admin_email, admin_password].every(isText)) {
      return res.status(400).json({
        error: 'organization_name, workspace_name, department_name, admin_email and admin_password are required',
      });
    }
    if (
      organization_name.trim().length > 120 ||
      workspace_name.trim().length > 120 ||
      department_name.trim().length > 120
    ) {
      return res.status(400).json({ error: 'Organization, workspace and department names must be 120 characters or fewer' });
    }
    if (!EMAIL_RE.test(admin_email)) {
      return res.status(400).json({ error: 'Email: invalid email address.' });
    }
    const passwordErrors = validatePassword(admin_password);
    if (passwordErrors.length) {
      return res.status(400).json({ error: `Password: ${passwordErrors.join(' ')}`, code: 'WEAK_PASSWORD' });
    }

    if ((await prisma.organization.count()) > 0) {
      return res.status(403).json({ error: 'Signup is closed because an organization already exists.' });
    }

    const organization = await bootstrapOrganization(prisma, {
      organizationName: organization_name.trim(),
      workspaceName: workspace_name.trim(),
      departmentName: department_name.trim(),
      email: admin_email.trim().toLowerCase(),
      passwordHash: await bcrypt.hash(admin_password, 10),
    }, { requireEmpty: true });

    res.status(201).json({
      organization: { id: organization.org.id, name: organization.org.name },
      workspace: { id: organization.workspace.id, name: organization.workspace.name },
      department: { id: organization.department.id, name: organization.department.name },
      owner: { id: organization.owner.id, email: organization.owner.email, role: 'Owner' },
    });
  } catch (err) {
    if (err.code === 'ORG_EXISTS') {
      return res.status(403).json({ error: 'Signup is closed because an organization already exists.' });
    }
    // P2002 = unique constraint failed (email already exists)
    if (err.code === 'P2002') {
      return res.status(409).json({ error: 'A user with that email already exists' });
    }
    logInternalError('[organization] signup failed', err);
    res.status(500).json({ error: 'Something went wrong' });
  }
}

module.exports = { createOrganization };
