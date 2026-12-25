// The numbers behind the chip and the panel, computed from a conversation's view entries and spend ledger. Pure: no
// React, no page. It mirrors the transcript's own figures (plugins/transcript/conversation-figures.ts in Pi Roam): the
// context is the newest answer's measured prompt plus an estimate of the entries after it, walking back through the
// window the page holds; a head marker (a compaction summary) resets the walk to the entries it keeps.

import type { AssistantMessage, EntryRecord } from "@earendil-works/pi-roam/v1/web";

/** One model message, as entries carry them. */
type Message = NonNullable<EntryRecord["model"]>[number];

/** pi-ai's `Usage`: tokens by kind and their cost in dollars. */
export type Usage = AssistantMessage["usage"];

/** A conversation's spend ledger (Durable's `UsageState`): summed per model and per tool. */
export type UsageLedger = {
	readonly models: Readonly<Record<string, Usage>>;
	readonly tools: Readonly<Record<string, Usage>>;
};

/** What the figures say of a conversation. */
export type ContextFigures = {
	/** The context's size in tokens: 0 before anything was said. */
	readonly context: number;
	/** The newest answer's usage that reported a prompt: the last request's own measurement. */
	readonly last: Usage | undefined;
	/** Every bucket of the spend ledger, summed: `undefined` when the view carried none. */
	readonly spent: Usage | undefined;
	/** How many entries the view holds. */
	readonly entries: number;
};

/** Durable leaves these answers out of the model's context (`EXCLUDED_STOP_REASONS`). */
const EXCLUDED: ReadonlySet<string> = new Set(["aborted", "error", "deferred"]);

/** The figures of a conversation from the entries a view holds and its ledger. */
export function contextFigures(entries: readonly EntryRecord[], ledger?: UsageLedger): ContextFigures {
	return {
		context: contextOf(entries),
		last: newestRequest(entries),
		spent: ledger === undefined ? undefined : spentOf(ledger),
		entries: entries.length,
	};
}

/** The context's size, walking the entries back from the newest. */
function contextOf(entries: readonly EntryRecord[]): number {
	let after = 0;
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index]!;
		const messages = contributed(entry.model ?? NO_MESSAGES);
		if (entry.head !== undefined) return after + estimate(messages) + keptOf(entries, index, entry.head);
		const measured = messages.findLastIndex(
			(message) => message.role === "assistant" && contextTokens(message.usage) > 0,
		);
		if (measured !== -1) {
			const answer = messages[measured] as AssistantMessage;
			return contextTokens(answer.usage) + estimate(messages.slice(measured + 1)) + after;
		}
		after += estimate(messages);
	}
	return after;
}

/** The messages an entry contributes to the model's context: its answers of an excluded stop reason left out. */
function contributed(messages: readonly Message[]): readonly Message[] {
	return messages.some((message) => message.role === "assistant" && EXCLUDED.has(message.stopReason))
		? messages.filter((message) => message.role !== "assistant" || !EXCLUDED.has(message.stopReason))
		: messages;
}

/** The usage of the newest answer that reported a prompt, across head markers. */
function newestRequest(entries: readonly EntryRecord[]): Usage | undefined {
	for (let index = entries.length - 1; index >= 0; index--) {
		const messages = entries[index]!.model ?? NO_MESSAGES;
		const answer = messages.findLast((message) => message.role === "assistant" && promptOf(message.usage) > 0);
		if (answer?.role === "assistant") return answer.usage;
	}
	return undefined;
}

/** The estimate of the entries the head marker at `marker` keeps: those before it from entry `head` on, but markers. */
function keptOf(entries: readonly EntryRecord[], marker: number, head: number): number {
	let tokens = 0;
	for (let index = marker - 1; index >= 0; index--) {
		const entry = entries[index]!;
		if (entry.id < head) break;
		if (entry.head === undefined) tokens += estimate(contributed(entry.model ?? NO_MESSAGES));
	}
	return tokens;
}

/** A request's context as its usage measured it (pi-ai's `calculateContextTokens`). */
export function contextTokens(usage: Usage): number {
	return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}

/** A usage's prompt: its tokens read from the cache, written to it and not cached. */
export function promptOf(usage: Usage): number {
	return usage.input + usage.cacheRead + usage.cacheWrite;
}

/** Of a usage's prompt, the share read from the cache (0 to 1); `undefined` for a prompt of no tokens. */
export function cacheHitRate(usage: Usage): number | undefined {
	const prompt = promptOf(usage);
	return prompt === 0 ? undefined : usage.cacheRead / prompt;
}

