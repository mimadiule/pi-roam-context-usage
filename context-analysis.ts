// What a conversation's context holds, when it changed, and how it grew: pure functions over the view's entries, no
// React and no page. The estimates mirror pi-ai's measure (plugins/transcript/conversation-figures.ts in Pi Roam):
// a message counts its text, thinking, tool arguments and tool output at 3.5 characters a token and an image as 4800
// characters. The measured steps are the usage each answer reported.

import type { AssistantMessage, EntryRecord } from "@earendil-works/pi-roam/v1/web";

/** One model message, as entries carry them. */
type Message = NonNullable<EntryRecord["model"]>[number];

/** pi-ai's `Usage`: tokens by kind and their cost in dollars. */
export type Usage = AssistantMessage["usage"];

/** pi-ai's characters per token, and an image's characters (`utils/estimate.ts`). */
export const CHARS_PER_TOKEN = 3.5;
export const IMAGE_CHARS = 4800;

/** Durable leaves these answers out of the model's context (`EXCLUDED_STOP_REASONS`). */
const EXCLUDED: ReadonlySet<string> = new Set(["aborted", "error", "deferred"]);

/** The kinds of thing a context is made of, in the order the bars show them. */
export const CATEGORY_KEYS = [
	"system",
	"skills",
	"tools",
	"mcp",
	"user",
	"assistant",
	"thinking",
	"calls",
	"results",
	"images",
] as const;

/** One kind of thing a context is made of. */
export type CategoryKey = (typeof CATEGORY_KEYS)[number];

/** One thing in the context: a prompt part, a section, a tool schema, a message, a call, a result, an image. */
export type Item = {
	readonly id: string;
	readonly category: CategoryKey;
	readonly title: string;
	readonly subtitle: string | undefined;
	readonly chars: number;
	readonly tokens: number;
	readonly text: string;
	readonly entryId: number;
	readonly timestamp: number | undefined;
	readonly isError: boolean | undefined;
};

/** One category's share of the context. */
export type CategoryStat = {
	readonly key: CategoryKey;
	readonly tokens: number;
	readonly chars: number;
	readonly items: number;
};

/** A prompt section in force, as the system entries of the context left it. */
export type SectionInEffect = {
	readonly key: string;
	readonly text: string;
	readonly tokens: number;
	/** Set again after the entry that declared it, or declared after the leading system entry. */
	readonly updated: boolean;
};

/** A tool declaration in force, as the system entries of the context left it. */
export type ToolInEffect = {
	readonly name: string;
	readonly description: string;
	readonly parameters: unknown;
	readonly tokens: number;
	readonly entryId: number;
};

/** The makeup of a context at one moment (live, or after a step). */
export type Breakdown = {
	/** The entries whose messages the context holds, oldest first (a head marker's kept entries, then the entries after it). */
	readonly entries: readonly EntryRecord[];
	readonly items: readonly Item[];
	readonly categories: readonly CategoryStat[];
	/** The estimated tokens of everything the context holds. */
	readonly tokens: number;
	readonly chars: number;
	readonly messages: number;
	readonly images: number;
	/** The newest head marker in force (a compaction's summary, a reset), if any. */
	readonly marker: EntryRecord | undefined;
};

/** A request's measured context, or the live context's estimate. */
export type Step = {
	/** The step's ordinal, from 1. */
	readonly index: number;
	/** The entry whose answer reported the usage (the newest entry held, for the live step). */
	readonly entryId: number;
	readonly tokens: number;
	readonly kind: "measured" | "live";
	readonly usage: Usage | undefined;
	readonly model: string | undefined;
	readonly provider: string | undefined;
	readonly timestamp: number | undefined;
};

/** A moment the context changed. */
export type ContextEvent = {
	readonly id: string;
	readonly kind: "compact" | "reset" | "prompt" | "model" | "error";
	/** The entry it belongs to. */
	readonly entryId: number;
	readonly detail: string;
	/** How many tokens it added (positive) or reclaimed (negative); undefined when unknown. */
	readonly deltaTokens: number | undefined;
	readonly timestamp: number | undefined;
};

/** `chars` characters as tokens, rounded up (pi-ai's estimate). */
export function tokensOfChars(chars: number): number {
	return Math.ceil(chars / CHARS_PER_TOKEN);
}

/** A request's context as its usage measured it (pi-ai's `calculateContextTokens`). */
export function contextTokens(usage: Usage): number {
	return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}

/** The messages an entry contributes to the model's context: its answers of an excluded stop reason left out. */
function contributed(messages: readonly Message[]): readonly Message[] {
	return messages.some((message) => message.role === "assistant" && EXCLUDED.has(message.stopReason))
		? messages.filter((message) => message.role !== "assistant" || !EXCLUDED.has(message.stopReason))
		: messages;
}

