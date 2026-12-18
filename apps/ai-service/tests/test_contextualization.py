from chunking.schema import Chunk
from contextualization import contextualize_chunks


class WhitespaceTokenizer:
    def encode(self, text, add_special_tokens=False):
        return text.split()

    def decode(self, tokens):
        return " ".join(tokens)


class ContextClient:
    def __init__(self):
        self.calls = []

    def chat(self, **kwargs):
        self.calls.append(kwargs)
        return {
            "message": {"content": "This section explains account access."},
            "prompt_eval_count": 90,
            "eval_count": 8,
        }


def make_chunk(index, text):
    return Chunk(
        chunk_id=f"c{index}", document_id="doc", filename="handbook.pdf",
        file_type="pdf", page_num=1, chunk_index=index, text=text,
    )


def test_context_generation_uses_neighbors_and_reports_cost():
    chunks = [make_chunk(0, "Roles define access."), make_chunk(1, "Owners manage roles.")]
    client = ContextClient()

    cost = contextualize_chunks(chunks, client=client, tokenizer=WhitespaceTokenizer())

    assert [chunk.context for chunk in chunks] == [
        "This section explains account access", "This section explains account access",
    ]
    assert "Roles define access." in client.calls[1]["messages"][1]["content"]
    assert cost.chunks == 2
    assert cost.input_tokens == 180
    assert cost.output_tokens == 16


def test_context_is_trimmed_to_fit_reranker_budget():
    chunk = make_chunk(0, " ".join(f"word{i}" for i in range(512)))
    cost = contextualize_chunks([chunk], client=ContextClient(), tokenizer=WhitespaceTokenizer())

    assert chunk.context == ""
    assert cost.chunks == 1
