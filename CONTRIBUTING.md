# Contributing to EKIP

Bug reports, documentation improvements, and pull requests are welcome. For a
larger feature, open an issue with the use case so it can be discussed before
implementation.

1. Set up EKIP with the [Docker quickstart](README.md#quickstart) or the
   [local Windows guide](LOCAL_RUNNING.md). Each app installs its own dependencies.
2. Create a branch from `main` and keep the change focused.
3. Run the [checks](README.md#checks) for the apps you changed. For UI changes,
   include a screenshot using sample data. For permissions changes, cover the
   roles and departments affected. For retrieval or generation changes, run
   `python evaluate.py --variants hybrid-rerank` and `python compare_metrics.py`
   and include any metric deltas.
4. Open a pull request using the [PR template](.github/PULL_REQUEST_TEMPLATE.md).
   Describe what changed, how you tested it, and any setup or migration steps
   reviewers will need.

Keep environment files, credentials, and real uploaded documents out of issues
and pull requests. Use synthetic data when sharing a reproduction.
Report vulnerabilities using the [security policy](SECURITY.md).
