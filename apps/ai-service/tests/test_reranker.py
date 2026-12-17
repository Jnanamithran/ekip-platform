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
