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
    assert cited.unsupported_sentences == ['Git records changes over time.']


def test_sentence_support_accepts_exact_quotes_and_flags_compound_claims():
    first = SimpleNamespace(
        filename='policy.txt', page_num=1, text='Employees receive 20 leave days.',
        chunk_id='chunk-1', document_id='document-1',
    )
    second = SimpleNamespace(
        filename='guide.txt', page_num=2, text='Leave requests need manager approval.',
        chunk_id='chunk-2', document_id='document-2',
    )
    result = SimpleNamespace(
        answer=(
            '“Employees receive 20 leave days.” [SOURCE 1]\n'
            'Employees receive 20 leave days and requests need manager approval. [SOURCE 1, 2]'
        ),
        context_chunks=[first, second], model='test-model',
    )

    cited = extract_citations(result, 'What is the leave policy?')

    assert cited.unsupported_sentences == [
        'Employees receive 20 leave days and requests need manager approval.'
    ]


def test_sentence_support_flags_uncited_and_partially_supported_sentences():
    chunk = SimpleNamespace(
        filename='policy.txt', page_num=1, text='Employees receive 20 leave days.',
        chunk_id='chunk-1', document_id='document-1',
    )
    result = SimpleNamespace(
        answer=(
            'Employees receive 20 leave days, and managers approve all requests. [SOURCE 1] '
            'Requests must be submitted online.'
        ),
        context_chunks=[chunk], model='test-model',
    )

    cited = extract_citations(result, 'What is the leave policy?')

    assert cited.unsupported_sentences == [
        'Employees receive 20 leave days, and managers approve all requests.',
        'Requests must be submitted online.',
    ]
