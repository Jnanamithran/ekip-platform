# Structure and parent-context ablations

The live fixture has seven labeled questions, including heading-dependent
references, a table lookup, conflicting sources, and denied passages. Results
below use `hybrid-rerank`, `k=4`, and two repeats. All variants share the same
source text, questions, answer model, and judge.

## Initial live result

| Metric | Sliding baseline | Structure, no parent | Structure + parent |
| --- | ---: | ---: | ---: |
| Child passages | 11 | 18 | 18 |
| Recall@4 | 1.000 | 1.000 | 1.000 |
| Both conflict sources@4 | 1.000 | 1.000 | 1.000 |
| Citation precision | 1.000 | 1.000 | 1.000 |
| Faithfulness | 0.750 | 1.000 | 1.000 |
| Answer accuracy | 0.000 | 0.375 | 0.125 |

Structure-aware children improved answer accuracy over sliding windows in this
small fixture. Adding parent text did not improve the result and lowered answer
accuracy, so structure-aware chunking is the default while parent expansion
remains opt-in. Seven questions and two repeats do not establish a production
quality result; validate on a larger labeled corpus before enabling parent
context by default.

## Reproduce

Run from the repository root with the local embedding, reranker, answer, and
judge models installed:

```powershell
python apps/ai-service/benchmarks/parent_child/prepare_fixture.py --strategy sliding --output $env:TEMP/parent-child-sliding.json
python apps/ai-service/benchmarks/parent_child/prepare_fixture.py --strategy structure --output $env:TEMP/parent-child-structure.json
python evaluate.py --mode live --fixture $env:TEMP/parent-child-sliding.json --variants hybrid-rerank --k 4 --repeats 2 --output $env:TEMP/sliding.json
python evaluate.py --mode live --fixture $env:TEMP/parent-child-structure.json --variants hybrid-rerank --k 4 --repeats 2 --no-parent-context --output $env:TEMP/structure.json
python evaluate.py --mode live --fixture $env:TEMP/parent-child-structure.json --variants hybrid-rerank --k 4 --repeats 2 --parent-context --output $env:TEMP/parent.json
```

The first comparison isolates chunk boundaries. The second and third hold the
children fixed and toggle parent expansion.
