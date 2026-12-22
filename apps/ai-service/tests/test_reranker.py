from types import SimpleNamespace

import pytest

from reranking import reranker
from retrieval.schema import RetrievedChunk


def test_reranker_scores_child_and_preserves_parent_metadata(monkeypatch):
    chunk = RetrievedChunk(
        chunk_id="child-1", document_id="doc-1", filename="guide.pdf", page_num=2,
        text="They expire after 45 days.", parent_id="parent-1",
        parent_text="Travel vouchers are issued for approved work trips. They expire after 45 days.",
        section_title="Travel voucher policy", structure_type="text", score=0.4,
    )
    calls = []
    model = SimpleNamespace(tokenizer=WordTokenizer(), predict=lambda pairs, **_: calls.extend(pairs) or [0.9])
    monkeypatch.setattr(reranker, "_get_reranker", lambda: model)

    result = reranker.rerank("When do vouchers expire?", [chunk], top_n=1)[0]

    assert calls == [("When do vouchers expire?", chunk.text)]
    assert result.text == chunk.text
    assert result.parent_id == chunk.parent_id
    assert result.parent_text == chunk.parent_text


class WordTokenizer:
    def encode(self, text, add_special_tokens=False):
        return text.split()

    def decode(self, tokens):
        return " ".join(tokens)

    def num_special_tokens_to_add(self, pair=False):
        return 3 if pair else 2


def test_reranker_uses_context_but_returns_original_chunk(monkeypatch):
    chunk = RetrievedChunk(
        chunk_id="c1", document_id="doc1", filename="policy.pdf", page_num=2,
        text="They are available for 90 days.", context="This section covers temporary accommodation vouchers.",
        score=0.4,
    )
    model = SimpleNamespace(tokenizer=WordTokenizer())
    monkeypatch.setattr(reranker, "_get_reranker", lambda: model)
    captured = []

    def predict(pairs, **_):
        captured.extend(pairs)
        return [1.2]

    model.predict = predict
    result = reranker.rerank("How long are vouchers available?", [chunk])

    assert captured == [(
        "How long are vouchers available?",
        "This section covers temporary accommodation vouchers.\nThey are available for 90 days.",
    )]
    assert result[0].text == chunk.text
    assert result[0].context == chunk.context


def test_reranker_accounts_for_query_and_trims_metadata_before_source(monkeypatch):
    chunk = RetrievedChunk(
        chunk_id="c1", document_id="doc1", filename="policy.pdf", page_num=2,
        text="source " * 500, context="metadata " * 20, score=0.4,
    )
    captured = []
    model = SimpleNamespace(tokenizer=WordTokenizer(), predict=lambda pairs, **_: captured.extend(pairs) or [1.2])
    monkeypatch.setattr(reranker, "_get_reranker", lambda: model)
    result = reranker.rerank("query " * 15, [chunk])

    query, passage = captured[0]
    assert len(query.split()) + len(passage.split()) + 3 == 512
    assert all(word == "source" for word in passage.split())
    assert result[0].text == chunk.text


def test_custom_reranker_requires_model_specific_thresholds(monkeypatch):
    monkeypatch.delenv("RERANKER_REWRITE_SCORE", raising=False)
    monkeypatch.delenv("RERANKER_MIN_SCORE", raising=False)
    with pytest.raises(ValueError, match="custom RERANKER_MODEL"):
        reranker.reranker_thresholds("another-model")

    monkeypatch.setenv("RERANKER_REWRITE_SCORE", "0.5")
    monkeypatch.setenv("RERANKER_MIN_SCORE", "-0.5")
    assert reranker.reranker_thresholds("another-model") == (0.5, -0.5)
