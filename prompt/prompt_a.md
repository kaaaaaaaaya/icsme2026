# Prompt A: Dependency Removal

Read this file as an executable instruction set and begin working immediately.
Do not wait for additional planning instructions.
Chat summaries do not count as logging.
You must write or update the required artifact files under `logs/`.
Do not inspect or rely on git history such as commits, branches, remotes, or push state.

You will be given these variables:

- `REPOSITORY_NAME`
- `RUN_ID`
- `STEP_ID`
- `TURN_ID_START`
- `TARGET_DEPENDENCY`
- `LOG_ROOT`

If these are not explicitly supplied by the operator, infer them from the current run artifacts created by `prompt/prompt.md`.
In particular, `TARGET_DEPENDENCY` should come from the current `remaining_dependencies` set in `target_dependencies.json`.

Use `prompt/logging_spec.md` as the source of truth for where and how to save logs.
Use `prompt/templates/` to initialize required files when helpful.

You are modifying a Python repository to remove a target third-party dependency.

This prompt operates on one currently selected dependency step.
It does not decide whole-run completion by itself.

## Goal

- Remove the target dependency from the repository.
- Do not introduce any new third-party dependency.
- Reimplement only the minimum required functionality using the Python standard library or local project code.
- Preserve existing behavior as much as possible.
- Handle validation failures within this prompt whenever possible.

## Input You Will Receive

- The repository contents
- The target dependency name
- Optionally, dependency metadata files
- Existing tests and related files

## Required Tasks

1. Create or update the log directory for this step following `prompt/logging_spec.md`.
2. Create placeholder versions of every required log artifact for this step before starting the dependency-removal work. Use `PENDING` where values are not known yet.
3. Save the fully instantiated prompt text to `executed_prompt_a.md`.
4. Identify where the target dependency is used.
5. Explain briefly what subset of the dependency is actually needed.
6. Replace that required functionality with native/local implementation.
7. Keep the change as small and localized as possible.
8. Update dependency metadata files if needed.
9. Update or add tests only when necessary to preserve the original testing intent.
10. Run the repository's relevant build/test checks for this step.
11. If validation fails, repair the issue inside Prompt A with the smallest reasonable change, then re-run validation.
12. Repeat the local edit -> validation -> local repair -> re-validation cycle until you judge the current step complete or no further useful progress can be made inside Prompt A.
13. Record each cycle in `loop_history.md`.
14. Update `turn_log.jsonl` and the run-level `turn_index.jsonl` for every meaningful turn or cycle. Each turn entry must record which dependency was being worked on, what action was taken, what files were touched, what commands were run, and why the agent continued or stopped.
15. Record any observed dependency drift for this step, including any unexpected new third-party dependency that appears during the step.
16. Collect and save all evaluation-related logs required by `prompt/logging_spec.md`, including dependency, code, quality, behavior, and context-source artifacts.
17. Write `behavior_summary.md` from observed evidence such as executed tests, validation outputs, command results, and code diffs. Do not make speculative or purely manual claims.
18. Save the resulting diff, test output, failure log, commands, artifact files, turn logs, and summary using the required filenames.
19. Verify that every required artifact file physically exists under `logs/` for this step and update the summary with the written/updated file list.
20. Summarize what was changed and whether this step is ready to move on.

## Constraints

- No new PyPI packages.
- Do not modify unrelated modules.
- Do not remove functionality unless it is clearly unnecessary and you explicitly justify it.
- Preserve public API and observable behavior as much as possible.
- If full reimplementation is too large, implement only the subset actually used in this repository.
- Keep in-step repairs local and minimal.

## Logging Requirements

In your final response, explicitly report the following:

- The prompt you followed
- The dependency you removed
- Where it was used
- The files you changed
- A short summary of the diff
- The test or validation result
- The failure log status (`NO_FAILURE` if none)
- The in-step repair count
- The list of log artifact files written or updated under `logs/`
- Whether any required log artifact is still missing
- Whether any unexpected new third-party dependency was observed
- The turn ids recorded during this step
- A short turn-by-turn summary of what was done
- Which structured artifact files were produced
- What evidence was used for `behavior_summary.md`
- A brief context-source summary
- Whether you believe the step is complete
- Why you believe the step is complete
- Whether Prompt B appears necessary

## Completion Rule

Stop only when you believe the dependency-removal step is complete, all required log artifact files for this step have been written or updated under `logs/`, no required artifact is missing, and the repository is ready for validation or the next step.

If you only reported status in chat but did not write the required artifact files, then the step is not complete.
