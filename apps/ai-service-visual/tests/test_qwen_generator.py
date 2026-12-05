from unittest.mock import Mock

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
        filenames=["report.pdf", "appendix.pdf", "report.pdf"],
        page_nums=[3, 3, 8],
    )

    messages = processor.apply_chat_template.call_args.args[0]
    assert messages[1] == {
        "role": "user",
        "content": [
            {"type": "text", "text": "\nPage 3 of report.pdf\n"},
            {"type": "image", "image": images[0]},
            {"type": "text", "text": "\nPage 3 of appendix.pdf\n"},
            {"type": "image", "image": images[1]},
            {"type": "text", "text": "\nPage 8 of report.pdf\n"},
            {"type": "image", "image": images[2]},
            {
                "type": "text",
                "text": (
                    "\nQuestion: What happened to revenue?\n"
                    'Respond with JSON containing "answer" and "pages_used". '
                    'For a supported answer, include the filename and page number in "pages_used".'
                ),
            },
        ],
    }
    processor.assert_called_once_with(
        text=["rendered prompt"], images=images, return_tensors="pt", padding=True
    )
