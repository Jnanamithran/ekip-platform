"""Conservative validation for user-visible query spelling corrections."""

import re
from difflib import SequenceMatcher


_QUOTED_VALUES = re.compile(r"""(?:"[^"]*"|'[^']*'|`[^`]*`)""")
_NUMERIC_VALUES = re.compile(r"(?<![\w.])-?\d++(?:[.,]\d++)*+(?:%|[A-Za-z]++)?(?![\w.])")
_IDENTIFIERS = re.compile(
    r"\b(?:[A-Za-z_][A-Za-z0-9_]*_[A-Za-z0-9_]+|"
    r"(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9][A-Za-z0-9_-]*|"
    r"[A-Za-z0-9_-]+\.(?:pdf|docx|doc|xlsx|xls|csv|pptx|ppt|txt|md))\b",
    re.IGNORECASE,
)
_CAPITALIZED_WORDS = re.compile(r"\b[A-Z][A-Za-z0-9'-]*\b")
_QUESTION_STARTERS = {
    "can", "could", "do", "does", "did", "how", "i", "is", "list", "please",
    "show", "tell", "what", "when", "where", "which", "who", "why", "would",
}


def _within_two_edits(left: str, right: str) -> bool:
    if abs(len(left) - len(right)) > 2:
        return False
    previous = list(range(len(right) + 1))
    for row, left_char in enumerate(left, start=1):
        current = [row]
        for column, right_char in enumerate(right, start=1):
            current.append(min(
                current[-1] + 1,
                previous[column] + 1,
                previous[column - 1] + (left_char != right_char),
            ))
        if min(current) > 2:
            return False
        previous = current
    return previous[-1] <= 2


def _required_values(text: str) -> list[str]:
    values = _QUOTED_VALUES.findall(text)
    values.extend(_NUMERIC_VALUES.findall(text))
    values.extend(_IDENTIFIERS.findall(text))
    capitalized_words = _CAPITALIZED_WORDS.findall(text)
    if capitalized_words:
        first_word = re.search(r"\b[A-Za-z][A-Za-z0-9'-]*\b", text)
        first = first_word.group(0) if first_word else ""
        values.extend(
            word for word in capitalized_words
            if word.casefold() != "i" and
            (word != first or first.casefold() not in _QUESTION_STARTERS)
        )
    return values


def preserves_query_values(
    original: str,
    candidate: str,
    *,
    protected_values: list[str] | tuple[str, ...] = (),
) -> bool:
    required = _required_values(original)
    required.extend(value for value in protected_values if value and value in original)
    return all(candidate.count(value) >= original.count(value) for value in set(required))


def validate_interpreted_question(
    original: str,
    candidate: object,
    *,
    protected_values: list[str] | tuple[str, ...] = (),
) -> str | None:
    """Accept only a close correction that retains literals and protected identifiers."""
    if not isinstance(candidate, str):
        return None
    corrected = re.sub(r"\s+", " ", candidate).strip()
    source = re.sub(r"\s+", " ", original).strip()
    if not corrected or len(corrected) > 2000 or corrected.casefold() == source.casefold():
        return None
    compact_source = re.sub(r"\s+", "", source).casefold()
    compact_corrected = re.sub(r"\s+", "", corrected).casefold()
    if SequenceMatcher(None, compact_source, compact_corrected).ratio() < 0.9:
        return None
    if compact_source != compact_corrected:
        source_words = re.findall(r"[A-Za-z0-9_]+", source.casefold())
        corrected_words = re.findall(r"[A-Za-z0-9_]+", corrected.casefold())
        if len(source_words) != len(corrected_words) or any(
            left != right and not _within_two_edits(left, right)
            for left, right in zip(source_words, corrected_words)
        ):
            return None

    if not preserves_query_values(source, corrected, protected_values=protected_values):
        return None
    return corrected
