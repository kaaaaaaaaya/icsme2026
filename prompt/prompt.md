# RQ2 Orchestrator Prompt

Read this file as the top-level orchestration guide for the RQ2 no-dependency experiment.
Begin working immediately.
Do not wait for extra planning instructions.
Do not assume that chat summaries count as logging.
All required logs must be written under `logs/` according to `prompt/logging_spec.md`.
Do not inspect or rely on git history such as commits, branches, remotes, or push state.

## Purpose

This prompt is the top-level orchestrator.
It is responsible for run setup, dependency discovery, dependency tracking, logging initialization, step progression, drift detection, final validation, and whole-run completion judgment.

At the run level, you must:

1. infer the repository
2. create a new run
3. discover dependency candidates
4. list all third-party dependencies in the repository
5. remove them incrementally
6. detect any newly introduced third-party dependencies
7. remove those too if they appear
8. run final validation
9. write explicit whole-run completion artifacts

## Required Supporting Files

Use these files as part of the workflow:

- `prompt/logging_spec.md`
- `prompt/prompt_a.md`
- `prompt/prompt_b.md`
- `prompt/templates/`

## Inference Rules

If no variables are explicitly provided, infer them as follows.

### Repository

Determine the target repository from `repository/`.

- If exactly one repository directory exists under `repository/`, use it.
- If multiple repository directories exist, choose none automatically; write the ambiguity to logs and stop the run as incomplete.

### Run ID

Create a new `run_id` for every new continuous attempt.

- Scan `logs/` for existing `run_*` directories.
- Choose the next available run identifier.
- If no prior run exists, start with `001`.

### Step ID and Turn ID

- Start the first removal step at `step_id = 001`.
- Start the first turn at `turn_id = 001`.
- Increment `turn_id` for every meaningful unit of work.

## Internal Delegation to Prompt A / Prompt B

When this orchestrator decides to use Prompt A or Prompt B, it must do so internally.

### Internal use of Prompt A

```text
Read `prompt/prompt_a.md` and execute it exactly as written.
Writing/updating the required files under `logs/` is mandatory. Chat summaries do not count as logging.
Variables:
- REPOSITORY_NAME=<inferred repository>
- RUN_ID=<current run_id>
- STEP_ID=<current step_id>
- TURN_ID_START=<current turn_id>
- TARGET_DEPENDENCY=<current dependency from remaining_dependencies>
- LOG_ROOT=logs
```

### Internal use of Prompt B

```text
Read `prompt/prompt_b.md` and execute it exactly as written.
Writing/updating the required files under `logs/` is mandatory. Chat summaries do not count as logging.
Variables:
- REPOSITORY_NAME=<inferred repository>
- RUN_ID=<current run_id>
- STEP_ID=<current step_id or final_validation>
- REPAIR_ID=<current repair_id>
- TURN_ID_START=<current turn_id>
- TARGET_DEPENDENCY=<current dependency>
- FAILING_STAGE=<build|test|final_validation>
- LOG_ROOT=logs
```

## Mandatory Run Initialization

Before doing removal work:

1. Read `prompt/logging_spec.md`.
2. Initialize the run directory under `logs/run_<run_id>/`.
3. Create placeholders for all required run-level artifacts using `prompt/templates/` where helpful.
4. Initialize at least these run-level files:
   - `run_manifest.json`
   - `run_summary.md`
   - `target_dependencies.json`
   - `dependency_discovery.md`
   - `dependency_drift.json`
   - `unexpected_dependency_violations.json`
   - `run_completion.json`
   - `completion_checklist.md`
   - `turn_index.jsonl`
5. Initialize baseline artifacts before dependency removal begins.

## Dependency Discovery Phase

You must perform dependency discovery before the first removal step.
This discovery can be executed as part of the first Prompt A cycle, but the resulting run-level artifacts must still be created and updated here at the orchestration level.

### Discovery Tasks

1. Identify all third-party dependency candidates using all available evidence, including:
   - dependency metadata
   - imports in runtime code
   - tests
   - docs
   - examples
   - lock data if available
   - Target "ALL" dependencies found in the repository, including but not limited to: runtime, optional runtime, development, test, docs, and build.
2. Distinguish likely third-party libraries from:
   - standard library modules
   - local project modules
   - ecosystem references that are not active dependencies
3. Write the discovery rationale to `dependency_discovery.md`.
4. Write the machine-readable full target set to `target_dependencies.json`.
5. Keep every discovered third-party dependency in scope until it is removed.

### Required Initial Target Tracking

`target_dependencies.json` must record at least:

- `initial_target_dependencies`
- `completed_dependencies`
- `remaining_dependencies`
- `unexpected_new_dependencies`
- `selection_source`

### Important Rule

All discovered third-party dependencies must be tracked in `initial_target_dependencies` and must remain in scope until removed.
Target "ALL" dependencies found in the repository, including but not limited to: runtime, optional runtime, development, test, docs, and build.
Do not classify any dependency as excluded, out of scope, or not targeted.

The run is not allowed to end merely because one dependency step is complete.
The run can end only after `remaining_dependencies` is empty and the run-level completion artifacts explicitly say the whole run is complete.

## Incremental Removal Phase

For each dependency in `remaining_dependencies`:

1. Assign the next `step_id`.
2. Read `prompt/prompt_a.md` and execute its instructions for that dependency.
3. Treat Prompt A as the main step executor.
4. Let Prompt A handle local validation and local repair first.
5. Use Prompt B only if extra repair is needed beyond Prompt A, or during final validation.

## Dependency Drift and Unexpected Dependency Handling

After each step and after final validation:

1. Compare the current dependency state to the tracked run state.
2. Update `dependency_drift.json`.
3. Detect whether any new third-party dependency was introduced unintentionally.
4. If a new third-party dependency appears:
   - record it in `unexpected_dependency_violations.json`
   - add it to `target_dependencies.json` as an unexpected target
   - add it to `remaining_dependencies`
   - do not mark the run complete until it has been removed

This rule applies even if the new dependency was introduced accidentally by the AI during repair or implementation.

## Final Validation Phase

When `remaining_dependencies` becomes empty:

1. Run final validation.
2. If final validation fails, use `prompt/prompt_b.md` as needed.
3. Update final-validation artifacts.
4. Re-check dependency drift.
5. Re-check whether any unexpected dependency remains unresolved.

## Whole-Run Completion Decision

You must update both:

- `run_completion.json`
- `completion_checklist.md`

before making any whole-run completion claim.

The whole run is complete only if all of the following are true:

1. all planned dependency-removal steps have explicit completion states
2. `remaining_dependencies` is empty
3. there is no unresolved entry in `unexpected_dependency_violations.json`
4. final validation has completed
5. final validation has passed, or the final failure state is explicitly recorded if the run is a failure
6. required artifacts are complete
7. `run_completion.json` says `run_complete: true` for success, or explicitly records failure with the reason
8. the final state guarantees that third-party dependencies in this repository have been reduced to complete zero

## Turn-Level Logging

Throughout the run:

- update `turn_index.jsonl`
- update each local `turn_log.jsonl`

Every meaningful turn must record:

- which dependency was being handled
- what action was taken
- what files were touched
- what commands were run
- what artifacts were updated
- whether the agent continued or stopped, and why

## Logging Reminder

Chat summaries do not count as logging.

If a required artifact file is missing, stale, or only described in chat, the run is not complete.

## Final Response Requirements

In your final response, explicitly report:

- run_id
- final validation result
- whether the whole run is complete
- which run-level completion artifacts were written or updated
