"""Bound contiguous copying from source passages in both answer response modes."""

import re

WORDS = re.compile(r"\w+", re.UNICODE)
MAX_VERBATIM_WORDS = 45


class QuotationLimit:
    def __init__(self, excerpts, emit=None):
        self.emit = emit
        self.window = MAX_VERBATIM_WORDS + 1
        self.windows = {}
        for source, excerpt in enumerate(excerpts, 1):
            words = [match[0].casefold() for match in WORDS.finditer(excerpt)]
            for index in range(len(words) - self.window + 1):
                self.windows.setdefault(tuple(words[index:index + self.window]), source)
        self.text = ""
        self.emitted = 0
        self.stopped = False

    def bound(self, answer):
        if not self.windows:
            return answer
        matches = list(WORDS.finditer(answer))
        words = [match[0].casefold() for match in matches]
        for index in range(len(words) - self.window + 1):
            source = self.windows.get(tuple(words[index:index + self.window]))
            if source is not None:
                end = matches[index + self.window - 1].start()
                return answer[:end] + f"? [S{source}]\n\nOpen the source for the rest of the passage."
        return answer

    def add(self, token):
        if self.stopped:
            return
        self.text += token
        if not self.windows:
            self.emit(token)
            return
        # Wait for the final word boundary so a token that completes a copied
        # word can be capped before any of that word reaches the browser.
        partial = re.search(r"\w+$", self.text)
        ready = self.text[:partial.start()] if partial else self.text
        bounded = self.bound(ready)
        self.stopped = bounded != ready
        if len(bounded) > self.emitted:
            self.emit(bounded[self.emitted:])
            self.emitted = len(bounded)

    def finish(self):
        if self.windows and self.emit and not self.stopped:
            bounded = self.bound(self.text)
            if len(bounded) > self.emitted:
                self.emit(bounded[self.emitted:])
