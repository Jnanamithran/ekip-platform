from fastapi.testclient import TestClient

import main
from retrieval import metrics


def test_ask_scrape_requires_key_and_does_not_count_cached_scores(monkeypatch):
    service_key = 'test-service-key-for-ask-metrics-123456'
    monkeypatch.setattr(main, 'AI_SERVICE_API_KEY', service_key)
    bounds = (0.1, 1, 10)
    monkeypatch.setattr(metrics, '_ASK_DURATION', {'not_found': metrics.Histogram(bounds)})
    monkeypatch.setattr(metrics, '_TOP_SCORE', metrics.Histogram((-6, 0, 10)))

    async def no_evidence(req, emit, observed):
        observed['top_rerank_score'] = -7.0
        observed['cache_hit'] = req.stream
        return main.AskResponse(answer='NOT_FOUND', sources=[], model='test', has_answer=False)

    monkeypatch.setattr(main, 'answer_request', no_evidence)
    client = TestClient(main.app)
    assert client.get('/metrics').status_code == 401
    headers = {'x-ekip-service-key': service_key}
    body = {'query': 'example', 'token': 'caller', 'request_id': 'test', 'rbac': {
        'org_id': 'org', 'workspace_id': 'workspace', 'department_id': 'dept',
        'role_id': 'reader', 'is_owner': False,
    }}
    assert client.post('/ask', json=body, headers=headers).status_code == 200
    assert client.post('/ask', json={**body, 'stream': True}, headers=headers).status_code == 200
    response = client.get('/metrics', headers=headers)
    assert response.status_code == 200
    assert 'version=0.0.4' in response.headers['content-type']
    assert 'ekip_ai_ask_duration_seconds_count{outcome="not_found"} 2' in response.text
    assert 'ekip_ai_ask_top_rerank_score_bucket{le="-6"} 1' in response.text
    assert 'ekip_ai_ask_top_rerank_score_count 1' in response.text
