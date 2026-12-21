const {
  generateSecret,
  generateTotp,
  verifyTotp,
  buildOtpAuthUri,
} = require('../src/utils/totp');

describe('totp utility', () => {
  test('generates a valid base32 secret and otpauth URI', () => {
    const secret = generateSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(secret.length).toBeGreaterThanOrEqual(32);

    const uri = buildOtpAuthUri({ secret, email: 'admin@example.com', issuer: 'EKIP' });
    expect(uri).toContain('otpauth://totp/EKIP:admin%40example.com?');
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('digits=6');
  });

  test('verifies current and +/-1 window codes and rejects wrong codes', () => {
    const secret = generateSecret();
    const now = 1_700_000_000_000;
    const current = generateTotp(secret, { timestamp: now });
    const prev = generateTotp(secret, { timestamp: now - 30_000 });
    const next = generateTotp(secret, { timestamp: now + 30_000 });
    const stale = generateTotp(secret, { timestamp: now - 90_000 });

    expect(verifyTotp(secret, current, { timestamp: now })).toBe(true);
    expect(verifyTotp(secret, prev, { timestamp: now })).toBe(true);
    expect(verifyTotp(secret, next, { timestamp: now })).toBe(true);
    expect(verifyTotp(secret, stale, { timestamp: now })).toBe(false);
    expect(verifyTotp(secret, '000000' === current ? '111111' : '000000', { timestamp: now })).toBe(false);
    expect(verifyTotp(secret, 'abc', { timestamp: now })).toBe(false);
  });
});