/** The entries whose messages the context holds: a head marker's kept entries, then the entries from the marker on. */
function activeContext(entries: readonly EntryRecord[]): {
	readonly entries: readonly EntryRecord[];
	readonly marker: EntryRecord | undefined;
} {
	for (let index = entries.length - 1; index >= 0; index--) {
		const marker = entries[index]!;
		if (marker.head !== undefined) {
			const head = marker.head;
			const kept = entries.slice(0, index).filter((entry) => entry.id >= head && entry.head === undefined);
			return { entries: [...kept, ...entries.slice(index)], marker };
		}
	}
	return { entries, marker: undefined };
}

/** The text of a message's content: its text blocks joined, a string as it is. */
function textOf(content: string | readonly { readonly type: string; readonly text?: string }[]): string {
	if (typeof content === "string") return content;
	const parts: string[] = [];
	for (const block of content) if (block.type === "text" && block.text !== undefined) parts.push(block.text);
	return parts.join("\n");
}

/** How many image blocks a message's content holds. */
function imagesOf(content: string | readonly { readonly type: string }[]): number {
	if (typeof content === "string") return 0;
	let count = 0;
	for (const block of content) if (block.type === "image") count++;
	return count;
}

/** Whether a tool's name marks it as an MCP server's tool (a `mcp` segment among the `__`-separated parts). */
export function isMcpTool(name: string): boolean {
	return name.split("__").some((segment) => segment.toLowerCase() === "mcp");
}

/** What a tool's name says of where it comes from: an MCP server's tool, or the plugin namespace before the name. */
function toolSubtitle(name: string): string {
	const segments = name.split("__");
	if (isMcpTool(name)) return "tool schema · MCP";
	return segments.length > 1 ? `tool schema · ${segments[0]}` : "tool schema";
}

/** The first line of `text`, cut to `max` characters; `fallback` when it is empty. */
function preview(text: string, fallback: string, max = 64): string {
	const line = text.trim().split("\n", 1)[0]?.trim() ?? "";
	if (line.length === 0) return fallback;
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** `value` as JSON for its length and its text, as pi-ai's `safeJsonStringify` writes it. */
function jsonOf(value: unknown, pretty = false): string {
	try {
		return (pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value)) ?? "undefined";
	} catch {
		return "[unserializable]";
	}
}

/** What names a tool reference in `toolsRemoved` (`ToolReference`, a name or an object carrying one). */
function toolNameOf(reference: unknown): string | undefined {
	if (typeof reference === "string") return reference;
	if (reference !== null && typeof reference === "object" && "name" in reference) {
		const name = (reference as { readonly name?: unknown }).name;
		if (typeof name === "string") return name;
	}
	return undefined;
}

/** What a tool declaration carries (`Tool` in pi-ai: name, description, parameters). */
function toolOf(
	value: unknown,
): { readonly name: string; readonly description: string; readonly parameters: unknown } | undefined {
	if (value === null || typeof value !== "object" || !("name" in value)) return undefined;
	const record = value as { readonly name?: unknown; readonly description?: unknown; readonly parameters?: unknown };
	if (typeof record.name !== "string") return undefined;
	return {
		name: record.name,
		description: typeof record.description === "string" ? record.description : "",
		parameters: record.parameters,
	};
}

/**
 * What the entries a context holds are made of: the prompt in effect (base text, sections, tool schemas, replayed from
 * the system messages in order) and every message's parts with their estimated tokens.
 */
