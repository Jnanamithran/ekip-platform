"""Count model tokens with a local BPE approximation, preserving UTF-8 boundaries."""
from functools import lru_cache
from hashlib import sha1, sha256
import os
from pathlib import Path
import re

import tiktoken


@lru_cache(maxsize=1)
def encoding():
    if os.getenv("EKIP_OFFLINE") == "1":
        url = "https://openaipublic.blob.core.windows.net/encodings/cl100k_base.tiktoken"
        digest = "223921b76ee99bde995b7ff738513eef100fb51d18c93597a113bcffe865b2a7"
        cache_path = Path(os.environ["TIKTOKEN_CACHE_DIR"]) / sha1(url.encode()).hexdigest()
        if not cache_path.is_file() or sha256(cache_path.read_bytes()).hexdigest() != digest:
            raise RuntimeError("The offline bundle is missing the verified cl100k_base tokenizer.")
    return tiktoken.get_encoding("cl100k_base")


def tokens(text):
    return encoding().encode_ordinary(text)


def token_windows(text, size=420, overlap=60):
    ids = tokens(text)
    start = 0
    while start < len(ids):
        end = min(start + size, len(ids))
        if end < len(ids):
            # Prefer whole words and avoid cutting a multi-byte character.
            for pos in range(end, end - 40, -1):
                if encoding().decode_single_token_bytes(ids[pos]).startswith((b" ", b"\n")):
                    end = pos
                    break
            while encoding().decode_single_token_bytes(ids[end])[0] & 0xC0 == 0x80:
                end -= 1
        yield encoding().decode(ids[start:end]).strip()
        if end == len(ids):
            break
        start = end - overlap
        for pos in range(start, max(0, start - 8), -1):
            if encoding().decode_single_token_bytes(ids[pos]).startswith((b" ", b"\n")):
                start = pos
                break
        while encoding().decode_single_token_bytes(ids[start])[0] & 0xC0 == 0x80:
            start -= 1


def table_windows(rows, size):
    header_count = 2 if len(rows) > 1 and re.fullmatch(r"[\s:|\-]+", rows[1]) else 1
    header = list(rows[:header_count])
    body = []
    base = len(tokens("\n".join(header)))
    used = base
    for row in rows[header_count:]:
        cost = len(tokens("\n" + row))
        if body and used + cost > size:
            yield "\n".join(header + body)
            body, used = [], base
        body.append(row)
        used += cost
    if header:
        yield "\n".join(header + body)
