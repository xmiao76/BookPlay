import type { WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import type { Bindings } from "../env";
import { logUsage, OutputLimitError } from "../llm";

export const STEP = {
	retries: { limit: 3, delay: "15 seconds", backoff: "exponential" },
	timeout: "10 minutes",
} as const;

const OUTPUT_TOKENS = { part: 6_000, cast: 32_000, bible: 16_000 };

/**
 * Persist a length stop as a small step result so replay goes straight to
 * the larger request. Both steps share the original four-attempt budget.
 */
export async function runAnalysis(
	step: WorkflowStep,
	env: Bindings,
	bookId: string,
	name: "cast" | "bible" | `part-${number}`,
	run: (maxTokens: number) => Promise<{ beats: number } | { ok: true }>,
): Promise<void> {
	const kind = name === "cast" || name === "bible" ? name : "part";
	const initial = OUTPUT_TOKENS[kind];
	let retries: number = STEP.retries.limit;
	for (const maxTokens of [initial, initial * 2]) {
		const extended = maxTokens !== initial;
		const config = { ...STEP, retries: { ...STEP.retries, limit: retries } };
		const result = await step.do(extended ? `${name}-extended` : name, config, async ({ attempt }) => {
			try {
				return await run(maxTokens);
			} catch (error) {
				if (!(error instanceof OutputLimitError)) throw error;
				if (error.usage) {
					await logUsage(env, { kind: `ingest-${kind}`, model: error.model, usage: error.usage, bookId });
				}
				if (extended || attempt > retries) {
					throw new NonRetryableError(`${name}: ${error.message} Requested up to ${maxTokens} output tokens.`);
				}
				return { attemptsUsed: attempt };
			}
		});
		if (!("attemptsUsed" in result)) return;
		// Cloudflare numbers attempts from one, including the original call.
		retries -= result.attemptsUsed;
	}
}
