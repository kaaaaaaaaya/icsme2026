# Logging Templates

These templates are optional helpers for initializing required log artifacts.

Use them when creating files under `logs/` so that every required artifact exists from the beginning of the step, repair, or validation.

Rules:

- Copy the template into the required log location.
- Replace placeholder values as work progresses.
- Use `PENDING` for values not known yet.
- Do not treat chat summaries as a substitute for updating these files.
- Update turn-level logs continuously so the history shows what happened turn by turn.

Recommended usage:

- Use the `*.template.json` files to initialize JSON artifacts.
- Use the `*.template.md` files to initialize markdown summaries and notes.
- Use the `*.template.txt` files to initialize plain-text command logs.
- Use `turn_entry.template.json` as the schema for each JSONL line in `turn_index.jsonl` and `turn_log.jsonl`.

Suggested initialization set:

- run level: `run_manifest`, `run_summary`, `run_completion`, `completion_checklist`, `target_dependencies`, `dependency_discovery`, `dependency_drift`, `unexpected_dependency_violations`
- baseline level: `dependency_metrics`, `code_metrics`, `quality_metrics`, `context_sources`, `behavior_summary`, `commands`
- step level: `step_manifest`, `step_summary`, `loop_history`, `dependency_metrics`, `code_metrics`, `quality_metrics`, `context_sources`, `behavior_summary`, `commands`
- repair level: `repair_summary`, `quality_metrics`, `context_sources`, `behavior_summary`, `commands`
- final validation level: `validation_manifest`, `validation_summary`, `dependency_metrics`, `code_metrics`, `quality_metrics`, `context_sources`, `behavior_summary`, `commands`
