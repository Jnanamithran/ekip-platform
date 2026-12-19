"""Limit retrieval to retained versions published on or before a UTC date."""

from datetime import date, datetime, time, timezone
import re

DATE_PHRASE = re.compile(r"\bas of\s+(\d{4}-\d{2}-\d{2})(?![\d-])", re.I)


def requested_date(query):
    match = DATE_PHRASE.search(query)
    if not match:
        return None
    cutoff = date.fromisoformat(match[1])
    if cutoff > datetime.now(timezone.utc).date():
        raise ValueError("The as-of date must be today or earlier.")
    return cutoff


def historical_scope(scope, cutoff):
    end = datetime.combine(cutoff, time.max, tzinfo=timezone.utc)
    known = {
        doc_id: published for doc_id, published in scope.published_at.items()
        if doc_id in scope.revisions and datetime.fromisoformat(published).astimezone(timezone.utc) <= end
    }
    return scope.model_copy(update={
        "revisions": {doc: scope.revisions[doc] for doc in known},
        "created_at": known,
        "supersession": {new: old for new, old in scope.supersession.items() if new in known and old in known},
    })
