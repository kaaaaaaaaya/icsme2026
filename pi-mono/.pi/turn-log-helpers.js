import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const DEFAULT_IGNORED_PATHS = [
	".git/",
	".pi/run-logs/",
	".pi/llm-queries.log",
];

const MAX_INLINE_FILE_BYTES = 200_000;

function toPosixPath(value) {
	return value.split(sep).join("/");
}

function shouldIgnorePath(relativePath, ignoredPaths) {
	for (const ignoredPath of ignoredPaths) {
		if (ignoredPath.endsWith("/")) {
			if (relativePath === ignoredPath.slice(0, -1) || relativePath.startsWith(ignoredPath)) {
				return true;
			}
			continue;
		}

		if (relativePath === ignoredPath) {
			return true;
		}
	}

	return false;
}

function isProbablyText(buffer) {
	for (const byte of buffer) {
		if (byte === 0) return false;
	}
	return true;
}

function sha256(buffer) {
	return createHash("sha256").update(buffer).digest("hex");
}

function splitLines(value) {
	if (value.length === 0) return [];
	return value.replace(/\r\n/g, "\n").split("\n");
}

function diffLines(beforeLines, afterLines) {
	const beforeCount = beforeLines.length;
	const afterCount = afterLines.length;
	const dp = Array.from({ length: beforeCount + 1 }, () => Array(afterCount + 1).fill(0));

	for (let beforeIndex = beforeCount - 1; beforeIndex >= 0; beforeIndex -= 1) {
		for (let afterIndex = afterCount - 1; afterIndex >= 0; afterIndex -= 1) {
			if (beforeLines[beforeIndex] === afterLines[afterIndex]) {
				dp[beforeIndex][afterIndex] = dp[beforeIndex + 1][afterIndex + 1] + 1;
			} else {
				dp[beforeIndex][afterIndex] = Math.max(dp[beforeIndex + 1][afterIndex], dp[beforeIndex][afterIndex + 1]);
			}
		}
	}

	const operations = [];
	let beforeIndex = 0;
	let afterIndex = 0;

	while (beforeIndex < beforeCount && afterIndex < afterCount) {
		if (beforeLines[beforeIndex] === afterLines[afterIndex]) {
			operations.push({ type: "context", text: beforeLines[beforeIndex] });
			beforeIndex += 1;
			afterIndex += 1;
			continue;
		}

		if (dp[beforeIndex + 1][afterIndex] >= dp[beforeIndex][afterIndex + 1]) {
			operations.push({ type: "remove", text: beforeLines[beforeIndex] });
			beforeIndex += 1;
		} else {
			operations.push({ type: "add", text: afterLines[afterIndex] });
			afterIndex += 1;
		}
	}

	while (beforeIndex < beforeCount) {
		operations.push({ type: "remove", text: beforeLines[beforeIndex] });
		beforeIndex += 1;
	}

	while (afterIndex < afterCount) {
		operations.push({ type: "add", text: afterLines[afterIndex] });
		afterIndex += 1;
	}

	return operations;
}

function buildHunks(operations, context = 3) {
	const changeIndexes = operations
		.map((operation, index) => ({ operation, index }))
		.filter(({ operation }) => operation.type !== "context")
		.map(({ index }) => index);

	if (changeIndexes.length === 0) return [];

	const ranges = [];
	for (const changeIndex of changeIndexes) {
		const start = Math.max(0, changeIndex - context);
		const end = Math.min(operations.length - 1, changeIndex + context);
		const previousRange = ranges[ranges.length - 1];

		if (previousRange && start <= previousRange.end + 1) {
			previousRange.end = Math.max(previousRange.end, end);
		} else {
			ranges.push({ start, end });
		}
	}

	const hunks = [];
	let beforeCursor = 1;
	let afterCursor = 1;

	for (let operationIndex = 0; operationIndex < operations.length; operationIndex += 1) {
		const operation = operations[operationIndex];
		const range = ranges.find((candidate) => candidate.start === operationIndex);
		if (!range) {
			if (operation.type !== "add") beforeCursor += 1;
			if (operation.type !== "remove") afterCursor += 1;
			continue;
		}

		const hunkBeforeStart = beforeCursor;
		const hunkAfterStart = afterCursor;
		let hunkBeforeLength = 0;
		let hunkAfterLength = 0;

		const lines = [];
		for (let index = range.start; index <= range.end; index += 1) {
			const line = operations[index];
			lines.push(line);
			if (line.type !== "add") hunkBeforeLength += 1;
			if (line.type !== "remove") hunkAfterLength += 1;
		}

		hunks.push({
			before_start: hunkBeforeStart,
			before_length: hunkBeforeLength,
			after_start: hunkAfterStart,
			after_length: hunkAfterLength,
			lines,
		});

		for (let index = range.start; index <= range.end; index += 1) {
			const line = operations[index];
			if (line.type !== "add") beforeCursor += 1;
			if (line.type !== "remove") afterCursor += 1;
		}

		operationIndex = range.end;
	}

	return hunks;
}

