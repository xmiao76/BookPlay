/**
 * Minimal DeepSeek client (OpenAI-compatible chat completions).
 *
 * - `chatJson` for structured one-shot calls (book processing, memory summaries).
 * - `chatStream` for play turns, yielding text as it is generated.
 *
 * Thinking mode is on by default on DeepSeek's side; every call here states it
 * explicitly, because play turns need the latency of non-thinking mode.
 */
import type { Bindings } from "../env";

export interface ChatMessage {
	role: "system" | "user" | "assistant";
	content: string;
}

export interface TokenUsage {
	promptTokens: number;
	cachedTokens: number;
	completionTokens: number;
}

export interface ChatOptions {
	model: string;
	messages: ChatMessage[];
	maxTokens: number;
	temperature?: number;
	thinking?: boolean;
	signal?: AbortSignal;
}

export class LlmError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
		this.name = "LlmError";
	}

	/** Client errors (bad key, bad request) will not succeed on retry. */
	get retryable(): boolean {
		return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
	}
}

interface RawUsage {
	prompt_tokens?: number;
	completion_tokens?: number;
	prompt_cache_hit_tokens?: number;
	prompt_tokens_details?: { cached_tokens?: number };
}

function toUsage(raw: RawUsage | undefined | null): TokenUsage {
	return {
		promptTokens: raw?.prompt_tokens ?? 0,
		cachedTokens: raw?.prompt_cache_hit_tokens ?? raw?.prompt_tokens_details?.cached_tokens ?? 0,
		completionTokens: raw?.completion_tokens ?? 0,
	};
}

/** A model server on this machine (scripts/mock-llm.mjs, or a local OpenAI-compatible server) needs no key. */
const isLocalEndpoint = (baseUrl: string): boolean => /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(baseUrl);

async function request(env: Bindings, options: ChatOptions, extra: Record<string, unknown>): Promise<Response> {
	if (!env.DEEPSEEK_API_KEY && !isLocalEndpoint(env.DEEPSEEK_BASE_URL)) {
		throw new LlmError("DEEPSEEK_API_KEY is not set. Add it to .dev.vars (local) or `wrangler secret put` (production).", 401);
	}
	const body: Record<string, unknown> = {
		model: options.model,
		messages: options.messages,
		max_tokens: options.maxTokens,
		thinking: { type: options.thinking ? "enabled" : "disabled" },
		...extra,
	};
	// Sampling parameters are ignored in thinking mode.
	if (!options.thinking && options.temperature !== undefined) body.temperature = options.temperature;

	let response: Response;
	try {
		response = await fetch(`${env.DEEPSEEK_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				...(env.DEEPSEEK_API_KEY ? { authorization: `Bearer ${env.DEEPSEEK_API_KEY}` } : {}),
			},
			body: JSON.stringify(body),
			signal: options.signal,
		});
	} catch (error) {
		throw new LlmError(`Could not reach DeepSeek: ${error instanceof Error ? error.message : String(error)}`, 0);
	}
	if (!response.ok) {
		const detail = (await response.text().catch(() => "")).slice(0, 400);
		throw new LlmError(`DeepSeek returned ${response.status}: ${detail}`, response.status);
	}
	return response;
}

/**
 * One-shot call in JSON mode. The prompt must mention "json" and show the
 * expected shape (a DeepSeek requirement). Throws if the reply is empty or not
 * valid JSON, so callers can retry.
 */
export async function chatJson<T>(env: Bindings, options: ChatOptions): Promise<{ data: T; usage: TokenUsage }> {
	const response = await request(env, options, { response_format: { type: "json_object" } });
	const payload = (await response.json()) as {
		choices?: { message?: { content?: string }; finish_reason?: string }[];
		usage?: RawUsage;
	};
	const choice = payload.choices?.[0];
	const content = choice?.message?.content?.trim() ?? "";
	if (!content) throw new LlmError("DeepSeek returned an empty JSON reply.", 502);
	if (choice?.finish_reason === "length") throw new LlmError("DeepSeek's JSON reply was cut off (max_tokens).", 502);
	try {
		return { data: JSON.parse(content) as T, usage: toUsage(payload.usage) };
	} catch {
		throw new LlmError("DeepSeek's reply was not valid JSON.", 502);
	}
}

export interface ChatStream {
	/** Text fragments in generation order. */
	text: AsyncGenerator<string, void, void>;
	/** Token usage; populated once `text` has been fully consumed. */
	usage: () => TokenUsage;
}

export async function chatStream(env: Bindings, options: ChatOptions): Promise<ChatStream> {
	const response = await request(env, options, { stream: true, stream_options: { include_usage: true } });
	if (!response.body) throw new LlmError("DeepSeek returned no response body.", 502);

	let usage = toUsage(null);
	const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();

	async function* text(): AsyncGenerator<string, void, void> {
		let buffer = "";
		try {
			for (;;) {
				const { value, done } = await reader.read();
				if (done) break;
				buffer += value;
				let newline: number;
				while ((newline = buffer.indexOf("\n")) !== -1) {
					const line = buffer.slice(0, newline).trim();
					buffer = buffer.slice(newline + 1);
					if (!line.startsWith("data:")) continue;
					const data = line.slice(5).trim();
					if (data === "[DONE]") return;
					let chunk: { choices?: { delta?: { content?: string | null } }[]; usage?: RawUsage | null };
					try {
						chunk = JSON.parse(data);
					} catch {
						continue;
					}
					if (chunk.usage) usage = toUsage(chunk.usage);
					const delta = chunk.choices?.[0]?.delta?.content;
					if (delta) yield delta;
				}
			}
		} finally {
			reader.releaseLock();
		}
	}

	return { text: text(), usage: () => usage };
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
