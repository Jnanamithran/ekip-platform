const app = require('./app');
const { nextDocumentIngestion, nextDocumentIndexOperation } = require('./controllers/ai.controller');
const { startDocumentWorker } = require('./services/documentIngestQueue');
const { startRetrievalTraceRetention } = require('./services/retrievalTraceRetention');
const { startConnectorWorker } = require('./services/connectorSync');

const PORT = process.env.PORT || 5000;
const requestedIngestWorkers = Number.parseInt(process.env.DOCUMENT_INGEST_WORKERS || '2', 10);
const ingestWorkerCount = Number.isInteger(requestedIngestWorkers) && requestedIngestWorkers > 0
  ? Math.min(requestedIngestWorkers, 4)
  : 2;

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  for (let worker = 1; worker <= ingestWorkerCount; worker += 1) {
    startDocumentWorker(nextDocumentIngestion, `document-ingest-${worker}`);
  }
  startDocumentWorker(nextDocumentIndexOperation, 'document-index');
  startRetrievalTraceRetention();
  startConnectorWorker();
});

