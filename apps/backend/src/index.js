const app = require('./app');
const { nextDocumentIngestion, nextDocumentIndexOperation } = require('./controllers/ai.controller');
const { startDocumentWorker } = require('./services/documentIngestQueue');

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  startDocumentWorker(nextDocumentIngestion);
  startDocumentWorker(nextDocumentIndexOperation, 'document-index');
});

