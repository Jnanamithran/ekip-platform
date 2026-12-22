"""Resolve source tags, sentence overlap, and fallback citations for generated answers."""

import re
from typing import List, Dict
from dataclasses import dataclass, field

from citations.facts import literal_facts
from generation.generator import GenerationResult
from ingestion.sanitization import omit_model_directions


# ── Output schema ─────────────────────────────────────────────────────────────

@dataclass
class Citation:
    """
    A single source citation extracted from the LLM answer.

    source_num   — the [SOURCE N] number as it appears in the answer.
    filename     — the document file this chunk came from.
    page_num     — the page number within that document.
    chunk_text   — the full text of the source chunk (for UI preview).
    chunk_id     — the Qdrant point ID (for deep linking later).
    document_id  — the document UUID (for backend document lookup).
    """
    source_num:  int
    filename:    str
    page_num:    int
    chunk_text:  str
    chunk_id:    str
    document_id: str
    sheet_name: str | None = None
    cell_range: str | None = None
    coordinates: list[float] | None = None
    word_coordinates: list[list[float]] | None = None


@dataclass
class CitedAnswer:
    """
    The complete output of the citation pipeline.
    This is what the FastAPI endpoint will return to the frontend.

    answer      — the LLM's answer with [SOURCE N] markers intact.
    citations   — list of Citation objects, one per unique source referenced.
    model       — which Ollama model generated the answer.
    query       — the original user question (for logging/debugging).
    has_answer  — False if the model said it couldn't find an answer.
    """
    answer:     str
    citations:  List[Citation]
    model:      str
    query:      str
    has_answer: bool
    conflict: bool = False
    unsupported_sentences: List[str] = field(default_factory=list)


# ── Regex pattern ─────────────────────────────────────────────────────────────

# Matches [SOURCE 1], [SOURCE 2], [SOURCE 1, SOURCE 2], [SOURCE 1, 2] etc.
# Handles all common formats the LLM might produce despite prompt instructions.
_SOURCE_PATTERN = re.compile(
    r'\[SOURCE\s+(\d+(?:[,\-]\s*(?:SOURCE\s+)?\d+)*)(?:\s*\|[^\]]*)?\]',
    re.IGNORECASE,
)
_SOURCE_TAG_PATTERN = re.compile(r"\[S(\d+)\]", re.IGNORECASE)
_CITATION_PATTERNS = (_SOURCE_PATTERN, _SOURCE_TAG_PATTERN)
_TRAILING_TAGS = re.compile(rf'(?:[ \t]*(?:{_SOURCE_PATTERN.pattern}|{_SOURCE_TAG_PATTERN.pattern}))*', re.I)
_SENTENCE_END = re.compile(r'[.!?](?:[”"\')]+)?(?=\s|$)')
_MONTH_ABBREVIATION = re.compile(r'\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.$', re.I)
_LIST_MARKER = re.compile(r'^\s{0,3}(?:\d{1,3}[.)]|[-*+])\s+')


def _parse_source_numbers(match_text: str) -> List[int]:
    """Extract all source numbers from a [SOURCE N] match string."""
    numbers = []
    # Handle ranges like "1-5" → [1, 2, 3, 4, 5]
    parts = re.split(r',', match_text)
    for part in parts:
        part = part.strip()
        range_match = re.match(r'(\d+)\s*[-–]\s*(\d+)', part)
        if range_match:
            start, end = int(range_match.group(1)), int(range_match.group(2))
            numbers.extend(range(start, min(end, start + 99) + 1))
        else:
            digits = re.findall(r'\d+', part)
            numbers.extend(int(d) for d in digits)
    return numbers


def _source_numbers(text: str) -> list[int]:
    return [
        number
        for pattern in _CITATION_PATTERNS
        for match in pattern.finditer(text)
        for number in ([int(match[1])] if pattern is _SOURCE_TAG_PATTERN else _parse_source_numbers(match[1]))
    ]


def _without_source_tags(text: str) -> str:
    for pattern in _CITATION_PATTERNS:
        text = pattern.sub('', text)
    return text


def _sentences(answer: str):
    """Keep source tags immediately after sentence punctuation with their claim."""
    for line in answer.splitlines():
        line = _LIST_MARKER.sub('', line)
        masked = line
        for pattern in _CITATION_PATTERNS:
            masked = pattern.sub(lambda match: ' ' * len(match[0]), masked)
        start = 0
        for match in _SENTENCE_END.finditer(masked):
            end = match.end()
            if _MONTH_ABBREVIATION.search(line[:end]) and re.match(r'\s+\d', line[end:]):
                continue
            end = _TRAILING_TAGS.match(line, end).end()
            yield line[start:end]
            start = end
        if line[start:].strip():
            yield line[start:]


def _quote_coordinates(quote: str | None, chunk_text: str, word_boxes: list[list[float]] | None):
    if not quote or not word_boxes:
        return None
    chunk_words = chunk_text.split()
    quote_words = quote.split()
    if len(chunk_words) != len(word_boxes) or not quote_words:
        return None

    def normalize(word: str) -> str:
        return re.sub(r"^[\W_]+|[\W_]+$", "", word.casefold())
    target = [normalize(word) for word in quote_words]
    source = [normalize(word) for word in chunk_words]
    width = len(target)
    for start in range(len(source) - width + 1):
        if source[start : start + width] != target:
            continue
        boxes = word_boxes[start : start + width]
        return [min(box[0] for box in boxes), min(box[1] for box in boxes),
                max(box[2] for box in boxes), max(box[3] for box in boxes)]
    return None


