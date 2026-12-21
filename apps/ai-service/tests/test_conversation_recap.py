import json

from fastapi.testclient import TestClient

import main
from generation import generator


def test_recap_synthesizes_the_transcript_with_the_local_model(monkeypatch):
    key = "recap-test-service-key" * 2
    monkeypatch.setattr(main, "AI_SERVICE_API_KEY", key)
    calls = []

    def chat(model, **kwargs):
        calls.append((model, kwargs))
        return {"message": {"content": "We reviewed the leave policy and confirmed the new annual allowance."}}, model

    monkeypatch.setattr(generator, "_chat_with_fallback", chat)
    conversation = [{"role": "user", "text": "What changed in the leave policy?"},
                    {"role": "assistant", "text": "Annual leave increased to 24 days."}]
    with TestClient(main.app) as client:
        assert client.post("/conversation/recap", json={"messages": conversation}).status_code == 401
        response = client.post("/conversation/recap", headers={"x-ekip-service-key": key}, json={
            "messages": conversation, "previous": "Earlier, we checked which documents were available.",
        })
    assert response.status_code == 200
    assert response.json()["answer"] == "We reviewed the leave policy and confirmed the new annual allowance."
    [(model, request)] = calls
    assert model == generator.DEFAULT_MODEL
    assert request["think"] is False
    assert "at most 55 words" in request["messages"][0]["content"]
    assert json.loads(request["messages"][1]["content"]) == {
        "earlier_summary": "Earlier, we checked which documents were available.",
        "transcript": conversation,
    }
