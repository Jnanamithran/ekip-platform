from types import SimpleNamespace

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

    result.answer = 'A paraphrase with no matching words.'
    cited = extract_citations(result, 'How much annual leave?')
    assert cited.has_answer
    assert [citation.chunk_id for citation in cited.citations] == ['chunk-1', 'chunk-2']
