# Text-to-SQL model benchmark

## Results

Measured December 7, 2026 on an NVIDIA GeForce RTX 3050 6 GB Laptop GPU with Ollama 0.31.1 and PostgreSQL 18.6. All three Q4_K_M models ran one at a time with full GPU offload and a 2,048-token context.

| Model | Correct | Median warm latency | p95 warm latency | Decode tokens/s | Model VRAM |
| --- | ---: | ---: | ---: | ---: | ---: |
| `qwen2.5-coder:3b` | 19/30 (63.3%) | 1.68 s | 3.68 s | 43.15 | 1.94 GiB |
| `qwen2.5-coder:7b` | 17/30 (56.7%) | 2.60 s | 5.28 s | 25.45 | 4.31 GiB |
| `llama3.2:3b` | 16/30 (53.3%) | 2.26 s | 4.69 s | 43.26 | 2.16 GiB |

**Use `qwen2.5-coder:3b` for the text-to-SQL path on a 6 GB GPU.** It answered the most questions correctly, had the lowest median and p95 latency, and used the least VRAM. Its median latency was 35% lower than the 7B model’s.

The 19/30 score reflects one attempt on a four-table synthetic schema. Several Qwen 7B queries returned empty results after using a capitalized status literal with lowercase fixture values.

## Method

- The 30 questions cover filters, joins, aggregations, dates, subqueries, and ranking. Each category has five questions. The runner uses the existing PostgreSQL introspection query and schema formatter to build a shared zero-shot prompt.
- Each model gets one attempt per question. Accuracy requires the generated query to return the reference result on both synthetic PostgreSQL fixtures. The comparison checks column count and position, exact cell values, and duplicate rows. Row order matters when the question specifies it. A single SQL code fence is accepted. Empty, truncated, non-query, and failing responses receive no credit.
- Requests run sequentially at temperature 0 with seed 42, a 2,048-token context, and up to 512 generated tokens. Each model receives one warm-up request before timing. Ollama can reuse the common schema prefix. Median and nearest-rank p95 cover local Ollama request time. The harness runs PostgreSQL scoring afterward. Decode throughput is total generated tokens divided by total decode time.
- The runner checks for full GPU offload at the configured context after warm-up and after the last question. Reported model VRAM comes from Ollama's `size_vram` and includes the inference allocation. The raw results also record device-wide memory before warm-up and after the last question.

## Reproduce

Use Python 3.11 or later, Ollama, and an NVIDIA GPU with `nvidia-smi` available. Run Ollama with one parallel request and one loaded model at a time. Pull `llama3.2:3b`, `qwen2.5-coder:3b`, and `qwen2.5-coder:7b`.

Point libpq's `PGHOST`, `PGPORT`, `PGDATABASE`, and `PGUSER` environment variables at a disposable PostgreSQL database. Use a database owner with permission to create roles and authenticate as the temporary scoring role with a password. The runner creates two fixture schemas and a temporary SELECT-only role, executes generated queries in single-statement, read-only transactions with a two-second timeout, and removes the fixtures and role on exit.

Run from the repository root in an activated Python virtual environment.

```sh
python -m pip install 'psycopg[binary]==3.3.9' 'ollama==0.3.3' 'pydantic>=2,<3'
python apps/ai-service/benchmarks/text_to_sql/run.py --check-fixtures
python apps/ai-service/benchmarks/text_to_sql/run.py --output ./sql-benchmark-results qwen2.5-coder:7b qwen2.5-coder:3b llama3.2:3b
```

Pass `--ollama` to select a different local Ollama URL. The [questions and reference queries](questions.tsv), [base fixture](fixtures.sql), [fixture variation](variant.sql), and [per-question results](results/) are included here.
