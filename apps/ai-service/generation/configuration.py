"""Describe the standard document answer configuration by model revision."""
import hashlib
import json
import os

from embeddings.embedder import MODEL_NAME
from reranking.reranker import _MODEL_NAME
from .generator import DEFAULT_MODEL, FALLBACK_MODEL, MAX_TOKENS, SYSTEM_PROMPT, TEMPERATURE


def model_tag(name):
    return name if ":" in name.rsplit("/", 1)[-1] else name + ":latest"


def approved_models():
    configured = os.getenv("LLM_APPROVED_MODELS", "").split(",")
    return {model_tag(name.strip()) for name in [DEFAULT_MODEL, FALLBACK_MODEL, *configured] if name.strip()}


def model_configuration(name, revision):
    return {
        "model": model_tag(name),
        "model_digest": revision,
        "embedding": MODEL_NAME,
        "reranker": _MODEL_NAME,
        "system_prompt_sha256": hashlib.sha256(SYSTEM_PROMPT.encode()).hexdigest(),
        "num_ctx": 4096,
        "num_predict": MAX_TOKENS,
        "temperature": TEMPERATURE,
        "thinking": False,
    }


def configuration_key(configuration):
    return hashlib.sha256(json.dumps(configuration, sort_keys=True).encode()).hexdigest()
