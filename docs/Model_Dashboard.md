# Model dashboard

Use **Admin Console → Models** to review configured providers and approved
models. A workspace administrator can test and discover provider models; the
local Ollama controls can also pull an exact model tag and report download
progress. The configured default and fallback models are approved by the AI
service. To approve additional built-in Ollama tags, set
`LLM_APPROVED_MODELS` to a comma-separated list and restart the AI service.

Selecting a model for document Ask does not change the SQL or visual
generation models; those have separate settings. External provider selection
may send the question and permitted evidence to that provider, subject to
workspace policy.

## Compare a model against the evaluation fixture

Generate a live evaluation report in the AI service's Python environment:

```powershell
python evaluate.py --mode live --variants hybrid-rerank --output local-model-eval.json
```

Set `LLM_MODEL` to the model being measured and keep the encoder, reranker,
prompt version, corpus, and hardware recorded with the report. Import the
metrics JSON in the dashboard to compare it with the installed runtime
configuration. Imported fixture metrics are shown separately from observed
request latency.

Mean latency describes live, uncached standard document Ask requests for the
installed model digest and runtime configuration over the last 30 days. It
is an observation for this deployment, not a quality or latency guarantee.
