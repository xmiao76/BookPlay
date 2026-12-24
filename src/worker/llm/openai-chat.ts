/**
 * OpenAI Chat Completions protocol: POST <base>/chat/completions.
 *
 * Spoken by DeepSeek, OpenAI, Gemini's and Mistral's compatible endpoints,
 * OpenRouter, Ollama and most other providers. The base address includes any
 * version segment the provider wants (https://api.openai.com/v1,
 * https://api.deepseek.com).
 */
import { requireKey } from "./config";
import { parseJsonReply } from "./json";
import { type ChatOptions, type ChatStream, LlmError, type ModelConfig, OutputLimitError, type TextModel, type TokenUsage } from "./types";

interface RawUsage {
	prompt_tokens?: number;
	completion_tokens?: number;
	/** DeepSeek. */
	prompt_cache_hit_tokens?: number;
	/** OpenAI and most compatible providers. */
	prompt_tokens_details?: { cached_tokens?: number } | null;
}

export function toUsage(raw: RawUsage | undefined | null): TokenUsage {
	return {
		promptTokens: raw?.prompt_tokens ?? 0,
		cachedTokens: raw?.prompt_cache_hit_tokens ?? raw?.prompt_tokens_details?.cached_tokens ?? 0,
		completionTokens: raw?.completion_tokens ?? 0,
	};
}

/** Room for hidden reasoning where it shares the reply's token budget. */
const REASONING_HEADROOM = 8000;

/** The request body for one call. Exported for tests. */
export function buildBody(config: ModelConfig, options: ChatOptions, mode: "json" | "text" | "stream"): Record<string, unknown> {
	const body: Record<string, unknown> = { model: config.model, messages: options.messages };

	switch (config.dialect) {
		case "deepseek":
			// Reasoning is on by default on DeepSeek's side, so it is always stated.
			// While reasoning, the reasoning itself counts against the limit.
			body.max_tokens = options.reasoning ? options.maxTokens + REASONING_HEADROOM * 2 : options.maxTokens;
			body.thinking = { type: options.reasoning ? "enabled" : "disabled" };
			// Sampling parameters are ignored while reasoning.
			if (!options.reasoning && options.temperature !== undefined) body.temperature = options.temperature;
			break;
		case "openai":
			// Current OpenAI models reason before answering, count that against the
			// limit, and reject sampling parameters. Set PLAY_EXTRA_BODY and friends
			// for anything model-specific, such as {"reasoning_effort":"low"}.
			body.max_completion_tokens = Math.max(options.maxTokens, REASONING_HEADROOM);
			break;
		default:
			body.max_tokens = options.maxTokens;
			if (options.temperature !== undefined) body.temperature = options.temperature;
	}

	if (mode === "json" && config.jsonMode === "native") body.response_format = { type: "json_object" };
	if (mode === "stream") {
		body.stream = true;
		body.stream_options = { include_usage: true };
	}

	for (const [key, value] of Object.entries(config.extraBody)) {
		if (value === null) delete body[key];
		else body[key] = value;
	}
	return body;
}

async function send(config: ModelConfig, options: ChatOptions, mode: "json" | "text" | "stream"): Promise<Response> {
	requireKey(config);
	let response: Response;
	try {
		response = await fetch(`${config.baseUrl}/chat/completions`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
			},
			body: JSON.stringify(buildBody(config, options, mode)),
			signal: options.signal,
		});
	} catch (error) {
		throw new LlmError(`Could not reach ${config.host}: ${error instanceof Error ? error.message : String(error)}`, 0);
	}
	if (!response.ok) {
		const detail = (await response.text().catch(() => "")).slice(0, 400);
		throw new LlmError(`${config.host} returned ${response.status}: ${detail}`, response.status);
	}
	return response;
}

interface Completion {
	choices?: { message?: { content?: string | null }; finish_reason?: string }[];
	usage?: RawUsage;
}

async function complete(config: ModelConfig, options: ChatOptions, mode: "json" | "text"): Promise<{ content: string; usage: TokenUsage }> {
	const response = await send(config, options, mode);
	const payload = (await response.json()) as Completion;
	const choice = payload.choices?.[0];
	if (choice?.finish_reason === "length") {
		throw new OutputLimitError(config.host, config.model, payload.usage && toUsage(payload.usage));
	}
	const content = choice?.message?.content?.trim() ?? "";
	if (!content) throw new LlmError(`${config.host} returned an empty reply.`, 502);
	return { content, usage: toUsage(payload.usage) };
}

/** Yields the text of a chat-completions event stream and records its usage. Exported for tests. */
export function readStream(body: ReadableStream<Uint8Array>): ChatStream {
	let usage = toUsage(null);
	const reader = body.pipeThrough(new TextDecoderStream()).getReader();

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

export function createOpenAiModel(config: ModelConfig): TextModel {
	return {
		model: config.model,
		async json<T>(options: ChatOptions) {
			const { content, usage } = await complete(config, options, "json");
			return { data: parseJsonReply<T>(content, config.host), usage };
		},
		async text(options: ChatOptions) {
			const { content, usage } = await complete(config, options, "text");
			return { text: content, usage };
		},
		async stream(options: ChatOptions) {
			const response = await send(config, options, "stream");
			if (!response.body) throw new LlmError(`${config.host} returned no response body.`, 502);
			return readStream(response.body);
		},
	};
}
