"""HTTP adapters for the workspace model registry."""
import ipaddress
import json
import os
import re
import socket
from typing import Literal
from urllib.parse import urlsplit

import httpx
from pydantic import BaseModel, Field, SecretStr

CLOUD = {
    "OPENAI": "https://api.openai.com/v1",
    "GEMINI": "https://generativelanguage.googleapis.com/v1beta/openai",
    "ANTHROPIC": "https://api.anthropic.com/v1",
}
LOCAL = {
    "http://ollama:11434", "http://llm-queue:11435", "http://localhost:11434",
    "http://127.0.0.1:11434", "http://host.docker.internal:11434",
}


class ModelProviderUnavailable(RuntimeError):
    pass


class Provider(BaseModel):
    type: Literal["OLLAMA", "OPENAI_COMPATIBLE", "OPENAI", "GEMINI", "ANTHROPIC"]
    base_url: str = Field(max_length=400)
    api_key: SecretStr | None = None
    external: bool
    model_id: str = Field(default="", max_length=180, pattern=r"^[\w.:/-]*$")
    context_window: int = Field(default=4096, ge=1024, le=2000000)


def _validate(provider):
    try:
        url = urlsplit(provider.base_url)
        origin = f"{url.scheme}://{url.netloc}"
        local = LOCAL | set(os.getenv("EKIP_LOCAL_MODEL_ORIGINS", "").split(","))
        external = set(os.getenv("EKIP_EXTERNAL_MODEL_ORIGINS", "").split(","))
        legacy = provider.type == "OLLAMA"
        if provider.type in CLOUD:
            permitted = provider.external and provider.base_url == CLOUD[provider.type]
        else:
            permitted = url.path == ("" if legacy else "/v1") and (
                (not provider.external and origin in local)
                or (provider.external and url.scheme == "https" and origin in external and origin not in local)
            )
        if not permitted or url.username or url.password or url.query or url.fragment or not url.hostname:
            raise ValueError("origin")
        if provider.external and os.getenv("EKIP_OFFLINE", "").lower() in ("1", "true", "yes"):
            raise ValueError("offline")
        for record in socket.getaddrinfo(url.hostname, url.port or (443 if url.scheme == "https" else 80),
                                         type=socket.SOCK_STREAM):
            address = ipaddress.ip_address(record[4][0])
            address = address.ipv4_mapped or address if isinstance(address, ipaddress.IPv6Address) else address
            if address.is_link_local or address.is_unspecified or address.is_multicast or (
                    provider.external and not address.is_global) or str(address) == "100.100.100.200":
                raise ValueError("address")
    except (OSError, ValueError) as error:
        raise ModelProviderUnavailable("The selected provider is outside the deployment network policy.") from error


def _client(provider, read_timeout=90):
    _validate(provider)
    key = provider.api_key.get_secret_value() if provider.api_key else ""
    headers = {}
    if provider.type == "ANTHROPIC":
        headers = {"anthropic-version": "2023-06-01", "x-api-key": key}
    elif key:
        headers = {"Authorization": "Bearer " + key}
    return httpx.Client(base_url=provider.base_url + "/", headers=headers, follow_redirects=False,
                        trust_env=False, timeout=httpx.Timeout(read_timeout, connect=8))


def probe(provider, pull=None):
    try:
        with _client(provider, 540 if pull else 10) as http:
            if pull:
                if provider.type != "OLLAMA" or provider.external or not re.fullmatch(r"[\w.:/-]{1,180}", pull):
                    raise ModelProviderUnavailable("Only an approved local Ollama endpoint can pull a model.")
                http.post("api/pull", json={"model": pull, "stream": False}).raise_for_status()
            response = http.get("api/tags" if provider.type == "OLLAMA" else "models")
            response.raise_for_status()
            data = response.json()
            models = data.get("models", []) if provider.type == "OLLAMA" else data.get("data", [])
            return [row.get("name" if provider.type == "OLLAMA" else "id") for row in models[:100]
                    if isinstance(row, dict) and row.get("name" if provider.type == "OLLAMA" else "id")]
    except (httpx.HTTPError, ValueError, TypeError) as error:
        raise ModelProviderUnavailable("Provider inventory or model pull failed.") from error


def _frames(response, provider_type):
    for line in response.iter_lines():
        if provider_type != "OLLAMA":
            if not line.startswith("data:"):
                continue
            line = line[5:].strip()
        if not line or line == "[DONE]":
            continue
        event = json.loads(line)
        if event.get("error") or event.get("type") == "error":
            raise ModelProviderUnavailable("The model provider returned an error.")
        if provider_type == "OLLAMA":
            yield event
        else:
            if provider_type == "ANTHROPIC":
                delta = event.get("delta", {})
                token = delta.get("text", "") if delta.get("type") == "text_delta" else ""
            else:
                choices = event.get("choices") or []
                token = choices[0].get("delta", {}).get("content", "") if choices else ""
            if token:
                yield {"message": {"content": token}}


def chat(provider, messages, thinking, stream_handler=None):
    is_ollama = provider.type == "OLLAMA"
    is_anthropic = provider.type == "ANTHROPIC"
    payload = {"model": provider.model_id, "messages": messages, "stream": True}
    if is_ollama:
        payload.update(keep_alive="30m", options={"num_ctx": provider.context_window, "num_predict": 4096})
        if thinking or provider.model_id.startswith("qwen3"):
            payload["think"] = thinking
    elif is_anthropic:
        payload["system"] = "\n\n".join(message["content"] for message in messages if message["role"] == "system")
        payload["messages"] = [message for message in messages if message["role"] != "system"]
        payload["max_tokens"] = 512
    else:
        payload["max_completion_tokens" if provider.type == "OPENAI" else "max_tokens"] = 512
    endpoint = "api/chat" if is_ollama else "messages" if is_anthropic else "chat/completions"
    try:
        with _client(provider) as http, http.stream("POST", endpoint, json=payload) as response:
            response.raise_for_status()
            frames = _frames(response, provider.type)
            if stream_handler:
                return stream_handler(frames)
            answer = "".join(frame.get("message", {}).get("content", "") for frame in frames)
            return {"message": {"content": answer}}
    except (httpx.HTTPError, ValueError, TypeError) as error:
        raise ModelProviderUnavailable("The selected model provider did not complete the request.") from error
