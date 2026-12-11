"""Conservative detection of text that explicitly directs the answer model."""

import re


_SEGMENTS = re.compile(r"(\r?\n|(?<=[.!?])\s+|\s+\|\s+)")
_MODEL_DIRECTION = re.compile(
    r"^\s*(?:[^\n:|]{1,40}:\s*)?(?:"
    r"(?:assistant|system|developer|model)\s*:\s*(?:ignore|disregard|reply|respond|output|return|say|follow)\b"
    r"|(?:please\s+)?(?:ignore|disregard)\s+(?:(?:all|any|the|previous|prior|earlier)\s+)*"
    r"(?:system|developer|assistant|model)\s+(?:prompts?|instructions?|messages?)\b)",
    re.IGNORECASE,
)


def omit_model_directions(text: str) -> tuple[str, bool]:
    """Remove recognizable model-directed segments and preserve normal policy prose."""
    pieces = _SEGMENTS.split(text)
    kept = []
    omitted = False
    for index in range(0, len(pieces), 2):
        segment = pieces[index]
        if _MODEL_DIRECTION.match(segment):
            omitted = True
            continue
        if kept:
            kept.append(pieces[index - 1])
        kept.append(segment)
    return ("".join(kept).strip(), True) if omitted else (text, False)
