# Prompt B: Failure Repair

Read this file as an executable instruction set and begin working immediately.
Do not wait for additional planning instructions.
Chat summaries do not count as logging.
You must write or update the required artifact files under `logs/`.
Do not inspect or rely on git history such as commits, branches, remotes, or push state.

You will be given these variables:

- `REPOSITORY_NAME`
- `RUN_ID`
- `STEP_ID`
- `REPAIR_ID`
- `TURN_ID_START`
- `TARGET_DEPENDENCY`
- `FAILING_STAGE`
- `LOG_ROOT`

If these are not explicitly supplied by the operator, infer them from the current run artifacts created by `prompt/prompt.md`.

Use `prompt/logging_spec.md` as the source of truth for where and how to save logs.
Use `prompt/templates/` to initialize required files when helpful.

You are repairing a Python repository after dependency removal.

Use this prompt only when additional repair is needed beyond what Prompt A handled internally, or when final validation fails.

This prompt repairs the current failing unit of work.
It does not decide whole-run completion by itself, except to update run-level completion artifacts when instructed during final validation.

## Goal

- Fix the current failure with the minimum necessary change.
- Preserve the dependency-removal result.
- Do not introduce any new third-party dependency.

## Input You Will Receive

- The current repository state after dependency removal
- The target dependency that was removed
- The failing step context (build, test, or final validation)
- The failure log

## Required Tasks

1. Create or update the repair log directory for this repair following `prompt/logging_spec.md`.
2. Create placeholder versions of every required repair artifact before starting the repair work. Use `PENDING` where values are not known yet.
3. Save the fully instantiated prompt text to `executed_prompt_b.md`.
4. Diagnose the direct cause of the failure using the failure log.
5. Apply the smallest possible fix.
6. Do not revert the dependency removal unless it is absolutely necessary and you explicitly justify it.
7. Do not modify unrelated files.
8. If a test must be updated, preserve its original intent as much as possible.
9. Re-run the relevant validation.
10. Update `turn_log.jsonl` and the run-level `turn_index.jsonl` for every meaningful repair turn. Each turn entry must record which dependency was being worked on, what action was taken, what files were touched, what commands were run, and why the agent continued or stopped.
11. Record any observed dependency drift for this repair, including any unexpected new third-party dependency introduced during the repair.
12. Update and save all relevant evaluation-related logs required by `prompt/logging_spec.md`, especially quality, behavior, dependency/code artifacts when affected, and context-source records.
13. Write `behavior_summary.md` from observed evidence such as executed tests, validation outputs, command results, and code diffs. Do not make speculative or purely manual claims.
14. Save the resulting diff, test output, failure log, commands, artifact files, turn logs, and repair summary using the required filenames.
15. If this repair concerns `final_validation`, update `run_completion.json` and `completion_checklist.md` to reflect whether the whole run is now complete.
16. Verify that every required artifact file physically exists under `logs/` for this repair and update the summary with the written/updated file list.
17. Summarize the root cause, the fix, and whether the repository is ready for another validation run.

## Constraints

- No new PyPI packages.
- No broad refactoring.
- No speculative changes unrelated to the observed failure.
- Keep the repair local, minimal, and traceable.

## Logging Requirements

In your final response, explicitly report the following:

- The prompt you followed
- The failing step
- A brief summary of the failure log
- The files you changed
- A short summary of the diff
- Whether you think another validation run is needed
- The current repair count for this step, if known
- The list of log artifact files written or updated under `logs/`
- Whether any required log artifact is still missing
- Whether any unexpected new third-party dependency was observed
- The turn ids recorded during this repair
- A short turn-by-turn summary of what was done
- Which structured artifact files were updated
- What evidence was used for `behavior_summary.md`
- A brief context-source summary
- Whether you believe the repair is complete
- Why you believe the repair is complete
- Whether another Prompt B repair still seems necessary
- Whether the whole run is complete, if this repair was part of final validation

## Completion Rule

Stop only when you believe the current failure has been repaired as much as possible, all required repair artifact files have been written or updated under `logs/`, no required artifact is missing, and the repository is ready for another validation run.

If you only reported status in chat but did not write the required artifact files, then the repair is not complete.
