# RQ2 Logging Specification

## Basic Policy

All logs must be stored under `logs/`.
The sibling directories are expected to be:

- `logs/`
- `repository/`
- `prompt/`

Logging means **writing or updating structured artifact files inside the repository**.
Chat replies, progress updates, or natural-language summaries in the assistant response do **not** satisfy the logging requirement.

If a required log artifact is missing from `logs/`, then the corresponding step, repair, or validation is not considered complete.

Each run must be organized by `run_id`.

Under each run, store step-level logs and final-validation logs.

The repository name must be stored in `run_manifest.json`, not as a required directory layer.

## Artifact Logging Requirement

For every run, step, repair, and final validation:

1. Create the required log directory first.
2. Create placeholder versions of all required files at the start of the work, if they do not already exist.
3. Update those files as the work progresses.
4. Before declaring completion, verify that every required artifact file physically exists under `logs/` and has been updated.

If a value is not yet known when the file is first created, write `PENDING` and replace it later.

## Run and Turn Semantics

### `run_id`

`run_id` identifies one continuous experimental attempt.

- If the same repository is started, stopped, restarted, or retried, that new attempt must get a new `run_id`.
- If the agent resumes work within the same continuous attempt, it keeps the same `run_id`.
- `run_id` should therefore distinguish repeated attempts on the same repository.

Recommended examples:

- `run_001`
- `run_002`
- `run_20260508_001`

### `turn_id`

`turn_id` identifies one logged work turn within a run.

A turn is one meaningful unit of agent work such as:

- dependency analysis
- code edit
- validation run
- local repair inside Prompt A
- Prompt B repair
- metric collection
- final completion check

Turn logging is required so that the log can answer:

- which turn performed which action
- which dependency the action concerned
- which files were changed
- which checks were run
- why the agent continued or stopped

## Naming Rules

- `run_id`: run identifier such as `001` or `trial1`
- `step_id`: zero-padded 3-digit identifier such as `001`, `002`
- `repair_id`: zero-padded 2-digit identifier such as `01`, `02`
- `turn_id`: zero-padded 3-digit identifier such as `001`, `002`
- `dependency_slug`: lowercase dependency name with non-alphanumeric characters replaced by `_`

## Root Structure

```text
logs/
  run_<run_id>/
    run_manifest.json
    run_summary.md
    target_dependencies.json
    dependency_discovery.md
    dependency_drift.json
    unexpected_dependency_violations.json
    run_completion.json
    completion_checklist.md
    turn_index.jsonl
    baseline/
    step_001_<dependency_slug>/
    step_002_<dependency_slug>/
    ...
    final_validation/
```

## Run Level

### `run_manifest.json`

Store fixed metadata for the whole run. At minimum include:

```json
{
  "rq": "RQ2",
  "repository": "flask",
  "run_id": "001",
  "started_at": "...",
  "ended_at": "..."
}
```

### `turn_index.jsonl`

Store one chronological JSON line per turn for the entire run.
Each line should summarize one work turn and point to the local artifact directory where detailed logs were written.

At minimum each entry should include:

```json
{
  "turn_id": "001",
  "phase": "step",
  "step_id": "001",
  "repair_id": null,
  "target_dependency": "markupsafe",
  "action_type": "dependency_removal",
  "artifact_path": "step_001_markupsafe/turn_log.jsonl",
  "timestamp": "..."
}
```

### `run_summary.md`

Store the final run-level summary. At minimum include:

- repository
- target dependency list
- completion status of each step
- total repair count
- final validation result
- reason the AI judged the run complete

### `target_dependencies.json`

Store the discovered and tracked dependency targets for the whole run.
This file is required and must be updated whenever the planned, completed, remaining, or unexpectedly introduced dependencies change.

At minimum include:

```json
{
  "repository": "flask",
  "run_id": "001",
  "initial_target_dependencies": ["blinker", "werkzeug"],
  "completed_dependencies": [],
  "remaining_dependencies": ["blinker", "werkzeug"],
  "unexpected_new_dependencies": [],
  "selection_source": "initial discovery phase listing all third-party dependencies"
}
```

### `dependency_discovery.md`

Store the run-level dependency discovery and full-scope rationale.
At minimum include:

- how dependencies were discovered
- all discovered third-party dependencies
- why they are being tracked as in-scope dependencies
- why the planned removal order was chosen

