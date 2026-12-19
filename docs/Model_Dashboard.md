# Document Ask model management

Workspace administrators can select an installed model in Admin Console >
Models. The configured default and fallback are approved. List any additional
approved tags in the `LLM_APPROVED_MODELS` environment variable,
separated by commas, and restart the AI service to apply that list. The
dashboard does not install or delete weights.

Mean latency covers live, uncached standard document Ask requests for the
installed model digest and runtime configuration in the last 30 days. Chat
model selection affects document Ask. SQL and visual generation keep their
existing model settings.

Generate a live EKIP comparison using the benchmark harness and choose the
resulting metrics JSON in the dashboard.

    python evaluate.py --mode live --variants hybrid-rerank --output local-model-eval.json

Start the evaluation with `LLM_MODEL` set to the model being measured and
agreeing encoder, reranker and prompt versions. The import uses the exact
runtime fingerprint in the generated file, compares it with the installed
model configuration, and displays the fixture fingerprint beside the scores.
The dashboard labels imported metrics separately from observed request latency.
