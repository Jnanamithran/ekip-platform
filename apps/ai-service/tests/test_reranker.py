from types import SimpleNamespace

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
    model = SimpleNamespace(predict=lambda pairs: calls.extend(pairs) or [0.9])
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


def test_reranker_uses_context_but_returns_original_chunk(monkeypatch):
    chunk = RetrievedChunk(
        chunk_id="c1", document_id="doc1", filename="policy.pdf", page_num=2,
        text="They are available for 90 days.", context="This section covers temporary accommodation vouchers.",
        score=0.4,
    )
    model = SimpleNamespace(tokenizer=WordTokenizer(), predict=lambda pairs: [1.2])
    monkeypatch.setattr(reranker, "_get_reranker", lambda: model)
    captured = []

    def predict(pairs):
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


def test_reranker_passage_fits_512_tokens_and_trims_context_first():
    chunk = RetrievedChunk(
        chunk_id="c1", document_id="doc1", filename="policy.pdf", page_num=2,
        text="source " * 510, context="metadata " * 20, score=0.4,
    )

    passage = reranker._passage_text(chunk, WordTokenizer())

    assert len(passage.split()) == 512
    assert passage.startswith("metadata metadata")