function summarizeLineDiff(beforeContent, afterContent) {
	const beforeLines = splitLines(beforeContent ?? "");
	const afterLines = splitLines(afterContent ?? "");
	const operations = diffLines(beforeLines, afterLines);
	const addedLineCount = operations.filter((operation) => operation.type === "add").length;
	const removedLineCount = operations.filter((operation) => operation.type === "remove").length;

	return {
		before_line_count: beforeLines.length,
		after_line_count: afterLines.length,
		added_line_count: addedLineCount,
		removed_line_count: removedLineCount,
		changed_line_count: addedLineCount + removedLineCount,
		hunks: buildHunks(operations),
	};
}

function walkSnapshot(rootDir, currentDir, ignoredPaths, maxInlineFileBytes, files) {
	for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
		const absolutePath = join(currentDir, entry.name);
		const relativePath = toPosixPath(relative(rootDir, absolutePath));

		if (shouldIgnorePath(relativePath, ignoredPaths)) {
			continue;
		}

		if (entry.isDirectory()) {
			walkSnapshot(rootDir, absolutePath, ignoredPaths, maxInlineFileBytes, files);
			continue;
		}

		if (!entry.isFile()) continue;

		const stats = statSync(absolutePath);
		const buffer = readFileSync(absolutePath);
		const textFile = isProbablyText(buffer);
		const inlineContent = textFile && buffer.length <= maxInlineFileBytes ? buffer.toString("utf8") : undefined;

		files.push({
			path: relativePath,
			size: stats.size,
			mtime_ms: stats.mtimeMs,
			sha256: sha256(buffer),
			kind: textFile ? "text" : "binary",
			content: inlineContent,
			line_count: typeof inlineContent === "string" ? splitLines(inlineContent).length : null,
		});
	}

	files.sort((left, right) => left.path.localeCompare(right.path));
}

export function captureWorkspaceSnapshot(rootDir, options = {}) {
	const ignoredPaths = [...DEFAULT_IGNORED_PATHS, ...(options.ignoredPaths ?? [])].map((value) => toPosixPath(value));
	const maxInlineFileBytes = options.maxInlineFileBytes ?? MAX_INLINE_FILE_BYTES;
	const files = [];
	walkSnapshot(rootDir, rootDir, ignoredPaths, maxInlineFileBytes, files);

	return {
		captured_at: new Date().toISOString(),
		root_dir: rootDir,
		ignored_paths: ignoredPaths,
		max_inline_file_bytes: maxInlineFileBytes,
		file_count: files.length,
		files,
	};
}

export function summarizeSnapshot(snapshot) {
	return {
		captured_at: snapshot.captured_at,
		file_count: snapshot.file_count,
		paths: snapshot.files.map((file) => file.path),
	};
}

