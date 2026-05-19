# Title

Agentic Dependency Management in the Wild: How Far Are We? 

## Abstract

Software infrastructure is built upon a complex web of open-source software dependencies, known as library ecosystems. While these dependencies are essential for accelerating delivery, they can also create heavy `overreliance', leading to maintenance burdens such as frequent version updates, security vulnerabilities, and supply chain risks. Developers have traditionally relied on open source community-led maintenance to mitigate these burdens. However, the emergence of Agentic Software Engineering offers promising alternative solutions for developers.
In this emerging paper, our objective is to start initial explorations into how AI agents could be a solution to dependency management. Using a real-world scenario as a case study, we conduct initial experiments at repository scale to demonstrate agentic detection and systematic replacement of dependencies with generated code. We evaluate the agents' ability to discover dependencies (RQ1) and reimplement them in the local codebase (RQ2) for dependencies in the real-world Flask open source repository. Results show the potential of agentic dependency management to counter overreliance, with agents able to successfully remove, build, and test generated code in the local codebase. Our results also uncover several future lines of research, from which we suggest eight research questions for this era of agentic systems in software engineering.
Link to our replication dataset is at https://anonymous.4open.science/r/agentic-dependency-management/

## Repository Purpose

This repository stores the experimental support files for the ICSME 2026 study.
It contains pi coding-agent agents/helper files used for RQ1 and RQ2, and the
prompt set used specifically for RQ2 experiments.

The repository is organized so that the actual target project under experiment
is placed separately from the agent definitions, prompts, and logging
specifications.  In a typical RQ2 run, the working directory given to the agent
should contain the following sibling directories:

```text
.
├── repository/   # target Python repository to be modified by the RQ2 agent
├── prompt/       # RQ2 prompts and logging/templates
└── logs/         # RQ2 artifacts written by the agent during the experiment
```

The files in this repository provide reusable agent, prompt, and logging
support.  The `pi-mono/.pi/agents/` and `pi-mono/.pi/extensions/` directories are
used by both RQ1 and RQ2.  The `prompt/` directory is used specifically for RQ2.

## Directory Structure

```text
.
├── README.md
├── pi-mono/
│   └── .pi/
│       ├── agents/
│       │   ├── python-dependency-detector.md
│       │   └── python-dependency-remover.md
│       ├── extensions/
│       │   ├── primary-mode.ts
│       │   └── llm-run-loggers.ts
│       └── turn-log-helpers.js
└── prompt/
    ├── prompt.md
    ├── prompt_a.md
    ├── prompt_b.md
    ├── logging_spec.md
    └── templates/
```

## Directories

### `pi-mono/`

This directory stores pi-related agent definitions and helper files used by the
coding-agent environment.  These files are support infrastructure for the
experiments; they are not the target repository being analyzed or modified.

#### `pi-mono/.pi/agents/`

This directory contains pi agent definitions used for different research
questions.

- `pi-mono/.pi/agents/python-dependency-detector.md`
  - System prompt.
  - Used in **RQ1** experiment.

- `pi-mono/.pi/agents/python-dependency-remover.md`
  - System prompt.
  - Used in **RQ2** experiments.

#### `pi-mono/.pi/extensions/`

This directory contains pi extensions used during both RQ1 and RQ2 runs.

- `pi-mono/.pi/extensions/primary-mode.ts`
  - Loads agent definitions from `.pi/agents/*.md`.
  - Enables selecting the detector or remover agent as the active primary mode.
  - This is how the experiment switches between the RQ1 detector agent and the
    RQ2 remover agent.

- `pi-mono/.pi/extensions/llm-run-loggers.ts`
  - Records execution logs for the agent.
  - Used in both **RQ1** and **RQ2**.


### `prompt/`

This directory contains the prompt set used for the RQ2 experiment.  

#### `prompt/prompt.md`

Top-level orchestration prompt for the RQ2 experiment.

#### `prompt/prompt_a.md`

Dependency-removal prompt for one selected dependency.

#### `prompt/prompt_b.md`

Failure-repair prompt.

#### `prompt/logging_spec.md`

Logging specification for the experiment.

### `prompt/templates/`

Template files used to initialize required log artifacts.

The templates correspond to the artifact types defined in
`prompt/logging_spec.md`.