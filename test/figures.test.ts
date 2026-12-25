import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import {
	cacheHitRate,
	contextFigures,
	formatCost,
	formatTokens,
	percentOf,
	promptOf,
	spentOf,
	type Usage,
	type UsageLedger,
} from "../context-figures.ts";

function usage(input: number, output: number, cacheRead: number, cacheWrite: number, total: number, cost = 0): Usage {
	return {
		input,
		output,
		cacheRead,
		cacheWrite,
		totalTokens: total,
		cost: { input: cost, output: cost, cacheRead: cost, cacheWrite: cost, total: cost },
	};
}

function entry(id: number, model: unknown[] | undefined, head?: number): EntryRecord {
	return { id, kind: "test", model, data: {}, ...(head === undefined ? {} : { head }) } as unknown as EntryRecord;
}

describe("context figures", () => {
	it("is zero for no entries", () => {
		const figures = contextFigures([]);
		assert.equal(figures.context, 0);
		assert.equal(figures.last, undefined);
		assert.equal(figures.entries, 0);
	});

	it("takes the newest measured answer's context and estimates the messages after it", () => {
		const entries = [
			entry(1, [{ role: "user", content: [{ type: "text", text: "Hello" }] }]),
			entry(2, [
				{
					role: "assistant",
					content: [{ type: "text", text: "Hi!" }],
					stopReason: "stop",
					usage: usage(100, 20, 1000, 0, 1120),
				},
			]),
			// A user message after the answer: 35 characters ≈ 10 tokens, counted on top of the measured context.
			entry(3, [{ role: "user", content: [{ type: "text", text: "x".repeat(35) }] }]),
		];
		const figures = contextFigures(entries);
		assert.equal(figures.context, 1120 + 10);
		assert.deepEqual(figures.last, usage(100, 20, 1000, 0, 1120));
		assert.equal(figures.entries, 3);
	});

	it("leaves out answers of an excluded stop reason", () => {
		const entries = [
			entry(1, [
				{ role: "assistant", content: [], stopReason: "aborted", usage: usage(0, 0, 0, 0, 0) },
				{ role: "user", content: [{ type: "text", text: "y".repeat(7) }] },
			]),
		];
		const figures = contextFigures(entries);
		// The aborted answer is not counted; the user message is (7 chars → 2 tokens).
		assert.equal(figures.context, 2);
	});

	it("sums the spend ledger", () => {
		const ledger: UsageLedger = {
			models: { m: usage(10, 5, 100, 2, 117, 0.01) },
			tools: { t: usage(1, 2, 0, 0, 3, 0.02) },
		};
		const figures = contextFigures([], ledger);
		assert.equal(figures.spent?.totalTokens, 120);
		assert.ok(Math.abs((figures.spent?.cost.total ?? 0) - 0.03) < 1e-9);
		assert.equal(spentOf(ledger).input, 11);
	});

	it("computes prompt, cache hit rate and percentages", () => {
		const u = usage(100, 20, 300, 100, 520);
		assert.equal(promptOf(u), 500);
		assert.equal(cacheHitRate(u), 0.6);
		assert.equal(cacheHitRate(usage(0, 0, 0, 0, 0)), undefined);
		assert.equal(percentOf(32000, 128000), 25);
		assert.equal(percentOf(10, undefined), undefined);
		assert.equal(percentOf(200, 100), 100);
	});

	it("formats tokens, costs and counts", () => {
		assert.equal(formatTokens(812), "812");
		assert.equal(formatTokens(9300), "9.3K");
		assert.equal(formatTokens(128000), "128K");
		assert.equal(formatTokens(1250000), "1.25M");
		assert.equal(formatCost(0), "$0.00");
		assert.equal(formatCost(0.0012), "$0.0012");
		assert.equal(formatCost(0.0123), "$0.01");
		assert.equal(formatCost(1.234), "$1.23");
	});
});