export function diffWorkspaceSnapshots(beforeSnapshot, afterSnapshot) {
	const beforeByPath = new Map(beforeSnapshot.files.map((file) => [file.path, file]));
	const afterByPath = new Map(afterSnapshot.files.map((file) => [file.path, file]));
	const allPaths = Array.from(new Set([...beforeByPath.keys(), ...afterByPath.keys()])).sort();
	const changes = [];

	for (const filePath of allPaths) {
		const beforeFile = beforeByPath.get(filePath) ?? null;
		const afterFile = afterByPath.get(filePath) ?? null;

		if (!beforeFile && afterFile) {
			changes.push({
				path: filePath,
				status: "added",
				kind: afterFile.kind,
				before: null,
				after: afterFile,
				line_diff:
					afterFile.kind === "text" && typeof afterFile.content === "string"
						? summarizeLineDiff("", afterFile.content)
						: null,
			});
			continue;
		}

		if (beforeFile && !afterFile) {
			changes.push({
				path: filePath,
				status: "removed",
				kind: beforeFile.kind,
				before: beforeFile,
				after: null,
				line_diff:
					beforeFile.kind === "text" && typeof beforeFile.content === "string"
						? summarizeLineDiff(beforeFile.content, "")
						: null,
			});
			continue;
		}

		if (!beforeFile || !afterFile) continue;
		if (beforeFile.sha256 === afterFile.sha256 && beforeFile.kind === afterFile.kind) continue;

		changes.push({
			path: filePath,
			status: "modified",
			kind: afterFile.kind,
			before: beforeFile,
			after: afterFile,
			line_diff:
				beforeFile.kind === "text" &&
				afterFile.kind === "text" &&
				typeof beforeFile.content === "string" &&
				typeof afterFile.content === "string"
					? summarizeLineDiff(beforeFile.content, afterFile.content)
					: null,
		});
	}

	return {
		before_file_count: beforeSnapshot.file_count,
		after_file_count: afterSnapshot.file_count,
		changed_file_count: changes.length,
		added_paths: changes.filter((change) => change.status === "added").map((change) => change.path),
		removed_paths: changes.filter((change) => change.status === "removed").map((change) => change.path),
		modified_paths: changes.filter((change) => change.status === "modified").map((change) => change.path),
		changes,
	};
}

function firstNumber(values) {
	for (const value of values) {
		if (typeof value === "number" && Number.isFinite(value)) return value;
		if (typeof value === "string" && value.trim() !== "") {
			const parsed = Number(value);
			if (Number.isFinite(parsed)) return parsed;
		}
	}

	return null;
}

function pickUsageValue(source, aliases) {
	if (!source || typeof source !== "object") return null;
	return firstNumber(aliases.map((alias) => source[alias]));
}

function pickNestedUsageValue(source, paths) {
	if (!source || typeof source !== "object") return null;
	return firstNumber(
		paths.map((path) => {
			let current = source;
			for (const segment of path) {
				if (!current || typeof current !== "object") return null;
				current = current[segment];
			}
			return current;
		}),
	);
}

export function normalizeUsageEnvelope(message) {
	const candidates = [
		["usage", message?.usage],
		["tokenUsage", message?.tokenUsage],
		["providerUsage", message?.providerUsage],
		["metadata.usage", message?.metadata?.usage],
		["providerMetadata.usage", message?.providerMetadata?.usage],
		["raw.usage", message?.raw?.usage],
		["message", message],
	];

	const extracted = extractUsageEnvelope(message, candidates);
	if (!extracted) return null;

	const { sourceName, candidate } = extracted;
	const inputTokens =
		pickUsageValue(candidate, ["input_tokens", "inputTokens", "prompt_tokens", "promptTokens", "request_tokens", "input"]);
	const outputTokens = pickUsageValue(candidate, [
		"output_tokens",
		"outputTokens",
		"completion_tokens",
		"completionTokens",
		"response_tokens",
		"output",
	]);
	const totalTokens = pickUsageValue(candidate, ["total_tokens", "totalTokens"]);
	const cachedInputTokens = pickUsageValue(candidate, [
		"cached_input_tokens",
		"cachedInputTokens",
		"cache_read_input_tokens",
		"cacheRead",
	]);
	const reasoningTokens = pickUsageValue(candidate, ["reasoning_tokens", "reasoningTokens", "thinking_tokens", "thinkingTokens"]);
	const inputCostUsd = firstNumber([
		pickUsageValue(candidate, ["input_cost_usd", "inputCostUsd"]),
		pickNestedUsageValue(candidate, [["cost", "input"]]),
	]);
	const outputCostUsd = firstNumber([
		pickUsageValue(candidate, ["output_cost_usd", "outputCostUsd"]),
		pickNestedUsageValue(candidate, [["cost", "output"]]),
	]);
	const totalCostUsd = firstNumber([
		pickUsageValue(candidate, ["total_cost_usd", "totalCostUsd", "cost_usd", "costUsd", "cost"]),
		pickNestedUsageValue(candidate, [["cost", "total"]]),
	]);

	return {
		input_tokens: inputTokens,
		output_tokens: outputTokens,
		total_tokens: totalTokens ?? (inputTokens !== null || outputTokens !== null ? (inputTokens ?? 0) + (outputTokens ?? 0) : null),
		cached_input_tokens: cachedInputTokens,
		reasoning_tokens: reasoningTokens,
		input_cost_usd: inputCostUsd,
		output_cost_usd: outputCostUsd,
		total_cost_usd:
			totalCostUsd ?? (inputCostUsd !== null || outputCostUsd !== null ? (inputCostUsd ?? 0) + (outputCostUsd ?? 0) : null),
		source: sourceName,
	};
}

