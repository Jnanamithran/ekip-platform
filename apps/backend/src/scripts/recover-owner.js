/**
 * Owner recovery CLI.
 * Resets the organization owner's password, unlocks the account, and clears
 * any failed login attempts so an operator with shell access can regain entry.
 *
 * Usage:
 *   OWNER_RECOVERY_PASSWORD="NewStrongPassword!123" node src/scripts/recover-owner.js
 */
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { validatePassword } = require('../utils/passwordPolicy');

async function main() {
  const newPassword = process.env.OWNER_RECOVERY_PASSWORD;
  if (!newPassword) {
    console.error('Set OWNER_RECOVERY_PASSWORD in the environment before running this script.');
    process.exit(1);
  }
  const errors = validatePassword(newPassword);
  if (errors.length) {
    console.error(`Invalid password: ${errors.join(' ')}`);
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const org = await prisma.organization.findFirst({
      select: { id: true, name: true, owner_user_id: true },
    });
    if (!org || !org.owner_user_id) {
      console.error('No organization owner found.');
      process.exit(1);
    }

    const password_hash = await bcrypt.hash(newPassword, 10);
    const updated = await prisma.user.update({
      where: { id: org.owner_user_id },
      data: {
        password_hash,
        active: true,
        failed_login_attempts: 0,
        locked_until: null,
      },
      select: { id: true, email: true },
    });

    console.log(`Recovered owner account for organization "${org.name}": ${updated.email} (${updated.id})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Owner recovery failed:', err.message);
  process.exit(1);
});
