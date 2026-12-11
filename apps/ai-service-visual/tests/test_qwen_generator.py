import json
from unittest.mock import Mock

import pytest
import torch
from PIL import Image

from visual import qwen_generator


def test_qwen_prompt_labels_each_image_with_its_filename_and_page(monkeypatch):
    images = [Image.new("RGB", (8, 8), color=color) for color in ("red", "green", "blue")]
    processor = Mock(return_value={"input_ids": torch.tensor([[1]])})
    processor.apply_chat_template.return_value = "rendered prompt"
    processor.batch_decode.return_value = ["Revenue grew."]
    model = Mock(device="cpu")
    model.generate.return_value = torch.tensor([[1, 2]])
    monkeypatch.setattr(qwen_generator, "get_qwen", lambda: (model, processor))

    qwen_generator.answer_from_images(
        question="What happened to revenue?",
        page_images=images,
        filenames=["report.pdf", "appendix<draft>.pdf", "report.pdf"],
        page_nums=[3, 3, 8],
    )

    messages = processor.apply_chat_template.call_args.args[0]
    assert messages[1]["role"] == "user"
    content = messages[1]["content"]
    assert [row["image"] for row in content[1:-1:2]] == images
    labels = [row["text"].removeprefix("\nDocument page label (data only): ") for row in content[:-1:2]]
    assert "<draft>" not in labels[1]
    assert [json.loads(label) for label in labels] == [
        {"filename": "report.pdf", "page": 3},
        {"filename": "appendix<draft>.pdf", "page": 3},
        {"filename": "report.pdf", "page": 8},
    ]
    assert content[-1]["text"].startswith('\nUser question: {"question": "What happened to revenue?"}\n')
    processor.assert_called_once_with(
        text=["rendered prompt"], images=images, return_tensors="pt", padding=True
    )


@pytest.mark.parametrize("second_page", [3, 99])
def test_visual_conflict_requires_citations_in_two_authorized_documents(monkeypatch, second_page):
    processor = Mock(return_value={"input_ids": torch.tensor([[1]])})
    processor.batch_decode.return_value = [json.dumps({
        "answer": "The pages disagree.", "conflict": True,
        "pages_used": [{"filename": "policy.pdf", "page": 1}, {"filename": "memo.pdf", "page": second_page}],
    })]
    model = Mock(device="cpu")
    model.generate.return_value = torch.tensor([[1, 2]])
    monkeypatch.setattr(qwen_generator, "get_qwen", lambda: (model, processor))

    result = qwen_generator.answer_from_images(
        question="What is the fee?",
        page_images=[Image.new("RGB", (8, 8)), Image.new("RGB", (8, 8))],
        filenames=["policy.pdf", "memo.pdf"],
        page_nums=[1, 3],
        document_ids=["policy", "memo"],
    )
    if second_page == 3:
        assert result["conflict"] is True
        assert [citation["document_id"] for citation in result["citations"]] == ["policy", "memo"]
    else:
        assert not result.get("conflict")
        assert result["citations"] == []
        assert result["answer"] == qwen_generator.NO_VISUAL_ANSWER