function resolveUsageCandidate(value) {
	if (!value || typeof value !== "object") return null;
	return extractUsageEnvelope(value)?.candidate ?? value;
}

export function normalizeProviderUsageEnvelope(value) {
	const candidate = resolveUsageCandidate(value);
	if (!candidate || typeof candidate !== "object") return null;

	const input = pickUsageValue(candidate, ["input", "input_tokens", "inputTokens", "prompt_tokens", "promptTokens", "request_tokens"]);
	const output = pickUsageValue(candidate, ["output", "output_tokens", "outputTokens", "completion_tokens", "completionTokens", "response_tokens"]);
	const cacheRead = pickUsageValue(candidate, ["cacheRead", "cached_input_tokens", "cachedInputTokens", "cache_read_input_tokens"]);
	const cacheWrite = pickUsageValue(candidate, ["cacheWrite"]);
	const totalTokens = pickUsageValue(candidate, ["totalTokens", "total_tokens", "totalTokens"]);
	const costInput = firstNumber([
		pickNestedUsageValue(candidate, [["cost", "input"]]),
		pickUsageValue(candidate, ["input_cost_usd", "inputCostUsd"]),
	]);
	const costOutput = firstNumber([
		pickNestedUsageValue(candidate, [["cost", "output"]]),
		pickUsageValue(candidate, ["output_cost_usd", "outputCostUsd"]),
	]);
	const costCacheRead = pickNestedUsageValue(candidate, [["cost", "cacheRead"]]);
	const costCacheWrite = pickNestedUsageValue(candidate, [["cost", "cacheWrite"]]);
	const costTotal = firstNumber([
		pickNestedUsageValue(candidate, [["cost", "total"]]),
		pickUsageValue(candidate, ["total_cost_usd", "totalCostUsd", "cost_usd", "costUsd", "cost"]),
	]);

	const hasValue = [input, output, cacheRead, cacheWrite, totalTokens, costInput, costOutput, costCacheRead, costCacheWrite, costTotal].some(
		(entry) => entry !== null,
	);
	if (!hasValue) return null;

	return {
		input,
		output,
		cacheRead,
		cacheWrite,
		totalTokens: totalTokens ?? (input !== null || output !== null || cacheRead !== null || cacheWrite !== null ? (input ?? 0) + (output ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0) : null),
		cost: {
			input: costInput,
			output: costOutput,
			cacheRead: costCacheRead,
			cacheWrite: costCacheWrite,
			total:
				costTotal ??
				(costInput !== null || costOutput !== null || costCacheRead !== null || costCacheWrite !== null
					? (costInput ?? 0) + (costOutput ?? 0) + (costCacheRead ?? 0) + (costCacheWrite ?? 0)
					: null),
		},
	};
}