### `dependency_drift.json`

Store dependency changes observed during the run.
Update this file after each step and after final validation.

At minimum include an array of records like:

```json
[
  {
    "phase": "step",
    "step_id": "001",
    "turn_id": "006",
    "removed_dependencies": ["blinker"],
    "new_dependencies_detected": [],
    "notes": "..."
  }
]
```

### `unexpected_dependency_violations.json`

Store new third-party dependencies introduced during execution that were not part of the initial plan.
If no such dependency appears, the file must still exist and contain an empty list.

At minimum include records like:

```json
[
  {
    "dependency": "some_new_lib",
    "detected_at_step": "001",
    "detected_at_turn": "006",
    "source": "pyproject diff",
    "status": "pending_removal"
  }
]
```

### `run_completion.json`

Store the machine-readable overall run completion status.
This file is required and is the primary artifact for deciding whether the whole run is complete.

At minimum include:

```json
{
  "repository": "flask",
  "run_id": "001",
  "all_planned_steps_completed": false,
  "final_validation_completed": false,
  "final_validation_passed": false,
  "required_artifacts_complete": false,
  "unexpected_dependency_violations_open": false,
  "remaining_target_dependencies": [],
  "run_complete": false,
  "completion_reason": "PENDING",
  "last_updated_at": "PENDING"
}
```

### `completion_checklist.md`

Store the human-readable whole-run completion checklist.
This file must make it easy to answer: “Is the entire run complete?”

At minimum include explicit checklist items for:

- all intended dependency-removal steps executed
- each step has a completion decision
- final validation executed
- final validation passed or failure state explicitly recorded
- required artifacts present
- no unresolved unexpected third-party dependencies remain
- remaining target dependencies listed
- run complete: yes/no
- reason

## Baseline Level

Create this directory directly under the run directory:

```text
baseline/
```

This directory must contain the reference artifacts collected before dependency removal begins.

- `dependency_metrics.json`
- `context_sources.md`
- `code_metrics.json`
- `quality_metrics.json`
- `behavior_summary.md`
- `commands.txt`
- `turn_log.jsonl`

Initialize all listed files before baseline collection begins.

## Step Level

Each step directory must use this name:

```text
step_<step_id>_<dependency_slug>/
```

Examples:

```text
step_001_markupsafe/
step_002_itsdangerous/
```

Each step directory must contain:

- `step_manifest.json`
- `executed_prompt_a.md`
- `diff.patch`
- `test_result.txt`
- `failure_log.txt`
- `loop_history.md`
- `commands.txt`
- `turn_log.jsonl`
- `dependency_metrics.json`
- `context_sources.md`
- `code_metrics.json`
- `quality_metrics.json`
- `behavior_summary.md`
- `step_summary.md`

Create all of these files at step start, even if some initially contain `PENDING`.

### `step_manifest.json`

```json
{
  "step_id": "001",
  "target_dependency": "markupsafe",
  "repository": "flask",
  "started_at": "...",
  "ended_at": "...",
  "completed": true,
  "in_step_repair_count": 2,
  "prompt_b_repair_count": 1
}
```

### `executed_prompt_a.md`

Store the exact instantiated Prompt A text that was given to the AI.

### `diff.patch`

Store the cumulative patch for the step.

### `test_result.txt`

Store the commands and outputs from build/test checks executed for the step.

### `failure_log.txt`

Always create this file. If there is no failure, write `NO_FAILURE`. Otherwise save the relevant failure log.

### `loop_history.md`

Store the in-step cycle history for Prompt A. Record each cycle of:

- remove/edit
- run validation
- local repair inside Prompt A
- re-run validation

For each cycle, record the result and why the AI continued or stopped.

### `commands.txt`

Store every command used to collect dependency, validation, behavior, or other evaluation data for this step.

### `turn_log.jsonl`

Store one JSON line per turn within the step.
This file is required and must be updated throughout the step.

At minimum each turn entry should include:

```json
{
  "turn_id": "001",
  "step_id": "001",
  "prompt_type": "A",
  "target_dependency": "markupsafe",
  "action_type": "local_repair",
  "action_summary": "Fixed escaping regression after removing dependency",
  "files_touched": ["src/...", "tests/..."],
  "commands_run": ["pytest ..."],
  "artifacts_updated": ["diff.patch", "test_result.txt", "quality_metrics.json"],
  "result": "validation_failed",
  "continue_reason": "One test still failing",
  "stop_reason": null,
  "timestamp": "..."
}
```

