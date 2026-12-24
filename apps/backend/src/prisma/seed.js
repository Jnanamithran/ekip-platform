// Creates a demo organization with an immutable Owner account.
// Run once with: node src/prisma/seed.js
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const { bootstrapOrganization } = require('../services/organizationBootstrap');
const { validatePassword } = require('../utils/passwordPolicy');
const { logInternalError } = require('../utils/logging');

const prisma = new PrismaClient();

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;

  if (!email || !password) {
    console.error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in .env first.');
    process.exitCode = 1;
    return;
  }
  const passwordErrors = validatePassword(password);
  if (passwordErrors.length) {
    console.error('SEED_ADMIN_PASSWORD does not meet the required password policy.');
    process.exitCode = 1;
    return;
  }

  // Don't create duplicates if the script is run twice
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log('Seed user already exists, nothing to do.');
    return;
  }

  const { org } = await bootstrapOrganization(prisma, {
    organizationName: 'Demo Organization',
    workspaceName: 'Demo Workspace',
    departmentName: 'Demo Department',
    email,
    passwordHash: await bcrypt.hash(password, 10),
  });

  console.log('Seeded organization:', org.id);
}

main()
  .catch((error) => {
    logInternalError('Demo organization seed failed', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