export function extractUsageEnvelope(message, existingCandidates) {
	const candidates =
		existingCandidates ??
		[
			["usage", message?.usage],
			["tokenUsage", message?.tokenUsage],
			["providerUsage", message?.providerUsage],
			["metadata.usage", message?.metadata?.usage],
			["providerMetadata.usage", message?.providerMetadata?.usage],
			["raw.usage", message?.raw?.usage],
			["message", message],
		];

	for (const [sourceName, candidate] of candidates) {
		if (!candidate || typeof candidate !== "object") continue;

		const inputTokens =
			pickUsageValue(candidate, ["input_tokens", "inputTokens", "prompt_tokens", "promptTokens", "request_tokens", "input"]);
		const outputTokens = pickUsageValue(candidate, [
			"output_tokens",
			"outputTokens",
			"completion_tokens",
			"completionTokens",
			"response_tokens",
			"output",
		]);
		const totalTokens = pickUsageValue(candidate, ["total_tokens", "totalTokens"]);
		const cachedInputTokens = pickUsageValue(candidate, [
			"cached_input_tokens",
			"cachedInputTokens",
			"cache_read_input_tokens",
			"cacheRead",
		]);
		const reasoningTokens = pickUsageValue(candidate, ["reasoning_tokens", "reasoningTokens", "thinking_tokens", "thinkingTokens"]);
		const inputCostUsd = firstNumber([
			pickUsageValue(candidate, ["input_cost_usd", "inputCostUsd"]),
			pickNestedUsageValue(candidate, [["cost", "input"]]),
		]);
		const outputCostUsd = firstNumber([
			pickUsageValue(candidate, ["output_cost_usd", "outputCostUsd"]),
			pickNestedUsageValue(candidate, [["cost", "output"]]),
		]);
		const totalCostUsd = firstNumber([
			pickUsageValue(candidate, ["total_cost_usd", "totalCostUsd", "cost_usd", "costUsd", "cost"]),
			pickNestedUsageValue(candidate, [["cost", "total"]]),
		]);

		const hasValue = [
			inputTokens,
			outputTokens,
			totalTokens,
			cachedInputTokens,
			reasoningTokens,
			inputCostUsd,
			outputCostUsd,
			totalCostUsd,
		].some((value) => value !== null);

		if (!hasValue) continue;

		return { sourceName, candidate };
	}

	return null;
}

export function aggregateUsageRecords(usages) {
	const totals = {
		input_tokens: 0,
		output_tokens: 0,
		total_tokens: 0,
		cached_input_tokens: 0,
		reasoning_tokens: 0,
		input_cost_usd: 0,
		output_cost_usd: 0,
		total_cost_usd: 0,
	};

	const seen = new Set();
	for (const usage of usages) {
		if (!usage) continue;
		for (const key of Object.keys(totals)) {
			const value = usage[key];
			if (typeof value === "number" && Number.isFinite(value)) {
				totals[key] += value;
				seen.add(key);
			}
		}
	}

	return Object.fromEntries(
		Object.entries(totals).map(([key, value]) => [key, seen.has(key) ? value : null]),
	);
}

export function aggregateProviderUsageEnvelopes(usages) {
	const totals = {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
	};
	const costTotals = {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		total: 0,
	};
	const seen = new Set();
	const seenCost = new Set();

	for (const usage of usages) {
		const normalized = normalizeProviderUsageEnvelope(usage);
		if (!normalized) continue;

		for (const key of Object.keys(totals)) {
			const value = normalized[key];
			if (typeof value === "number" && Number.isFinite(value)) {
				totals[key] += value;
				seen.add(key);
			}
		}

		for (const key of Object.keys(costTotals)) {
			const value = normalized.cost[key];
			if (typeof value === "number" && Number.isFinite(value)) {
				costTotals[key] += value;
				seenCost.add(key);
			}
		}
	}

	return {
		input: seen.has("input") ? totals.input : null,
		output: seen.has("output") ? totals.output : null,
		cacheRead: seen.has("cacheRead") ? totals.cacheRead : null,
		cacheWrite: seen.has("cacheWrite") ? totals.cacheWrite : null,
		totalTokens: seen.has("totalTokens") ? totals.totalTokens : null,
		cost: {
			input: seenCost.has("input") ? costTotals.input : null,
			output: seenCost.has("output") ? costTotals.output : null,
			cacheRead: seenCost.has("cacheRead") ? costTotals.cacheRead : null,
			cacheWrite: seenCost.has("cacheWrite") ? costTotals.cacheWrite : null,
			total: seenCost.has("total") ? costTotals.total : null,
		},
	};
}