export function analyzeContext(entries: readonly EntryRecord[], options?: { readonly upto?: number }): Breakdown {
	const limited = options?.upto === undefined ? entries : entries.filter((entry) => entry.id <= options.upto!);
	const { entries: active, marker } = activeContext(limited);
	const items: Item[] = [];
	const sections = new Map<string, { text: string; updated: boolean }>();
	const tools = new Map<string, ToolInEffect>();
	let messages = 0;
	let images = 0;
	let sequence = 0;
	const push = (item: Omit<Item, "id" | "category"> & { readonly category: CategoryKey }) => {
		items.push({ ...item, id: `${item.category}-${item.entryId}-${sequence++}` });
	};
	const pushImage = (entry: EntryRecord, timestamp: number | undefined, source: string) => {
		images++;
		push({
			category: "images",
			title: source,
			subtitle: `entry ${entry.id}`,
			chars: IMAGE_CHARS,
			tokens: tokensOfChars(IMAGE_CHARS),
			text: `[image] ${source}`,
			entryId: entry.id,
			timestamp,
			isError: undefined,
		});
	};
	for (const entry of active) {
		for (const message of contributed(entry.model ?? [])) {
			messages++;
			switch (message.role) {
				case "system": {
					const content = textOf(message.content);
					if (content.length > 0) {
						push({
							category: "system",
							title: preview(content, "System instructions"),
							subtitle: "instructions",
							chars: content.length,
							tokens: tokensOfChars(content.length),
							text: content,
							entryId: entry.id,
							timestamp: message.timestamp,
							isError: undefined,
						});
					}
					for (const [key, value] of Object.entries(message.sections ?? {})) {
						if (value === null) sections.delete(key);
						else sections.set(key, { text: value, updated: sections.has(key) });
					}
					for (const added of message.toolsAdded ?? []) {
						const tool = toolOf(added);
						if (tool === undefined) continue;
						const chars = tool.name.length + tool.description.length + jsonOf(tool.parameters).length;
						tools.set(tool.name, {
							name: tool.name,
							description: tool.description,
							parameters: tool.parameters,
							tokens: tokensOfChars(chars),
							entryId: entry.id,
						});
					}
					for (const removed of message.toolsRemoved ?? []) {
						const name = toolNameOf(removed);
						if (name !== undefined) tools.delete(name);
					}
					break;
				}
				case "user": {
					const text = textOf(message.content);
					if (text.length > 0) {
						push({
							category: "user",
							title: preview(text, "User message"),
							subtitle: `entry ${entry.id}`,
							chars: text.length,
							tokens: tokensOfChars(text.length),
							text,
							entryId: entry.id,
							timestamp: message.timestamp,
							isError: undefined,
						});
					}
					const count = imagesOf(message.content);
					if (count > 0) {
						pushImage(
							entry,
							message.timestamp,
							count === 1 ? "Image in a user message" : `${count} images in a user message`,
						);
					}
					break;
				}
				case "assistant": {
					for (const block of message.content) {
						if (block.type === "text") {
							if (block.text.length === 0) continue;
							push({
								category: "assistant",
								title: preview(block.text, "Answer"),
								subtitle: "answer",
								chars: block.text.length,
								tokens: tokensOfChars(block.text.length),
								text: block.text,
								entryId: entry.id,
								timestamp: message.timestamp,
								isError: undefined,
							});
						} else if (block.type === "thinking") {
							if (block.thinking.length === 0) continue;
							push({
								category: "thinking",
								title: preview(block.thinking, "Thinking"),
								subtitle: "thinking",
								chars: block.thinking.length,
								tokens: tokensOfChars(block.thinking.length),
								text: block.thinking,
								entryId: entry.id,
								timestamp: message.timestamp,
								isError: undefined,
							});
						} else {
							const args = jsonOf(block.arguments, true);
							const chars = block.name.length + jsonOf(block.arguments).length;
							push({
								category: "calls",
								title: block.name,
								subtitle: "tool call",
								chars,
								tokens: tokensOfChars(chars),
								text: args,
								entryId: entry.id,
								timestamp: message.timestamp,
								isError: undefined,
							});
						}
					}
					break;
				}
				case "toolResult": {
					const text = textOf(message.content);
					const count = imagesOf(message.content);
					const chars = text.length + count * IMAGE_CHARS;
					if (text.length > 0 || count > 0) {
						push({
							category: "results",
							title: message.toolName,
							subtitle: message.isError ? "tool error" : "tool result",
							chars,
							tokens: tokensOfChars(chars),
							text,
							entryId: entry.id,
							timestamp: message.timestamp,
							isError: message.isError,
						});
					}
					if (count > 0) {
						pushImage(
							entry,
							message.timestamp,
							count === 1
								? `Image in a ${message.toolName} result`
								: `${count} images in a ${message.toolName} result`,
						);
					}
					break;
				}
			}
		}
	}
	// The prompt in force: its sections in order, and its tool schemas in the order they were added.
	for (const [key, section] of sections) {
		push({
			category: key === "skills" ? "skills" : "system",
			title: key,
			subtitle: `${key === "skills" ? "skills · " : ""}section${section.updated ? " · updated" : ""}`,
			chars: section.text.length,
			tokens: tokensOfChars(section.text.length),
			text: section.text,
			entryId: marker?.id ?? active[0]?.id ?? 0,
			timestamp: undefined,
			isError: undefined,
		});
	}
	for (const tool of tools.values()) {
		const schema = jsonOf(tool.parameters, true);
		const chars = tool.name.length + tool.description.length + jsonOf(tool.parameters).length;
		push({
			category: isMcpTool(tool.name) ? "mcp" : "tools",
			title: tool.name,
			subtitle: toolSubtitle(tool.name),
			chars,
			tokens: tokensOfChars(chars),
			text: tool.description.length > 0 ? `${tool.description}\n\n${schema}` : schema,
			entryId: tool.entryId,
			timestamp: undefined,
			isError: undefined,
		});
	}
	const categories: CategoryStat[] = CATEGORY_KEYS.map((key) => {
		const own = items.filter((item) => item.category === key);
		return {
			key,
			tokens: own.reduce((sum, item) => sum + item.tokens, 0),
			chars: own.reduce((sum, item) => sum + item.chars, 0),
			items: own.length,
		};
	});
	const chars = categories.reduce((sum, category) => sum + category.chars, 0);
	return {
		entries: active,
		items,
		categories,
		tokens: categories.reduce((sum, category) => sum + category.tokens, 0),
		chars,
		messages,
		images,
		marker,
	};
}