/** What a conversation spent: every bucket of its ledger summed, tokens and cost by kind. */
export function spentOf(ledger: UsageLedger): Usage {
	const sum = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
	const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
	for (const bucket of [ledger.models, ledger.tools]) {
		for (const usage of Object.values(bucket)) {
			sum.input += usage.input;
			sum.output += usage.output;
			sum.cacheRead += usage.cacheRead;
			sum.cacheWrite += usage.cacheWrite;
			sum.totalTokens += usage.totalTokens;
			cost.input += usage.cost.input;
			cost.output += usage.cost.output;
			cost.cacheRead += usage.cost.cacheRead;
			cost.cacheWrite += usage.cost.cacheWrite;
			cost.total += usage.cost.total;
		}
	}
	return { ...sum, cost };
}

/** pi-ai's characters per token, and an image's characters (`utils/estimate.ts`). */
const CHARS_PER_TOKEN = 3.5;
const IMAGE_CHARS = 4800;

/** The estimated tokens of `messages`. */
function estimate(messages: readonly Message[]): number {
	let tokens = 0;
	for (const message of messages) tokens += messageTokens(message);
	return tokens;
}

/** One message's estimated tokens (pi-ai's `estimateMessageTokens`). */
function messageTokens(message: Message): number {
	switch (message.role) {
		case "system":
			return (
				tokensOf(systemText(message).length) + toolsTokens(message.toolsAdded) + toolsTokens(message.toolsRemoved)
			);
		case "user":
		case "toolResult":
			return tokensOf(contentChars(message.content));
		case "assistant": {
			let chars = 0;
			for (const block of message.content) {
				if (block.type === "text") chars += block.text.length;
				else if (block.type === "thinking") chars += block.thinking.length;
				else chars += block.name.length + jsonOf(block.arguments).length;
			}
			return tokensOf(chars);
		}
	}
}

/** `chars` characters as tokens, rounded up. */
function tokensOf(chars: number): number {
	return Math.ceil(chars / CHARS_PER_TOKEN);
}

/** A system message's text: its content's texts, then its sections, the non-empty ones a blank line apart. */
function systemText(message: Extract<Message, { role: "system" }>): string {
	const content =
		typeof message.content === "string" ? message.content : message.content.map((block) => block.text).join("\n");
	const parts = [content];
	for (const section of Object.values(message.sections ?? {})) if (section !== null) parts.push(section);
	return parts.filter((part) => part.length > 0).join("\n\n");
}

/** Tools a system message adds or removes, estimated as their JSON. */
function toolsTokens(tools: readonly unknown[] | undefined): number {
	return tools === undefined || tools.length === 0 ? 0 : tokensOf(jsonOf(tools).length);
}

/** `value` as JSON for its length. */
function jsonOf(value: unknown): string {
	try {
		return JSON.stringify(value) ?? "undefined";
	} catch {
		return "[unserializable]";
	}
}

/** The characters of a message's content: its texts, an image as `IMAGE_CHARS`, an emptied mention block as what it held. */
function contentChars(content: string | readonly { readonly type: string; readonly text?: string }[]): number {
	if (typeof content === "string") return content.length;
	let chars = 0;
	for (const block of content) {
		chars += block.type === "text" ? (heldChars(block) ?? block.text?.length ?? 0) : IMAGE_CHARS;
	}
	return chars;
}

/** What a text block the feed emptied held: a text's characters, an image as `IMAGE_CHARS`; `undefined` for none. */
function heldChars(block: object): number | undefined {
	const held = (block as { readonly emptied?: unknown }).emptied;
	if (typeof held !== "object" || held === null || !("type" in held)) return undefined;
	if (held.type === "image") return IMAGE_CHARS;
	return "chars" in held && typeof held.chars === "number" ? held.chars : undefined;
}

const NO_MESSAGES: readonly Message[] = [];

/** A token count as people read it: `812`, `9.3K`, `1.25M`. */
export function formatTokens(tokens: number): string {
	if (tokens < 1000) return String(Math.round(tokens));
	if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0)}K`;
	return `${(tokens / 1_000_000).toFixed(2)}M`;
}

/** A whole percent of `window`, or `undefined` for no window. */
export function percentOf(tokens: number, window: number | undefined): number | undefined {
	if (window === undefined || window <= 0) return undefined;
	return Math.min(100, Math.round((tokens / window) * 100));
}

/** Dollars as people read them: `$0.00`, `$0.0123`. */
export function formatCost(cost: number): string {
	if (cost === 0) return "$0.00";
	if (cost < 0.01) return `$${cost.toFixed(4)}`;
	return `$${cost.toFixed(2)}`;
}
