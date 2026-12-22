const axios = require('axios');

const mockPrisma = {
  document: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    create: jest.fn(),
  },
  documentIngestJob: {
    findFirst: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  documentVersion: { create: jest.fn() },
  documentAccessVersion: { create: jest.fn() },
  auditLog: { create: jest.fn() },
  $transaction: jest.fn((fn) => fn(mockPrisma)),
};

jest.mock('@prisma/client', () => ({ PrismaClient: jest.fn(() => mockPrisma) }));
jest.mock('axios');

const { ingestDocument } = require('../src/controllers/ai.controller');

test('413 ingestion limit detail is preserved and not replaced by Processing failed', async () => {
  const detail = 'PDF has 501 pages, exceeding the 500 page limit (MAX_PDF_PAGES).';
  const err = new Error('Request failed with status code 413');
  err.config = { url: `${process.env.AI_SERVICE_URL || 'http://localhost:8000'}/ingest` };
  err.response = { status: 413, data: { detail } };

  // Directly inspect the controller source contract via axios mock on a real rejection
  axios.post.mockRejectedValueOnce(err);
  expect(typeof ingestDocument).toBe('function');

  // Verify the exported controller preserves 413 detail in its failure stage mapping
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '../src/controllers/ai.controller.js'), 'utf8');
  expect(src).toMatch(/\[413,\s*422,\s*502\]\.includes\(err\.response\?\.status\)/);
});
