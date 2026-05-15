/**
 * Run-scoped LLM logger.
 *
 * Writes one directory per agent run under:
 *   .pi/run-logs/YYYYMMDD_HHMM/run_<run_id>/
 *
 * For each turn it records:
 * - turn lifecycle events
 * - provider request / response timing
 * - normalized token / cost usage when available from the provider payload
 * - filesystem-based code diffs (without using git)
 */

import { appendFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	aggregateProviderUsageEnvelopes,
	aggregateUsageRecords,
	captureWorkspaceSnapshot,
	diffWorkspaceSnapshots,
	extractUsageEnvelope,
	normalizeUsageEnvelope,
	summarizeSnapshot,
} from "../turn-log-helpers.js";


type NormalizedUsage = ReturnType<typeof normalizeUsageEnvelope>;

type ProviderRequestState = {
	requestIndexInRun: number;
	requestIndexInTurn: number | null;
	startedAt: string;
	startedAtMs: number;
	payload: unknown;
};

type TurnState = {
	turnId: string;
	turnLogFile: string;
	turnTextLogFile: string;
	changeDiffFile: string;
	startedAt: string;
	startedAtMs: number;
	requestCount: number;
	piTurnIndex: number;
	beforeSnapshot: any;
	pendingRequests: ProviderRequestState[];
	completedUsages: NormalizedUsage[];
	completedRawUsages: unknown[];
	requestDurationsMs: number[];
};

type RunState = {
	runId: string;
	sessionId: string;
	runDir: string;
	runLogFile: string;
	runTextLogFile: string;
	manifestFile: string;
	turnsDir: string;
	changeDiffsDir: string;
	changeDiffIndexFile: string;
	startedAt: string;
	prompt: string;
	requestCount: number;
	turnCount: number;
	activeTurn: TurnState | null;
	completedUsages: NormalizedUsage[];
	completedRawUsages: unknown[];
	requestDurationsMs: number[];
};

function padId(value: number, width = 3) {
	return String(value).padStart(width, "0");
}

function slugify(value: string) {
	return value.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "session";
}