/** The requests' measured context sizes across the entries the view holds, oldest first, then the live estimate. */
export function timelineOf(entries: readonly EntryRecord[], liveTokens: number | undefined): readonly Step[] {
	const steps: Step[] = [];
	for (const entry of entries) {
		for (const message of contributed(entry.model ?? [])) {
			if (message.role !== "assistant") continue;
			const tokens = contextTokens(message.usage);
			if (tokens <= 0) continue;
			steps.push({
				index: steps.length + 1,
				entryId: entry.id,
				tokens,
				kind: "measured",
				usage: message.usage,
				model: message.model,
				provider: message.provider,
				timestamp: message.timestamp,
			});
		}
	}
	if (liveTokens !== undefined && entries.length > 0) {
		steps.push({
			index: steps.length + 1,
			entryId: entries[entries.length - 1]!.id,
			tokens: Math.max(0, liveTokens),
			kind: "live",
			usage: undefined,
			model: undefined,
			provider: undefined,
			timestamp: undefined,
		});
	}
	return steps;
}

/** The context's size as the entries up to `count` estimate it (no provider's measure, only the character walk). */
function estimateOf(entries: readonly EntryRecord[]): number {
	let tokens = 0;
	for (const entry of activeContext(entries).entries) {
		for (const message of contributed(entry.model ?? [])) {
			switch (message.role) {
				case "system": {
					const content = textOf(message.content);
					let chars = content.length;
					for (const section of Object.values(message.sections ?? {}))
						if (section !== null) chars += section.length;
					tokens += tokensOfChars(chars) + toolsOf(message.toolsAdded);
					break;
				}
				case "user":
				case "toolResult":
					tokens += tokensOfChars(textOf(message.content).length + imagesOf(message.content) * IMAGE_CHARS);
					break;
				case "assistant": {
					let chars = 0;
					for (const block of message.content) {
						if (block.type === "text") chars += block.text.length;
						else if (block.type === "thinking") chars += block.thinking.length;
						else chars += block.name.length + jsonOf(block.arguments).length;
					}
					tokens += tokensOfChars(chars);
					break;
				}
			}
		}
	}
	return tokens;
}

/** The estimated tokens of a system message's added tools. */
function toolsOf(tools: readonly unknown[] | undefined): number {
	return tools === undefined || tools.length === 0 ? 0 : tokensOfChars(jsonOf(tools).length);
}

