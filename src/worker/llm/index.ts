/**
 * The model layer. Callers name a job and get a model to talk to; which
 * provider and wire protocol sit behind it is decided by settings (config.ts).
 *
 *   const model = textModel(env, "play");
 *   const stream = await model.stream({ messages, maxTokens: 900 });
 */
import type { Bindings } from "../env";
import { createAnthropicModel } from "./anthropic";
import { resolveModel } from "./config";
import { createOpenAiModel } from "./openai-chat";
import type { Job, TextModel, TokenUsage } from "./types";

export { LlmError, OutputLimitError } from "./types";
export type { ChatMessage, ChatOptions, ChatStream, Job, TextModel, TokenUsage } from "./types";

export function textModel(env: Bindings, job: Job): TextModel {
	const config = resolveModel(env, job);
	return config.protocol === "anthropic" ? createAnthropicModel(config) : createOpenAiModel(config);
}

/** Records one call in usage_log. Never throws: accounting must not break a turn. */
export async function logUsage(
	env: Bindings,
	entry: { kind: string; model: string; usage: TokenUsage; userId?: string | null; bookId?: string | null; playthroughId?: string | null },
): Promise<void> {
	try {
		await env.DB.prepare(
			`INSERT INTO usage_log (user_id, book_id, playthrough_id, kind, model, prompt_tokens, cached_tokens, completion_tokens, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		)
			.bind(
				entry.userId ?? null,
				entry.bookId ?? null,
				entry.playthroughId ?? null,
				entry.kind,
				entry.model,
				entry.usage.promptTokens,
				entry.usage.cachedTokens,
				entry.usage.completionTokens,
				Date.now(),
			)
			.run();
	} catch (error) {
		console.error("usage_log insert failed", error);
	}
}
