FROM python:3.11-slim

WORKDIR /app
COPY requirements.txt .
# sentence-transformers and easyocr pull torch transitively. This service runs
# on CPU only (CI installs torch from the PyTorch CPU index), so pre-install the
# CPU wheel from the PyTorch CPU index to avoid pulling the multi-GB CUDA wheel
# from the default PyPI index into an image layer.
RUN pip install --no-cache-dir --default-timeout=300 --retries 5 \
    --index-url https://download.pytorch.org/whl/cpu \
    torch torchvision
RUN pip install --no-cache-dir --default-timeout=300 --retries 5 -r requirements.txt

COPY main.py contextualization.py ./
COPY chunking ./chunking
COPY citations ./citations
COPY data_sources ./data_sources
COPY embeddings ./embeddings
COPY generation ./generation
COPY ingestion ./ingestion
COPY reranking ./reranking
COPY retrieval ./retrieval

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
