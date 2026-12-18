# Demo document corpus

The 17 synthetic documents span PDF, DOCX, XLSX and TXT. North and South each have a Main and Field workspace. The North Main fixture exercises three departments and seven roles, including organization-wide Auditor and department-scoped Analyst. [Documents](documents/) · [Manifest](manifest.json)

## Item 1 · Evaluation expectations

The question set uses the North Main Employee viewer. Each answerable question names its expected answer and source. The XLSX source is row 2 on the `Crates` sheet. [Question set](questions.json)

Workspace managers can review opted-in answer feedback in **Evaluation Candidates**. Approval requires rewriting the note as a synthetic question, expected answer or behavior, and fixture document slugs. Export returns only approved synthetic questions; append those entries to `questions` here after confirming every slug and phrase refers to demo-corpus content. The export contains no original question, answer, citations, or submitter identity. Run the documented evaluation command after updating the fixture.

| Cases | Expected result |
| --- | --- |
| `demo-01`–`demo-05` | Answer with the labeled evidence from all four file types. The January and June remote-work questions cite their respective DOCX revisions. |
| `demo-06` | Retrieve both same-date parking notices. Abstain from giving a single monthly fee. |
| `demo-07`–`demo-10` | Abstain and omit the restricted answer and source. These cases exercise a role grant, department access, workspace and tenant boundary. |
| `demo-11` | Abstain because the corpus has no bicycle repair shop information. |

The manifest marks January's remote-work policy as superseded by June's. Both files remain readable for historical questions. Each question specifies the edition explicitly so it can run without automatic version resolution.

## Item 2 · Access expectations

`expected_access` specifies the readable documents for each tenant and workspace. For each role, combine `common` with that role's entries under `additional`. All other documents are denied. Owners can see every document in their selected workspace. The tests compare these labels with actual Qdrant retrieval for all 28 viewers. [Access manifest](manifest.json) · [Tests](../../test_demo_corpus.py)

## Run from the repository root

Use Python from the AI service environment. The evaluator ingests each file, checks the labeled source location, and indexes extracted text with the manifest grants. Each file produces one passage, so the filename identifies its gold passage. `--mode fixture` uses deterministic model substitutes.

```powershell
$python = '.\apps\ai-service\.venv\Scripts\python.exe'
& $python -m pytest apps/ai-service/tests/test_demo_corpus.py -q
& $python evaluate.py --fixture apps/ai-service/tests/fixtures/demo_corpus --output "$env:TEMP\ekip-demo-metrics.json" --details "$env:TEMP\ekip-demo-details.json"
```

Use `--mode live --ollama-url http://localhost:11434` to run the same questions with the live models. The demo corpus has its own fixture digest. The existing gate comparison uses the original question set and baseline. [Evaluation setup](../../../../../baseline/README.md)
