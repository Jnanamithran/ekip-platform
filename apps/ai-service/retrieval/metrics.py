"""Process-local metrics for document and research Ask requests."""

from bisect import bisect_left
from itertools import accumulate
from math import isfinite


class Histogram:
    def __init__(self, bounds):
        self.bounds = bounds
        self.buckets = [0] * (len(bounds) + 1)
        self.total = 0.0

    def observe(self, value: float):
        self.buckets[bisect_left(self.bounds, value)] += 1
        self.total += value

    def lines(self, name: str, labels: tuple[str, ...] = ()):
        def sample(suffix, value, extra=()):
            fields = (*labels, *extra)
            return f'{name}_{suffix}' + ('{' + ','.join(fields) + '}' if fields else '') + f' {value}'

        for bound, count in zip((*self.bounds, '+Inf'), accumulate(self.buckets), strict=True):
            yield sample('bucket', count, (f'le="{bound}"',))
        yield sample('sum', self.total)
        yield sample('count', sum(self.buckets))


_ASK_DURATION = {
    outcome: Histogram((0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 40, 60, 120, 300, 900))
    for outcome in ('answer', 'not_found', 'conflict', 'error', 'cancelled')
}
_TOP_SCORE = Histogram((-15, -10, -6, -2.5, 0, 2.5, 5, 7.5, 10, 15))


def observe_ask(outcome: str, seconds: float, score: float | None):
    _ASK_DURATION[outcome].observe(seconds)
    if score is not None and isfinite(score):
        _TOP_SCORE.observe(score)


def prometheus_metrics() -> str:
    duration = 'ekip_ai_ask_duration_seconds'
    score = 'ekip_ai_ask_top_rerank_score'
    lines = [f'# TYPE {duration} histogram']
    for outcome, histogram in _ASK_DURATION.items():
        lines.extend(histogram.lines(duration, (f'outcome="{outcome}"',)))
    lines.append(f'# TYPE {score} histogram')
    lines.extend(_TOP_SCORE.lines(score))
    return '\n'.join(lines) + '\n'