### `dependency_metrics.json`

At minimum include:

```json
{
  "tracked_dependency_count": 0,
  "remaining_target_dependency": false,
  "dependency_files_updated": [],
  "notes": "..."
}
```

### `context_sources.md`

Record what was actually loaded into or relied on for the current prompt context. At minimum include:

- prompt file used
- variables passed at invocation
- repository files read
- log artifacts read
- command outputs referenced
- tool outputs referenced
- summaries or compressed context used
- any known omissions due to context limits

### `code_metrics.json`

At minimum include:

```json
{
  "loc_changed": 0,
  "functions_added": 0,
  "functions_changed": 0,
  "functions_deleted": 0,
  "notes": "..."
}
```

### `quality_metrics.json`

At minimum include:

```json
{
  "build_success": true,
  "test_success": true,
  "notes": "..."
}
```

### `behavior_summary.md`

Summarize the observed API or behavior changes for the current step using executed tests, validation outputs, command results, and code diffs as evidence. If no behavior-oriented checks were run, record that explicitly.

### `step_summary.md`

At minimum include:

- target dependency
- modified files
- diff summary
- test result summary
- in-step repair count
- Prompt B repair count
- dependency reduction summary
- quality retention summary
- behavior evidence summary
- context source summary
- code metric summary
- reason the AI judged this step complete
- list of written/updated log artifacts
- missing artifacts: `none` or an explicit list

## Prompt B Repair Level

If Prompt B is used for a step, store each repair under the step directory using:

```text
repair_<repair_id>/
```

Each repair directory must contain:

- `executed_prompt_b.md`
- `diff.patch`
- `test_result.txt`
- `failure_log.txt`
- `commands.txt`
- `turn_log.jsonl`
- `context_sources.md`
- `quality_metrics.json`
- `behavior_summary.md`
- `repair_summary.md`

Create all of these files at repair start, even if some initially contain `PENDING`.

### `repair_summary.md`

At minimum include:

- target step
- repair count
- failure summary
- fix summary
- re-validation result
- behavior evidence summary
- context source summary
- reason the AI judged the repair complete
- list of written/updated log artifacts
- missing artifacts: `none` or an explicit list

## Final Validation Level

Create this directory directly under the run directory:

```text
final_validation/
```

This directory must contain:

- `validation_manifest.json`
- `executed_prompt_a.md` or `executed_prompt_b.md` when applicable
- `test_result.txt`
- `failure_log.txt`
- `commands.txt`
- `turn_log.jsonl`
- `dependency_metrics.json`
- `context_sources.md`
- `code_metrics.json`
- `quality_metrics.json`
- `behavior_summary.md`
- `validation_summary.md`

Create all of these files at final-validation start, even if some initially contain `PENDING`.

If Prompt B is used during final validation, create `repair_01/`, `repair_02/`, ... under this directory using the same structure as step-level Prompt B repairs.

## Required Log Items

At minimum, always save:

- prompt text
- diff
- test result
- failure log
- repair count
- the timing and reason when the AI judged the work complete

## Metric Coverage Requirement

The logging structure must be sufficient to support all evaluation dimensions described in the methodology:

- dependency reduction effect
- implementation / maintenance cost
- quality preservation
- behavior preservation
- prompt context provenance

## Completion Gate

The AI must not declare a run, step, repair, or final validation complete unless:

- all required log artifact files exist under `logs/`
- the files have been updated for the current work unit
- the turn-level logs have been updated to reflect what happened in the current work unit
- the final response explicitly lists which files were written or updated
- the final response explicitly states whether any required artifacts are still missing

In addition, the AI must not declare the **whole run** complete unless:

- `run_completion.json` exists and says `run_complete: true`
- `completion_checklist.md` exists and confirms the same decision in human-readable form
- all planned steps have explicit completion states
- final validation has explicit completion and pass/fail status
- `target_dependencies.json` exists and shows no remaining dependencies
- `unexpected_dependency_violations.json` exists and has no unresolved entries
- any remaining target dependencies are explicitly listed

Again, a chat response alone never counts as logging.
