"""Recognize literal quantities and dates without treating them as proof of a claim."""

import re
from calendar import month_name
from decimal import Decimal
from unicodedata import normalize


_MONTHS = {
    spelling.lower(): number
    for number, name in enumerate(month_name)
    if name
    for spelling in (name, name[:3])
}
_MONTH_NAMES = '|'.join(_MONTHS)
_DAY = r'\d{1,2}(?:st|nd|rd|th)?'
_CURRENCY = r'[$€£¥₹]|USD|EUR|GBP|JPY|INR|CAD|AUD|CHF'
_NUMBER = r'(?:\d{1,3}(?:[, ]\d{3})+|\d+)(?:\.\d+)?|\.\d+'
_FACT = re.compile(
    rf'(?<!\w)(?:(?P<date>\d{{4}}-\d{{2}}-\d{{2}}|\d{{1,2}}[./-]\d{{1,2}}[./-]\d{{2,4}}'
    rf'|(?:{_MONTH_NAMES})\.? +{_DAY}(?:,? +\d{{4}})?'
    rf'|{_DAY} +(?:{_MONTH_NAMES})\.?(?: +\d{{4}})?)'
    rf'|(?P<before>[+-])?(?:(?P<currency>{_CURRENCY}) *)?(?P<after>[+-])?'
    rf'(?P<number>{_NUMBER})(?: *(?P<unit>%|percent\b|{_CURRENCY}))?)(?!\w|\.\d)',
    re.IGNORECASE,
)


def _date_key(text: str) -> tuple:
    parts = re.findall(r'\d+|[a-z]+', text.lower())
    numbers = [int(part) for part in parts if part.isdecimal()]
    month = next((_MONTHS[part] for part in parts if part in _MONTHS), None)
    if month is not None:
        return ('date', numbers[1] if len(numbers) > 1 else None, month, numbers[0])
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', text):
        return ('date', *numbers)
    # Preserve the written order of ambiguous numeric dates.
    return ('numeric date', *numbers)


def literal_facts(text: str) -> set[tuple]:
    """Return comparable facts, keeping dates, currencies and percentages distinct."""
    facts = set()
    text = normalize('NFKC', text).replace('\N{MINUS SIGN}', '-')
    for match in _FACT.finditer(text):
        if match['date']:
            facts.add(_date_key(match['date']))
            continue
        unit = (match['currency'] or match['unit'] or '').lower()
        number = Decimal(match['number'].replace(',', '').replace(' ', ''))
        if (match['before'] or match['after']) == '-':
            number = number.copy_negate()
        facts.add(('%' if unit == 'percent' else unit, number))
    return facts
