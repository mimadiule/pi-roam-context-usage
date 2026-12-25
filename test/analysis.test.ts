import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import {
	analyzeContext,
	CATEGORY_KEYS,
	contextTokens,
	eventsOf,
	IMAGE_CHARS,
	type Item,
	timelineOf,
	tokensOfChars,
	treemapOf,
} from "../context-analysis.ts";

function usage(input: number, output: number, cacheRead: number, cacheWrite: number, total: number, cost = 0) {
	return {
		input,
		output,
		cacheRead,
		cacheWrite,
		totalTokens: total,
		cost: { input: cost, output: cost, cacheRead: cost, cacheWrite: cost, total: cost },
	};
}

function entry(id: number, model: unknown[], head?: number, kind = "pi.message"): EntryRecord {
	return { id, kind, model, ...(head === undefined ? {} : { head }) } as unknown as EntryRecord;
}

const toolsAdded = [
	{
		name: "read",
		description: "Read a file",
		parameters: { type: "object", properties: { path: { type: "string" } } },
	},
	{
		name: "bash",
		description: "Run a command",
		parameters: { type: "object", properties: { command: { type: "string" } } },
	},
];

describe("context analysis", () => {
	it("replays the system prompt, its sections and the tool schemas in force", () => {
		const entries = [
			entry(1, [
				{
					role: "system",
					content: "You are Pi.",
					sections: { env: "env text", style: "be brief" },
					toolsAdded,
					timestamp: 1000,
				},
			]),
			entry(2, [
				{
					role: "system",
					content: "",
					sections: { env: "env text v2", style: null, extra: "more" },
					toolsAdded: [{ name: "grep", description: "Search", parameters: {} }],
					toolsRemoved: [{ name: "bash" }],
					timestamp: 2000,
				},
			]),
		];
		const breakdown = analyzeContext(entries);
		assert.equal(breakdown.messages, 2);
		const system = breakdown.items.filter((item) => item.category === "system");
		assert.ok(system.some((item) => item.title === "You are Pi."));
		const sectionTitles = system.map((item) => item.title).filter((title) => title !== "You are Pi.");
		// "style" was removed, "env" updated, "extra" added; insertion order keeps env first.
		assert.deepEqual(sectionTitles, ["env", "extra"]);
		assert.equal(system.find((item) => item.title === "env")?.text, "env text v2");
		const tools = breakdown.items.filter((item) => item.category === "tools").map((item) => item.title);
		assert.deepEqual(tools, ["read", "grep"]);
	});

	it("counts each role's parts with the pi-ai estimate and keeps categories in sync", () => {
		const entries = [
			entry(1, [
				{ role: "system", content: "Abc", timestamp: 1000 },
				{ role: "user", content: [{ type: "text", text: "x".repeat(35) }], timestamp: 1100 },
				{
					role: "assistant",
					content: [
						{ type: "thinking", thinking: "t".repeat(14) },
						{ type: "text", text: "hello" },
						{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a.ts" } },
					],
					stopReason: "toolUse",
					usage: usage(10, 5, 0, 0, 15),
					timestamp: 1200,
				},
				{
					role: "toolResult",
					toolCallId: "c1",
					toolName: "read",
					content: [{ type: "text", text: "file body" }],
					isError: false,
					timestamp: 1300,
				},
			]),
		];
		const breakdown = analyzeContext(entries);
		assert.equal(
			breakdown.tokens,
			breakdown.categories.reduce((sum, category) => sum + category.tokens, 0),
		);
		assert.deepEqual(
			breakdown.categories.map((category) => category.key),
			[...CATEGORY_KEYS],
		);
		const byCategory = (key: string) => breakdown.categories.find((category) => category.key === key)?.tokens;
		assert.equal(byCategory("system"), tokensOfChars(3));
		assert.equal(byCategory("user"), 10);
		assert.equal(byCategory("thinking"), tokensOfChars(14));
		assert.equal(byCategory("assistant"), tokensOfChars(5));
		assert.equal(byCategory("results"), tokensOfChars("file body".length));
		assert.equal(byCategory("images"), 0);
		const call = breakdown.items.find((item) => item.category === "calls");
		assert.equal(call?.title, "read");
		assert.match(call?.text ?? "", /"path": "a.ts"/);
	});

	it("counts images and excludes answers of an excluded stop reason", () => {
		const entries = [
			entry(1, [
				{
					role: "assistant",
					content: [{ type: "text", text: "x".repeat(70) }],
					stopReason: "error",
					usage: usage(0, 0, 0, 0, 0),
					timestamp: 1000,
				},
				{
					role: "user",
					content: [
						{ type: "text", text: "look" },
						{ type: "image", data: "", mimeType: "image/png" },
					],
					timestamp: 1100,
				},
			]),
		];
		const breakdown = analyzeContext(entries);
		assert.equal(breakdown.images, 1);
		assert.equal(
			breakdown.categories.find((category) => category.key === "images")?.tokens,
			tokensOfChars(IMAGE_CHARS),
		);
		assert.equal(breakdown.items.filter((item) => item.category === "assistant").length, 0);
	});

	it("keeps only the active context after a head marker, and composes a step by its cutoff", () => {
		const entries = [
			entry(1, [{ role: "user", content: "old ".repeat(20), timestamp: 1000 }]),
			entry(2, [{ role: "user", content: "kept ".repeat(4), timestamp: 1100 }]),
			entry(3, [{ role: "system", content: "", sections: { summary: "the summary" } }], 2, "pi.compaction"),
			entry(4, [{ role: "user", content: "after", timestamp: 1300 }]),
		];
		const breakdown = analyzeContext(entries);
		assert.deepEqual(
			breakdown.entries.map((item) => item.id),
			[2, 3, 4],
		);
		assert.equal(breakdown.marker?.id, 3);
		assert.equal(
			breakdown.items.some((item) => item.text.includes("old")),
			false,
		);
		const before = analyzeContext(entries, { upto: 2 });
		assert.deepEqual(
			before.entries.map((item) => item.id),
			[1, 2],
		);
		assert.equal(
			before.items.some((item) => item.text.includes("old")),
			true,
		);
	});

	it("builds the timeline from measured answers and the live estimate", () => {
		const entries = [
			entry(1, [
				{
					role: "assistant",
					content: [{ type: "text", text: "one" }],
					stopReason: "stop",
					provider: "p",
					model: "m1",
					usage: usage(100, 20, 800, 0, 920),
					timestamp: 1000,
				},
			]),
			entry(2, [
				{
					role: "assistant",
					content: [{ type: "text", text: "two" }],
					stopReason: "stop",
					provider: "p",
					model: "m2",
					usage: usage(150, 30, 1000, 0, 1180),
					timestamp: 2000,
				},
			]),
		];
		const steps = timelineOf(entries, 1300);
		assert.equal(steps.length, 3);
		assert.deepEqual(
			steps.map((step) => step.tokens),
			[920, 1180, 1300],
		);
		assert.equal(steps[0]?.kind, "measured");
		assert.equal(steps[1]?.model, "m2");
		assert.equal(steps[2]?.kind, "live");
		assert.equal(contextTokens(usage(1, 2, 3, 4, 0)), 10);
	});

	it("lists events: marker, prompt change, model switch and error, newest first", () => {
		const entries = [
			entry(1, [
				{ role: "system", content: "start", toolsAdded, timestamp: 1000 },
				{
					role: "assistant",
					content: [{ type: "text", text: "a" }],
					stopReason: "stop",
					provider: "p",
					model: "m1",
					usage: usage(1, 1, 0, 0, 2),
					timestamp: 1100,
				},
			]),
			entry(2, [
				{
					role: "assistant",
					content: [],
					stopReason: "error",
					errorMessage: "boom",
					provider: "p",
					model: "m2",
					usage: usage(0, 0, 0, 0, 0),
					timestamp: 2000,
				},
			]),
			entry(3, [{ role: "system", content: "", sections: { summary: "s" } }], 2, "pi.compaction"),
		];
		const events = eventsOf(entries);
		// The compaction entry carries a new summary section too, so its prompt change is the newest event.
		assert.deepEqual(
			events.map((event) => event.kind),
			["prompt", "compact", "error", "model", "prompt"],
		);
		const model = events.find((event) => event.kind === "model");
		assert.equal(model?.detail, "p/m1 → p/m2");
		assert.equal(events.at(-1)?.detail, "tools +read, bash · instructions updated");
		assert.ok((events.find((event) => event.kind === "compact")?.deltaTokens ?? 0) < 0);
	});

	it("lays items out as a treemap tiling the whole area, biggest first", () => {
		const item = (id: string, tokens: number): Item => ({
			id,
			category: "tools",
			title: id,
			subtitle: undefined,
			chars: tokens * 3,
			tokens,
			text: id,
			entryId: 1,
			timestamp: undefined,
			isError: undefined,
		});
		const items = [item("small", 100), item("big", 500), item("mid", 400), item("zero", 0)];
		const rects = treemapOf(items, 200, 100);
		assert.deepEqual(
			rects.map((rect) => rect.item.id),
			["big", "mid", "small"],
		);
		const area = rects.reduce((sum, rect) => sum + rect.width * rect.height, 0);
		assert.ok(Math.abs(area - 200 * 100) < 0.001);
		for (const rect of rects) {
			assert.ok(rect.x >= -0.001 && rect.y >= -0.001);
			assert.ok(rect.x + rect.width <= 200.001 && rect.y + rect.height <= 100.001);
			assert.ok(rect.width > 0 && rect.height > 0);
		}
		assert.deepEqual(treemapOf([], 200, 100), []);
		assert.deepEqual(treemapOf([item("zero", 0)], 200, 100), []);
	});

	it("counts the skills section and MCP tools as categories of their own", () => {
		const entries = [
			entry(1, [
				{
					role: "system",
					content: "",
					sections: { skills: "skill list", env: "env text" },
					toolsAdded: [...toolsAdded, { name: "pi__mcp__server__search", description: "Search", parameters: {} }],
					timestamp: 1000,
				},
			]),
		];
		const breakdown = analyzeContext(entries);
		const byCategory = (key: string) => breakdown.items.filter((item) => item.category === key);
		assert.deepEqual(
			byCategory("skills").map((item) => item.title),
			["skills"],
		);
		assert.deepEqual(
			byCategory("system").map((item) => item.title),
			["env"],
		);
		assert.deepEqual(
			byCategory("mcp").map((item) => item.title),
			["pi__mcp__server__search"],
		);
		assert.deepEqual(
			byCategory("tools").map((item) => item.title),
			["read", "bash"],
		);
		assert.equal(
			breakdown.categories.find((category) => category.key === "skills")?.tokens,
			tokensOfChars("skill list".length),
		);
	});
});
