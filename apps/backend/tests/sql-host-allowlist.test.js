const { isSqlSourceHostAllowed } = require('../src/utils/sqlSourceConnection');

const originalEnv = process.env.SQL_SOURCE_ALLOWED_HOSTS;
afterEach(() => {
  if (originalEnv === undefined) {
    delete process.env.SQL_SOURCE_ALLOWED_HOSTS;
  } else {
    process.env.SQL_SOURCE_ALLOWED_HOSTS = originalEnv;
  }
});

test('isSqlSourceHostAllowed blocks every host when unset or empty', () => {
  delete process.env.SQL_SOURCE_ALLOWED_HOSTS;
  expect(isSqlSourceHostAllowed('localhost')).toBe(false);
  expect(isSqlSourceHostAllowed('db.example.org')).toBe(false);

  process.env.SQL_SOURCE_ALLOWED_HOSTS = '';
  expect(isSqlSourceHostAllowed('localhost')).toBe(false);

  process.env.SQL_SOURCE_ALLOWED_HOSTS = ' ,  , ';
  expect(isSqlSourceHostAllowed('localhost')).toBe(false);
});

test('isSqlSourceHostAllowed allows only listed hosts (case-insensitive)', () => {
  process.env.SQL_SOURCE_ALLOWED_HOSTS = 'DB.Example.org, reports.internal';
  expect(isSqlSourceHostAllowed('db.example.org')).toBe(true);
  expect(isSqlSourceHostAllowed('REPORTS.INTERNAL')).toBe(true);
  expect(isSqlSourceHostAllowed('other.example.org')).toBe(false);
});