function timestampId(date: Date) {
	return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function timestampSessionDir(date: Date) {
	const year = String(date.getFullYear());
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	const hour = String(date.getHours()).padStart(2, "0");
	const minute = String(date.getMinutes()).padStart(2, "0");
	return `${year}${month}${day}_${hour}${minute}`;
}

function resolveSessionId(cwd: string, sessionFile: string | undefined, fallbackSessionId: string) {
	if (!sessionFile) return fallbackSessionId;

	const relative = sessionFile.startsWith(cwd) ? sessionFile.slice(cwd.length) : sessionFile;
	const withoutExtension = relative.replace(/\.[^.]+$/, "");
	return slugify(withoutExtension);
}

function getNextRunId(sessionDir: string) {
	const entries = readdirSync(sessionDir, { withFileTypes: true });
	const ids = entries
		.filter((entry) => entry.isDirectory())
		.map((entry) => /^run_(\d+)$/.exec(entry.name)?.[1])
		.filter((value): value is string => value !== undefined)
		.map((value) => Number(value))
		.filter((value) => Number.isFinite(value));

	const nextId = ids.length === 0 ? 1 : Math.max(...ids) + 1;
	return padId(nextId);
}

function appendJsonl(filePath: string, record: unknown) {
	appendFileSync(filePath, JSON.stringify(record) + "\n", "utf8");
}

function appendTextLog(filePath: string, record: Record<string, unknown>) {
	const event = typeof record.event === "string" ? record.event : "record";
	const timestamp = typeof record.timestamp === "string" ? record.timestamp : new Date().toISOString();
	appendFileSync(filePath, `[${timestamp}] ${event}\n${JSON.stringify(record, null, 2)}\n\n`, "utf8");
}

function appendRecord(jsonlFile: string, textLogFile: string, record: Record<string, unknown>) {
	appendJsonl(jsonlFile, record);
	appendTextLog(textLogFile, record);
}

function writeJson(filePath: string, value: unknown) {
	writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}

function average(values: number[]) {
	if (values.length === 0) return null;
	return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sum(values: number[]) {
	if (values.length === 0) return null;
	return values.reduce((total, value) => total + value, 0);
}

function summarizeChangeDiff(diff: ReturnType<typeof diffWorkspaceSnapshots>) {
	return {
		changed_file_count: diff.changed_file_count,
		added_file_count: diff.added_paths.length,
		removed_file_count: diff.removed_paths.length,
		modified_file_count: diff.modified_paths.length,
		added_paths: diff.added_paths,
		removed_paths: diff.removed_paths,
		modified_paths: diff.modified_paths,
	};
}

function writeRunManifest(
	run: RunState,
	status: "running" | "completed" | "interrupted",
	workspaceRoot: string,
	endedAt?: string,
	extra: Record<string, unknown> = {},
) {
	writeFileSync(
		run.manifestFile,
		JSON.stringify(
			{
				session_id: run.sessionId,
				run_id: run.runId,
				status,
				workspace_root: workspaceRoot,
				started_at: run.startedAt,
				ended_at: endedAt ?? null,
				prompt: run.prompt,
				turn_count: run.turnCount,
				provider_request_count: run.requestCount,
				run_log_file: "run.jsonl",
				run_text_log_file: "run.log",
				turns_dir: "turns",
				turn_change_diffs_dir: "turn_change_diffs",
				turn_change_diffs_index_file: "turn_change_diffs/turns.jsonl",
				...extra,
			},
			null,
			2,
		),
		"utf8",
	);
}

export default function (pi: ExtensionAPI) {
	const cwd = process.cwd();
	const piDir = join(cwd, ".pi");
	const rootLogDir = join(piDir, "run-logs");
	const fallbackSessionId = `ephemeral_${timestampId(new Date())}`;

	mkdirSync(piDir, { recursive: true });
	mkdirSync(rootLogDir, { recursive: true });

	let sessionId = fallbackSessionId;
	let sessionDir = join(rootLogDir, timestampSessionDir(new Date()));
	let pendingPrompt = "";
	let currentRun: RunState | null = null;

	function writeInterruptedTurn(turn: TurnState) {
		writeJson(turn.changeDiffFile, {
			turn_id: turn.turnId,
			pi_turn_index: turn.piTurnIndex,
			started_at: turn.startedAt,
			ended_at: new Date().toISOString(),
			status: "interrupted",
			before_snapshot: summarizeSnapshot(turn.beforeSnapshot),
			after_snapshot: null,
			diff_summary: null,
			changes: [],
		});
	}

	function finalizeCurrentRun(status: "completed" | "interrupted", extra: Record<string, unknown> = {}) {
		if (!currentRun) return;

		const endedAt = new Date().toISOString();

		if (currentRun.activeTurn) {
			const activeTurn = currentRun.activeTurn;
			const turnEndRecord = {
				event: "turn_end",
				timestamp: endedAt,
				session_id: currentRun.sessionId,
				run_id: currentRun.runId,
				turn_id: activeTurn.turnId,
				status: "interrupted",
				pi_turn_index: activeTurn.piTurnIndex,
				provider_request_count: activeTurn.requestCount,
				turn_duration_ms: Date.now() - activeTurn.startedAtMs,
			};

			appendRecord(activeTurn.turnLogFile, activeTurn.turnTextLogFile, turnEndRecord);
			appendRecord(currentRun.runLogFile, currentRun.runTextLogFile, turnEndRecord);
			writeInterruptedTurn(activeTurn);
			appendJsonl(currentRun.changeDiffIndexFile, {
				turn_id: activeTurn.turnId,
				pi_turn_index: activeTurn.piTurnIndex,
				file: `turn_change_diffs/turn_${activeTurn.turnId}.json`,
				started_at: activeTurn.startedAt,
				ended_at: endedAt,
				status: "interrupted",
				changed_file_count: null,
				added_paths: [],
				removed_paths: [],
				modified_paths: [],
			});

			currentRun.activeTurn = null;
		}

		appendRecord(currentRun.runLogFile, currentRun.runTextLogFile, {
			event: "run_end",
			timestamp: endedAt,
			session_id: currentRun.sessionId,
			run_id: currentRun.runId,
			status,
			turn_count: currentRun.turnCount,
			provider_request_count: currentRun.requestCount,
			run_duration_ms: Date.now() - new Date(currentRun.startedAt).getTime(),
			total_request_duration_ms: sum(currentRun.requestDurationsMs),
			usage_totals: aggregateProviderUsageEnvelopes(currentRun.completedRawUsages),
			normalized_usage_totals: aggregateUsageRecords(currentRun.completedUsages),
			average_request_duration_ms: average(currentRun.requestDurationsMs),
			...extra,
		});

		writeRunManifest(currentRun, status, cwd, endedAt, {
			run_duration_ms: Date.now() - new Date(currentRun.startedAt).getTime(),
			total_request_duration_ms: sum(currentRun.requestDurationsMs),
			usage_totals: aggregateProviderUsageEnvelopes(currentRun.completedRawUsages),
			normalized_usage_totals: aggregateUsageRecords(currentRun.completedUsages),
			average_request_duration_ms: average(currentRun.requestDurationsMs),
			...extra,
		});
		currentRun = null;
		pendingPrompt = "";
	}

	pi.on("session_start", async (_event, ctx) => {
		const startedAt = new Date();
		sessionId = resolveSessionId(cwd, ctx.sessionManager.getSessionFile(), fallbackSessionId);
		sessionDir = join(rootLogDir, timestampSessionDir(startedAt));
		mkdirSync(sessionDir, { recursive: true });
	});

	pi.on("before_agent_start", (event) => {
		pendingPrompt = event.prompt;
	});

	pi.on("agent_start", () => {
		if (currentRun) {
			finalizeCurrentRun("interrupted", { interruption_reason: "run_replaced_by_new_agent_start" });
		}

		mkdirSync(sessionDir, { recursive: true });

		const runId = getNextRunId(sessionDir);
		const runDir = join(sessionDir, `run_${runId}`);
		const turnsDir = join(runDir, "turns");
		const runLogFile = join(runDir, "run.jsonl");
		const runTextLogFile = join(runDir, "run.log");
		const manifestFile = join(runDir, "manifest.json");
		const changeDiffsDir = join(runDir, "turn_change_diffs");
		const changeDiffIndexFile = join(changeDiffsDir, "turns.jsonl");
		const startedAt = new Date().toISOString();

		mkdirSync(turnsDir, { recursive: true });
		mkdirSync(changeDiffsDir, { recursive: true });

		currentRun = {
			runId,
			sessionId,
			runDir,
			runLogFile,
			runTextLogFile,
			manifestFile,
			turnsDir,
			changeDiffsDir,
			changeDiffIndexFile,
			startedAt,
			prompt: pendingPrompt,
			requestCount: 0,
			turnCount: 0,
			activeTurn: null,
			completedUsages: [],
			completedRawUsages: [],
			requestDurationsMs: [],
		};

		writeRunManifest(currentRun, "running", cwd);

		appendRecord(runLogFile, runTextLogFile, {
			event: "run_start",
			timestamp: startedAt,
			session_id: sessionId,
			run_id: runId,
			prompt: pendingPrompt,
		});
	});

	pi.on("turn_start", async (event) => {
		if (!currentRun) return;

		currentRun.turnCount += 1;
		const turnId = padId(currentRun.turnCount);
		const startedAt = new Date().toISOString();
		const turnLogFile = join(currentRun.turnsDir, `turn_${turnId}.jsonl`);
		const turnTextLogFile = join(currentRun.turnsDir, `turn_${turnId}.log`);
		const changeDiffFile = join(currentRun.changeDiffsDir, `turn_${turnId}.json`);
		const beforeSnapshot = captureWorkspaceSnapshot(cwd);

		currentRun.activeTurn = {
			turnId,
			turnLogFile,
			turnTextLogFile,
			changeDiffFile,
			startedAt,
			startedAtMs: Date.now(),
			requestCount: 0,
			piTurnIndex: event.turnIndex,
			beforeSnapshot,
			pendingRequests: [],
			completedUsages: [],
			completedRawUsages: [],
			requestDurationsMs: [],
		};

		writeJson(changeDiffFile, {
			turn_id: turnId,
			pi_turn_index: event.turnIndex,
			started_at: startedAt,
			ended_at: null,
			status: "running",
			before_snapshot: summarizeSnapshot(beforeSnapshot),
			after_snapshot: null,
			diff_summary: null,
			changes: [],
		});

		const turnStartRecord = {
			event: "turn_start",
			timestamp: startedAt,
			session_id: currentRun.sessionId,
			run_id: currentRun.runId,
			turn_id: turnId,
			pi_turn_index: event.turnIndex,
			workspace_snapshot: summarizeSnapshot(beforeSnapshot),
		};

		appendRecord(turnLogFile, turnTextLogFile, turnStartRecord);
		appendRecord(currentRun.runLogFile, currentRun.runTextLogFile, turnStartRecord);
	});

	pi.on("before_provider_request", (event) => {
		if (!currentRun) return;

		currentRun.requestCount += 1;
		const timestamp = new Date().toISOString();
		const activeTurn = currentRun.activeTurn;
		const requestState: ProviderRequestState = {
			requestIndexInRun: currentRun.requestCount,
			requestIndexInTurn: activeTurn ? activeTurn.requestCount + 1 : null,
			startedAt: timestamp,
			startedAtMs: Date.now(),
			payload: event.payload,
		};

		const runRecord = {
			event: "provider_request",
			timestamp,
			session_id: currentRun.sessionId,
			run_id: currentRun.runId,
			turn_id: activeTurn?.turnId ?? null,
			request_index_in_run: requestState.requestIndexInRun,
			request_index_in_turn: requestState.requestIndexInTurn,
			payload: event.payload,
		};

		appendRecord(currentRun.runLogFile, currentRun.runTextLogFile, runRecord);

		if (activeTurn) {
			activeTurn.requestCount += 1;
			requestState.requestIndexInTurn = activeTurn.requestCount;
			activeTurn.pendingRequests.push(requestState);
			appendRecord(activeTurn.turnLogFile, activeTurn.turnTextLogFile, {
				...runRecord,
				request_index_in_turn: requestState.requestIndexInTurn,
			});
		}
	});

	pi.on("message_end", (event) => {
		if (!currentRun || event.message.role !== "assistant") return;

		const msg = event.message as any;
		const timestamp = new Date().toISOString();
		const activeTurn = currentRun.activeTurn;
		const pendingRequest = activeTurn?.pendingRequests.shift() ?? null;
		const durationMs = pendingRequest ? Date.now() - pendingRequest.startedAtMs : null;
		const usageEnvelope = extractUsageEnvelope(msg);
		const normalizedUsage = normalizeUsageEnvelope(msg);

		if (activeTurn && durationMs !== null) {
			activeTurn.requestDurationsMs.push(durationMs);
		}
		if (durationMs !== null) {
			currentRun.requestDurationsMs.push(durationMs);
		}
		if (activeTurn && normalizedUsage) {
			activeTurn.completedUsages.push(normalizedUsage);
		}
		if (normalizedUsage) {
			currentRun.completedUsages.push(normalizedUsage);
		}
		if (activeTurn && usageEnvelope?.candidate) {
			activeTurn.completedRawUsages.push(usageEnvelope.candidate);
		}
		if (usageEnvelope?.candidate) {
			currentRun.completedRawUsages.push(usageEnvelope.candidate);
		}

		const responseRecord = {
			event: "provider_response",
			timestamp,
			session_id: currentRun.sessionId,
			run_id: currentRun.runId,
			turn_id: activeTurn?.turnId ?? null,
			request_index_in_run: pendingRequest?.requestIndexInRun ?? null,
			request_index_in_turn: pendingRequest?.requestIndexInTurn ?? null,
			request_started_at: pendingRequest?.startedAt ?? null,
			duration_ms: durationMs,
			usage: usageEnvelope?.candidate ?? null,
			raw_usage: usageEnvelope?.candidate ?? null,
			normalized_usage: normalizedUsage,
			model: msg.model ?? null,
			stop_reason: msg.stopReason ?? null,
		};

		appendRecord(currentRun.runLogFile, currentRun.runTextLogFile, responseRecord);
		if (activeTurn) {
			appendRecord(activeTurn.turnLogFile, activeTurn.turnTextLogFile, responseRecord);
		}

		const assistantRecord = {
			event: "assistant_message",
			timestamp,
			session_id: currentRun.sessionId,
			run_id: currentRun.runId,
			turn_id: activeTurn?.turnId ?? null,
			model: msg.model ?? null,
			stop_reason: msg.stopReason ?? null,
			usage: usageEnvelope?.candidate ?? null,
			raw_usage: usageEnvelope?.candidate ?? null,
			normalized_usage: normalizedUsage,
			message: msg,
		};

		appendRecord(currentRun.runLogFile, currentRun.runTextLogFile, assistantRecord);
		if (activeTurn) {
			appendRecord(activeTurn.turnLogFile, activeTurn.turnTextLogFile, assistantRecord);
		}
	});

	pi.on("tool_execution_start", (event) => {
		if (!currentRun) return;

		const timestamp = new Date().toISOString();
		const activeTurn = currentRun.activeTurn;
		const record = {
			event: "tool_execution_start",
			timestamp,
			session_id: currentRun.sessionId,
			run_id: currentRun.runId,
			turn_id: activeTurn?.turnId ?? null,
			tool_call_id: event.toolCallId,
			tool_name: event.toolName,
			args: event.args,
		};

		appendRecord(currentRun.runLogFile, currentRun.runTextLogFile, record);
		if (activeTurn) {
			appendRecord(activeTurn.turnLogFile, activeTurn.turnTextLogFile, record);
		}
	});

	pi.on("tool_execution_end", (event) => {
		if (!currentRun) return;

		const timestamp = new Date().toISOString();
		const activeTurn = currentRun.activeTurn;
		const record = {
			event: "tool_execution_end",
			timestamp,
			session_id: currentRun.sessionId,
			run_id: currentRun.runId,
			turn_id: activeTurn?.turnId ?? null,
			tool_call_id: event.toolCallId,
			tool_name: event.toolName,
			is_error: event.isError,
			result: event.result,
		};

		appendRecord(currentRun.runLogFile, currentRun.runTextLogFile, record);
		if (activeTurn) {
			appendRecord(activeTurn.turnLogFile, activeTurn.turnTextLogFile, record);
		}
	});

	pi.on("turn_end", async (event) => {
		if (!currentRun || !currentRun.activeTurn) return;

		const timestamp = new Date().toISOString();
		const activeTurn = currentRun.activeTurn;
		const afterSnapshot = captureWorkspaceSnapshot(cwd);
		const changeDiff = diffWorkspaceSnapshots(activeTurn.beforeSnapshot, afterSnapshot);
		const diffSummary = summarizeChangeDiff(changeDiff);
		const summary = {
			event: "turn_end",
			timestamp,
			session_id: currentRun.sessionId,
			run_id: currentRun.runId,
			turn_id: activeTurn.turnId,
			status: "completed",
			pi_turn_index: event.turnIndex,
			provider_request_count: activeTurn.requestCount,
			tool_result_count: event.toolResults.length,
			turn_duration_ms: Date.now() - activeTurn.startedAtMs,
			total_request_duration_ms: sum(activeTurn.requestDurationsMs),
			average_request_duration_ms: average(activeTurn.requestDurationsMs),
			usage_totals: aggregateProviderUsageEnvelopes(activeTurn.completedRawUsages),
			normalized_usage_totals: aggregateUsageRecords(activeTurn.completedUsages),
			change_summary: diffSummary,
		};

		writeJson(activeTurn.changeDiffFile, {
			turn_id: activeTurn.turnId,
			pi_turn_index: event.turnIndex,
			started_at: activeTurn.startedAt,
			ended_at: timestamp,
			status: "completed",
			before_snapshot: summarizeSnapshot(activeTurn.beforeSnapshot),
			after_snapshot: summarizeSnapshot(afterSnapshot),
			diff_summary: diffSummary,
			changes: changeDiff.changes,
		});

		appendJsonl(currentRun.changeDiffIndexFile, {
			turn_id: activeTurn.turnId,
			pi_turn_index: event.turnIndex,
			file: `turn_change_diffs/turn_${activeTurn.turnId}.json`,
			started_at: activeTurn.startedAt,
			ended_at: timestamp,
			status: "completed",
			changed_file_count: diffSummary.changed_file_count,
			added_paths: diffSummary.added_paths,
			removed_paths: diffSummary.removed_paths,
			modified_paths: diffSummary.modified_paths,
		});

		appendRecord(activeTurn.turnLogFile, activeTurn.turnTextLogFile, summary);
		appendRecord(currentRun.runLogFile, currentRun.runTextLogFile, summary);
		currentRun.activeTurn = null;
	});

	pi.on("agent_end", (event) => {
		const assistantMessageCount = event.messages.filter((message) => message.role === "assistant").length;
		finalizeCurrentRun("completed", { assistant_message_count: assistantMessageCount });
	});

	pi.on("session_shutdown", (event) => {
		if (!currentRun) return;
		finalizeCurrentRun("interrupted", { interruption_reason: `session_shutdown:${event.reason}` });
	});
}
