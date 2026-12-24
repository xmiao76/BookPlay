import type { WorkflowStep } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import type { Bindings } from "../env";
import { LlmError, OutputLimitError } from "../llm";
import { runAnalysis } from "./analysis";

vi.mock("cloudflare:workflows", () => ({ NonRetryableError: class NonRetryableError extends Error {} }));

const usage = { promptTokens: 300_000, cachedTokens: 123, completionTokens: 32_000 };
const cutoff = new OutputLimitError("example.com", "mock", usage);

function setup(attempt = 1) {
	const bind = vi.fn(() => ({ run: vi.fn() }));
	const env = { DB: { prepare: () => ({ bind }) } } as unknown as Bindings;
	const execute = vi.fn(async (_name: string, _config: unknown, fn: (ctx: { attempt: number }) => Promise<unknown>) =>
		fn({ attempt }));
	const step = { do: execute } as unknown as WorkflowStep;
	return { env, bind, step, execute };
}

describe("book analysis output budgets", () => {
	it.each([
		["cast", 32_000, 64_000],
		["bible", 16_000, 32_000],
		["part-287", 6_000, 12_000],
	] as const)("extends %s only after a length stop and records usage", async (name, base, extended) => {
		const { step, env, bind, execute } = setup();
		const run = vi.fn().mockRejectedValueOnce(cutoff).mockResolvedValueOnce({ ok: true });
		await runAnalysis(step, env, "book", name, run);
		expect(run.mock.calls).toEqual([[base], [extended]]);
		expect(execute.mock.calls.map(([id]) => id)).toEqual([name, name + "-extended"]);
		expect(execute.mock.calls[1][1]).toMatchObject({ retries: { limit: 2 } });
		expect(bind).toHaveBeenCalledWith(null, "book", null, "ingest-" + name.split("-")[0], "mock", 300_000, 123, 32_000, expect.any(Number));
	});

	it("leaves success and unrelated errors on the normal path", async () => {
		const { step, env, bind } = setup();
		const network = new LlmError("Service unavailable", 503);
		const run = vi.fn().mockResolvedValueOnce({ beats: 10 }).mockRejectedValueOnce(network);
		await runAnalysis(step, env, "book", "cast", run);
		await expect(runAnalysis(step, env, "book", "cast", run)).rejects.toBe(network);
		expect(run.mock.calls).toEqual([[32_000], [32_000]]);
		expect(bind).not.toHaveBeenCalled();
	});

	it("stops a second truncation without repeating the same oversized request", async () => {
		const { step, env, execute } = setup(3);
		const run = vi.fn().mockRejectedValue(cutoff);
		await expect(runAnalysis(step, env, "book", "cast", run)).rejects.toThrow(/cast: .*64000/);
		expect(run.mock.calls).toEqual([[32_000], [64_000]]);
		expect(execute.mock.calls[1][1]).toMatchObject({ retries: { limit: 0 } });
	});

	it("never exceeds the four-call allowance after temporary errors", async () => {
		const { step, env } = setup(4);
		const run = vi.fn().mockRejectedValue(cutoff);
		await expect(runAnalysis(step, env, "book", "bible", run)).rejects.toThrow(/bible: .*16000/);
		expect(run).toHaveBeenCalledTimes(1);
	});
});
