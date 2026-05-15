import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type ModeDefinition = {
	name: string;
	description?: string;
	mode?: string;
	tools: string[];
	systemPrompt: string;
	sourcePath: string;
};

type OriginalState = {
	tools: string[];
};

const STATE_TYPE = "primary-mode-state";
const OFF_ALIASES = new Set(["off", "none", "clear"]);

function parseFrontmatter(content: string): { metadata: Record<string, string>; body: string } {
	const normalized = content.replace(/\r\n/g, "\n");
	if (!normalized.startsWith("---\n")) {
		return { metadata: {}, body: normalized.trim() };
	}

	const end = normalized.indexOf("\n---\n", 4);
	if (end === -1) {
		return { metadata: {}, body: normalized.trim() };
	}

	const rawFrontmatter = normalized.slice(4, end);
	const body = normalized.slice(end + 5).trim();
	const metadata: Record<string, string> = {};

	for (const line of rawFrontmatter.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const separator = trimmed.indexOf(":");
		if (separator === -1) continue;
		const key = trimmed.slice(0, separator).trim();
		const value = trimmed.slice(separator + 1).trim();
		metadata[key] = value.replace(/^['\"]|['\"]$/g, "");
	}

	return { metadata, body };
}

function loadModes(cwd: string): Record<string, ModeDefinition> {
	const agentsDir = join(cwd, ".pi", "agents");
	if (!existsSync(agentsDir)) return {};

	const files = readdirSync(agentsDir)
		.filter((entry) => entry.endsWith(".md"))
		.sort();

	const modes: Record<string, ModeDefinition> = {};

	for (const fileName of files) {
		const sourcePath = join(agentsDir, fileName);
		const raw = readFileSync(sourcePath, "utf8");
		const { metadata, body } = parseFrontmatter(raw);
		const modeType = metadata.mode?.trim();
		if (modeType && modeType !== "primary") continue;

		const name = metadata.name?.trim() || basename(fileName, ".md");
		const tools = (metadata.tools || "")
			.split(",")
			.map((tool) => tool.trim())
			.filter(Boolean);

		modes[name] = {
			name,
			description: metadata.description?.trim(),
			mode: modeType,
			tools,
			systemPrompt: body,
			sourcePath,
		};
	}

	return modes;
}

function formatModeList(modes: Record<string, ModeDefinition>): string {
	const names = Object.keys(modes).sort();
	if (names.length === 0) return "(none)";
	return names.join(", ");
}

function buildModeOptionLabel(modeDef: ModeDefinition, isActive: boolean): string {
	const parts: string[] = [modeDef.name];
	if (isActive) parts.push("(active)");
	if (modeDef.description) parts.push(`- ${modeDef.description}`);
	return parts.join(" ");
}

function setStatus(ctx: ExtensionContext, activeModeName: string | undefined) {
	if (!ctx.hasUI) return;
	ctx.ui.setStatus(
		"primary-mode",
		activeModeName ? ctx.ui.theme.fg("accent", `mode:${activeModeName}`) : undefined,
	);
}

export default function primaryModeExtension(pi: ExtensionAPI) {
	let availableModes: Record<string, ModeDefinition> = {};
	let activeModeName: string | undefined;
	let activeMode: ModeDefinition | undefined;
	let originalState: OriginalState | undefined;

	function refreshModes(cwd: string) {
		availableModes = loadModes(cwd);
	}

	async function applyMode(name: string, modeDef: ModeDefinition, ctx: ExtensionContext): Promise<boolean> {
		refreshModes(ctx.cwd);

		if (activeModeName === undefined) {
			originalState = {
				tools: pi.getActiveTools(),
			};
		}

		if (modeDef.tools.length > 0) {
			const allToolNames = new Set(pi.getAllTools().map((tool) => tool.name));
			const validTools = modeDef.tools.filter((tool) => allToolNames.has(tool));
			const invalidTools = modeDef.tools.filter((tool) => !allToolNames.has(tool));

			if (invalidTools.length > 0 && ctx.hasUI) {
				ctx.ui.notify(`Mode ${name}: unknown tools ignored: ${invalidTools.join(", ")}`, "warning");
			}

			if (validTools.length > 0) {
				pi.setActiveTools(validTools);
			}
		}

		activeModeName = name;
		activeMode = modeDef;
		setStatus(ctx, activeModeName);
		return true;
	}

	async function clearMode(ctx: ExtensionContext) {
		activeModeName = undefined;
		activeMode = undefined;

		if (originalState) {
			pi.setActiveTools(originalState.tools);
		}

		originalState = undefined;

		setStatus(ctx, undefined);
	}

	pi.registerFlag("mode", {
		description: "Activate a primary mode from .pi/agents/*.md",
		type: "string",
	});

	pi.registerCommand("mode", {
		description: "Switch primary mode loaded from .pi/agents",
		handler: async (args, ctx) => {
			refreshModes(ctx.cwd);
			const raw = args?.trim();

			if (!raw) {
				if (ctx.hasUI) {
					const modeNames = Object.keys(availableModes).sort();
					const offLabel = activeModeName ? "off (clear active mode)" : "off";
					const options = [
						offLabel,
						...modeNames.map((name) => buildModeOptionLabel(availableModes[name], name === activeModeName)),
					];

					const selected = await ctx.ui.select("Select primary mode", options);
					if (!selected) return;

					if (selected === offLabel) {
						await clearMode(ctx);
						ctx.ui.notify("Primary mode cleared", "info");
						return;
					}

					const selectedName = selected.split(" ")[0];
					const selectedMode = availableModes[selectedName];
					if (!selectedMode) {
						ctx.ui.notify(`Unknown mode ${selectedName}. Available: ${formatModeList(availableModes)}`, "error");
						return;
					}

					await applyMode(selectedName, selectedMode, ctx);
					ctx.ui.notify(`Primary mode ${selectedName} activated`, "info");
					return;
				}

				const current = activeModeName ?? "(off)";
				const available = formatModeList(availableModes);
				if (ctx.hasUI) {
					ctx.ui.notify(`Current mode: ${current}. Available: ${available}`, "info");
				}
				return;
			}

			if (OFF_ALIASES.has(raw)) {
				await clearMode(ctx);
				if (ctx.hasUI) ctx.ui.notify("Primary mode cleared", "info");
				return;
			}

			const modeDef = availableModes[raw];
			if (!modeDef) {
				if (ctx.hasUI) {
					ctx.ui.notify(`Unknown mode ${raw}. Available: ${formatModeList(availableModes)}`, "error");
				}
				return;
			}

			await applyMode(raw, modeDef, ctx);
			if (ctx.hasUI) ctx.ui.notify(`Primary mode ${raw} activated`, "info");
		},
	});

	pi.on("before_agent_start", async (event) => {
		if (!activeMode?.systemPrompt.trim()) return;
		return {
			systemPrompt: `${event.systemPrompt}\n\n${activeMode.systemPrompt}`,
		};
	});

	pi.on("session_start", async (_event, ctx) => {
		refreshModes(ctx.cwd);

		const requestedMode = pi.getFlag("mode");
		if (typeof requestedMode === "string" && requestedMode.trim()) {
			const modeName = requestedMode.trim();
			if (OFF_ALIASES.has(modeName)) {
				await clearMode(ctx);
				return;
			}

			const modeDef = availableModes[modeName];
			if (modeDef) {
				await applyMode(modeName, modeDef, ctx);
				if (ctx.hasUI) ctx.ui.notify(`Primary mode ${modeName} activated`, "info");
			} else if (ctx.hasUI) {
				ctx.ui.notify(`Unknown mode ${modeName}. Available: ${formatModeList(availableModes)}`, "warning");
			}
			return;
		}

		const saved = ctx.sessionManager
			.getEntries()
			.filter((entry: { type: string; customType?: string }) => entry.type === "custom" && entry.customType === STATE_TYPE)
			.pop() as { data?: { name?: string } } | undefined;

		const savedName = saved?.data?.name?.trim();
		if (!savedName) {
			setStatus(ctx, activeModeName);
			return;
		}

		const modeDef = availableModes[savedName];
		if (!modeDef) {
			if (ctx.hasUI) {
				ctx.ui.notify(`Saved mode ${savedName} was not found in .pi/agents`, "warning");
			}
			setStatus(ctx, undefined);
			return;
		}

		await applyMode(savedName, modeDef, ctx);
	});

	pi.on("turn_start", async () => {
		if (activeModeName) {
			pi.appendEntry(STATE_TYPE, { name: activeModeName });
		}
	});
}
