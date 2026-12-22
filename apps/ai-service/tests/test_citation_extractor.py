from types import SimpleNamespace

import pytest

from citations.extractor import extract_citations


def test_extracts_source_marker_with_inline_filename_and_page():
    chunk = SimpleNamespace(
        filename='progit.pdf',
        page_num=16,
        text='Git records changes to files.',
        chunk_id='chunk-1',
        document_id='document-1',
    )
    generation_result = SimpleNamespace(
        answer='Git records changes over time [SOURCE 1 | progit.pdf | page 16].',
        context_chunks=[chunk],
        model='test-model',
    )

    cited = extract_citations(generation_result, 'What is Git?')

    assert len(cited.citations) == 1
    assert cited.citations[0].filename == 'progit.pdf'
    assert cited.citations[0].page_num == 16
    assert cited.citations[0].document_id == 'document-1'
    assert cited.has_answer
    assert cited.answer == generation_result.answer


def test_uses_overlap_when_source_tag_is_missing():
    first = SimpleNamespace(
        filename='travel.txt', page_num=1, text='Book flights in the travel portal.',
        chunk_id='chunk-1', document_id='document-1',
    )
    second = SimpleNamespace(
        filename='leave.txt', page_num=2, text='Employees receive 20 annual leave days.',
        chunk_id='chunk-2', document_id='document-2',
    )
    result = SimpleNamespace(
        answer='Annual leave is 20 days.', context_chunks=[first, second], model='test-model',
    )
    cited = extract_citations(result, 'How much annual leave?')
    assert cited.has_answer
    assert cited.answer == result.answer
    assert [citation.chunk_id for citation in cited.citations] == ['chunk-2']

    result.answer = 'The office closes at 6 p.m.'
    cited = extract_citations(result, 'How much annual leave?')
    assert not cited.has_answer
    assert cited.citations == []


def evidence(text, index=1, **kwargs):
    return SimpleNamespace(filename=f'policy-{index}.txt', page_num=1, text=text,
                           chunk_id=f'chunk-{index}', document_id=f'doc-{index}', **kwargs)


@pytest.mark.parametrize(('claim', 'source', 'warn'), [
    ('The limit is $120,000.', 'The limit is $12,000.', True),
    ('The limit is $12000.00.', 'The limit is $12,000.', False),
    ('The rate is 8 percent.', 'The rate is 8%.', False),
    ('The rate is 80%.', 'The rate is 8%.', True),
    ('Renewal is Mar. 5, 2026.', 'Renewal is 2026-03-05.', False),
    ('Renewal is 2026-05-03.', 'Renewal is 2026-03-05.', True),
    ('The change is -10.', 'The change is 10.', True),
])
def test_quantities_are_compared_as_complete_values(claim, source, warn):
    result = SimpleNamespace(answer=f'1. {claim} [SOURCE 1 | policy.txt | page 99]',
                             context_chunks=[evidence(source)], model='test')
    cited = extract_citations(result, 'What does the policy say?')
    assert cited.has_answer
    assert cited.unsupported_sentences == ([claim] if warn else [])


def test_wrong_source_and_prompt_truncation_do_not_count_as_support():
    answer = 'The allowance is $120,000. [S1] The discount is 5%. [S2]'
    chunks = [evidence('The allowance is $120,000.', prompt_text='The allowance is listed in the appendix.'),
              evidence('The allowance is $120,000. The discount is 5%.', 2)]
    result = SimpleNamespace(answer=answer, context_chunks=chunks, model='test')
    assert extract_citations(result, 'What are the limits?').unsupported_sentences == ['The allowance is $120,000.']


def test_fallback_attribution_warns_without_borrowing_from_uncited_passages():
    result = SimpleNamespace(answer='The annual allowance is $120,000 per employee.', model='test', context_chunks=[
        evidence('The annual allowance is $12,000 per employee.'),
        evidence('Building rent totals $120,000.', 2),
    ])
    cited = extract_citations(result, 'What is the annual allowance?')
    assert [citation.source_num for citation in cited.citations] == [1]
    assert cited.unsupported_sentences == [result.answer]