# ── Public API ────────────────────────────────────────────────────────────────

def extract_citations(result: GenerationResult, query: str) -> CitedAnswer:
    """
    Parse [SOURCE N] references from the LLM answer and map them back
    to the context chunks that were passed to the model.

    Args:
        result:  GenerationResult from Step 8 — contains the answer,
                 the context chunks, and the model name.
        query:   The original user question (passed through for logging).

    Returns:
        CitedAnswer with the answer text and a list of Citation objects
        for every unique source the model referenced.
        If the model referenced a source number that doesn't exist in
        context_chunks (e.g. hallucinated [SOURCE 9] when only 3 chunks
        were passed), that reference is silently skipped — this is a
        safety measure, not an error.
    """
    answer = result.answer
    chunks = result.context_chunks

    # Build a 1-based lookup map: source number → chunk
    # The prompt numbers chunks starting at 1, matching chunk index + 1
    chunk_map: Dict[int, object] = {
        i + 1: chunk for i, chunk in enumerate(chunks)
    }

    # Find all [SOURCE N] references in the answer
    normalized_answer = answer.strip().rstrip(".! ").casefold()
    no_answer = normalized_answer == "not_found" or getattr(result, "claim_status", None) == "not_found"
    quoted_evidence = {
        int(match.group(2)): match.group(1)
        for match in re.finditer(r'[“"]([^”"]{1,1000})[”"]\s*\[SOURCE\s+(\d+)\]', answer)
    }
    if not quoted_evidence:
        quoted_evidence = {
            source: quote for source, quote in (getattr(result, "verified_evidence", None) or [])
        }

    citations: List[Citation] = []

    numbers = list(dict.fromkeys(num for num in _source_numbers(answer) if num in chunk_map))
    sentences = list(_sentences(answer)) if not no_answer else []
    inferred_sources = {}
    if not numbers and sentences:
        stop = set("a an the and or but of to is are was were from for in at on this that as by with it be has have".split())

        def terms(text):
            return set(re.findall(r"\w+", text.casefold())) - stop

        passages = {num: terms(getattr(chunk, "prompt_text", "") or chunk.text) for num, chunk in chunk_map.items()}
        for index, sentence in enumerate(sentences):
            words = terms(_without_source_tags(sentence))
            if not words or not passages:
                continue
            best = max(passages, key=lambda num: len(words & passages[num]))
            if len(words & passages[best]) >= 0.30 * len(words):
                inferred_sources[index] = best
                if best not in numbers:
                    numbers.append(best)
    for num in numbers:
        chunk = chunk_map[num]
        citations.append(Citation(
            source_num  = num,
            filename    = chunk.filename,
            page_num    = chunk.page_num,
            chunk_text  = chunk.text,
            chunk_id    = chunk.chunk_id,
            document_id = chunk.document_id,
            sheet_name  = getattr(chunk, "sheet_name", None),
            cell_range  = getattr(chunk, "cell_range", None),
            coordinates = _quote_coordinates(
                quoted_evidence.get(num), chunk.text,
                getattr(chunk, "word_coordinates", None),
            ) or getattr(chunk, "coordinates", None),
        ))
        known_ids = {citation.chunk_id for citation in citations}
        for neighbor in getattr(chunk, "neighbor_sources", []) or []:
            neighbor_id = neighbor.get("chunk_id")
            if not neighbor_id or neighbor_id in known_ids or neighbor.get("document_id") != chunk.document_id:
                continue
            citations.append(Citation(
                source_num=num,
                filename=neighbor.get("filename") or chunk.filename,
                page_num=neighbor.get("page_num") or chunk.page_num,
                chunk_text=neighbor.get("text", ""),
                chunk_id=neighbor_id,
                document_id=neighbor.get("document_id"),
                sheet_name=neighbor.get("sheet_name"),
                cell_range=neighbor.get("cell_range"),
                coordinates=neighbor.get("coordinates"),
            ))

    # Sort citations by source number for consistent ordering
    citations.sort(key=lambda c: c.source_num)
    conflict = getattr(result, "conflict", False)
    source_facts = {
        num: literal_facts(omit_model_directions(getattr(chunk_map[num], 'prompt_text', '') or chunk_map[num].text)[0])
        for num in numbers
        if getattr(chunk_map[num], 'source', '') != 'visual'
    }
    unsupported = []
    for index, sentence in enumerate(sentences if numbers else []):
        statement = _without_source_tags(sentence).strip()
        facts = literal_facts(statement)
        valid_sources = [num for num in _source_numbers(sentence) if num in chunk_map]
        if not valid_sources and index in inferred_sources:
            valid_sources = [inferred_sources[index]]
        if facts and (not valid_sources or any(num in source_facts for num in valid_sources)):
            available = set().union(*(source_facts.get(num, ()) for num in valid_sources))
            if facts - available and statement not in unsupported:
                unsupported.append(statement)

    return CitedAnswer(
        answer     = answer,
        citations  = citations,
        model      = result.model,
        query      = query,
        has_answer = bool(citations) and not conflict and not no_answer,
        conflict   = conflict,
        unsupported_sentences = unsupported,
    )