/** When and why the context changed across the entries the view holds: compactions, resets, prompt changes, model switches, failed requests. */
export function eventsOf(entries: readonly EntryRecord[]): readonly ContextEvent[] {
	const events: ContextEvent[] = [];
	let previousModel: string | undefined;
	for (let index = 0; index < entries.length; index++) {
		const entry = entries[index]!;
		if (entry.head !== undefined) {
			const reclaimed = estimateOf(entries.slice(0, index)) - estimateOf(entries.slice(0, index + 1));
			events.push({
				id: `marker-${entry.id}`,
				kind: entry.kind === "pi.reset" ? "reset" : "compact",
				entryId: entry.id,
				detail: `Context now starts at entry ${entry.head}`,
				deltaTokens: -reclaimed,
				timestamp: firstTimestamp(entry),
			});
		}
		for (const message of entry.model ?? []) {
			if (message.role === "system") {
				const parts: string[] = [];
				const added = (message.toolsAdded ?? []).map(toolOf).filter((tool) => tool !== undefined);
				if (added.length > 0) parts.push(`tools +${added.map((tool) => tool.name).join(", ")}`);
				const removed = (message.toolsRemoved ?? []).map(toolNameOf).filter((name) => name !== undefined);
				if (removed.length > 0) parts.push(`tools −${removed.join(", ")}`);
				const keys = Object.entries(message.sections ?? {}).map(([key, value]) =>
					value === null ? `${key} removed` : `${key} updated`,
				);
				if (keys.length > 0) parts.push(`sections: ${keys.join(", ")}`);
				const content = textOf(message.content);
				if (content.length > 0) parts.push("instructions updated");
				if (parts.length > 0) {
					events.push({
						id: `prompt-${entry.id}-${message.timestamp}`,
						kind: "prompt",
						entryId: entry.id,
						detail: parts.join(" · "),
						deltaTokens: undefined,
						timestamp: message.timestamp,
					});
				}
			} else if (message.role === "assistant") {
				const model = `${message.provider}/${message.model}`;
				if (previousModel !== undefined && previousModel !== model) {
					events.push({
						id: `model-${entry.id}-${message.timestamp}`,
						kind: "model",
						entryId: entry.id,
						detail: `${previousModel} → ${model}`,
						deltaTokens: undefined,
						timestamp: message.timestamp,
					});
				}
				previousModel = model;
				if (message.stopReason === "error" || message.stopReason === "aborted") {
					events.push({
						id: `error-${entry.id}-${message.timestamp}`,
						kind: "error",
						entryId: entry.id,
						detail:
							message.errorMessage ?? (message.stopReason === "aborted" ? "Request aborted" : "Request failed"),
						deltaTokens: undefined,
						timestamp: message.timestamp,
					});
				}
			}
		}
	}
	return events.reverse();
}

/** The first timestamp the entry's messages carry. */
function firstTimestamp(entry: EntryRecord): number | undefined {
	for (const message of entry.model ?? []) if (typeof message.timestamp === "number") return message.timestamp;
	return undefined;
}

/** One item placed in a treemap: its rectangle in the layout's units (its origin at the top left). */
export type TreemapRect = {
	readonly item: Item;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
};

/** The aspect ratio of the worst rectangle a row of areas makes along a side of length `side` (squarified). */
function worstAspect(areas: readonly number[], side: number): number {
	const sum = areas.reduce((total, area) => total + area, 0);
	if (sum <= 0 || side <= 0) return Number.POSITIVE_INFINITY;
	const largest = Math.max(...areas);
	const smallest = Math.min(...areas);
	return Math.max((side * side * largest) / (sum * sum), (sum * sum) / (side * side * smallest));
}

/**
 * The items laid out as a squarified treemap in a `width` × `height` rectangle: bigger tokens come first and take the
 * top left, every item with tokens gets a rectangle, and the rectangles tile the whole area.
 */
export function treemapOf(items: readonly Item[], width: number, height: number): readonly TreemapRect[] {
	const usable = items.filter((item) => item.tokens > 0);
	if (usable.length === 0 || width <= 0 || height <= 0) return [];
	const sorted = [...usable].sort((a, b) => b.tokens - a.tokens);
	const total = sorted.reduce((sum, item) => sum + item.tokens, 0);
	const area = width * height;
	const rects: TreemapRect[] = [];
	let rectX = 0;
	let rectY = 0;
	let rectWidth = width;
	let rectHeight = height;
	let start = 0;
	while (start < sorted.length && rectWidth > 0 && rectHeight > 0) {
		const side = Math.min(rectWidth, rectHeight);
		const first = (sorted[start]!.tokens / total) * area;
		let end = start;
		const row = [first];
		while (end + 1 < sorted.length) {
			const next = (sorted[end + 1]!.tokens / total) * area;
			if (worstAspect([...row, next], side) > worstAspect(row, side)) break;
			end++;
			row.push(next);
		}
		const rowArea = row.reduce((sum, value) => sum + value, 0);
		if (rectWidth >= rectHeight) {
			const columnWidth = rowArea / rectHeight;
			let cursor = rectY;
			for (let index = 0; index <= end - start; index++) {
				const item = sorted[start + index]!;
				const cellHeight = row[index]! / columnWidth;
				rects.push({ item, x: rectX, y: cursor, width: columnWidth, height: cellHeight });
				cursor += cellHeight;
			}
			rectX += columnWidth;
			rectWidth -= columnWidth;
		} else {
			const rowHeight = rowArea / rectWidth;
			let cursor = rectX;
			for (let index = 0; index <= end - start; index++) {
				const item = sorted[start + index]!;
				const cellWidth = row[index]! / rowHeight;
				rects.push({ item, x: cursor, y: rectY, width: cellWidth, height: rowHeight });
				cursor += cellWidth;
			}
			rectY += rowHeight;
			rectHeight -= rowHeight;
		}
		start = end + 1;
	}
	return rects;
}
