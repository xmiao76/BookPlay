/**
 * Anthropic Messages protocol, through the official SDK.
 *
 * The address is configurable, so this also serves other providers that speak
 * the same format (DeepSeek's is https://api.deepseek.com/anthropic). The
 * "claude" dialect is Anthropic's own API, whose current models differ from the
 * rest in a few ways that matter here:
 *   - sampling parameters such as temperature are rejected, so none are sent;
 *   - thinking cannot be switched off, so depth is set with `effort`, and the
 *     token limit is raised because thinking shares it with the reply;
 *   - prompt caching is opt-in, so the large fixed system block is marked;
 *   - a request can be declined (`stop_reason: "refusal"`); server-side fallback
 *     is requested on the models that support it.
 */
import Anthropic from "@anthropic-ai/sdk";
import { requireKey } from "./config";
import { parseJsonReply } from "./json";
import { type ChatMessage, type ChatOptions, type ChatStream, LlmError, type ModelConfig, OutputLimitError, type TextModel, type TokenUsage } from "./types";

const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** Models whose declined requests Anthropic can re-run on another model inside the same call. */
const FALLBACK_MODELS = /^claude-(?:fable-5-[12]|opus-5(?:-5)?|sonnet-5-5)$/;

/** Reply-token floor on Claude, where thinking shares the limit. */
const CLAUDE_MIN_TOKENS = 16_000;
const CLAUDE_MIN_TOKENS_REASONING = 32_000;
/** Extra room for reasoning on other providers of this format. */
const REASONING_HEADROOM = 16_000;

export interface AnthropicTurn {
	role: "user" | "assistant";
	content: string;
}

/**
 * Reshapes a chat for this format: system text is a separate field, turns of
 * the same speaker are merged, and the conversation must open with the user
 * (a story that opens with narration gets a one-line cue in front).
 */
export function toAnthropicMessages(messages: ChatMessage[]): { system: string; messages: AnthropicTurn[] } {
	const system: string[] = [];
	const turns: AnthropicTurn[] = [];
	for (const message of messages) {
		if (message.role === "system") {
			system.push(message.content);
			continue;
		}
		const previous = turns.at(-1);
		if (previous && previous.role === message.role) previous.content += `\n\n${message.content}`;
		else turns.push({ role: message.role, content: message.content });
	}
	if (turns.length === 0 || turns[0].role === "assistant") turns.unshift({ role: "user", content: "(The story begins.)" });
	return { system: system.join("\n\n"), messages: turns };
}

/** The request for one call, before the SDK adds streaming. Exported for tests. */
export function buildParams(config: ModelConfig, options: ChatOptions): Record<string, unknown> {
	const { system, messages } = toAnthropicMessages(options.messages);
	const params: Record<string, unknown> = { model: config.model, messages };

	if (config.dialect === "claude") {
		params.max_tokens = Math.max(options.maxTokens * 2, options.reasoning ? CLAUDE_MIN_TOKENS_REASONING : CLAUDE_MIN_TOKENS);
		// The system prompt is the large part that repeats from turn to turn.
		if (system) params.system = [{ type: "text", text: system, cache_control: { type: "ephemeral" } }];
		params.output_config = { effort: options.reasoning ? "high" : "low" };
		if (FALLBACK_MODELS.test(config.model)) params.fallbacks = "default";
	} else {
		params.max_tokens = options.reasoning ? options.maxTokens + REASONING_HEADROOM : options.maxTokens;
		if (system) params.system = system;
		if (config.dialect === "deepseek") {
			// DeepSeek reasons by default and ignores the budget; the SDK's types want one.
			params.thinking = options.reasoning ? { type: "enabled", budget_tokens: REASONING_HEADROOM } : { type: "disabled" };
		}
		if (!options.reasoning && options.temperature !== undefined) params.temperature = options.temperature;
	}

	for (const [key, value] of Object.entries(config.extraBody)) {
		if (value === null) delete params[key];
		else params[key] = value;
	}
	return params;
}

interface RawUsage {
	input_tokens?: number | null;
	output_tokens?: number | null;
	cache_read_input_tokens?: number | null;
	cache_creation_input_tokens?: number | null;
}

/** In this format `input_tokens` leaves out cached tokens, so they are added back. */
export function toUsage(raw: RawUsage | null | undefined): TokenUsage {
	const cached = raw?.cache_read_input_tokens ?? 0;
	return {
		promptTokens: (raw?.input_tokens ?? 0) + cached + (raw?.cache_creation_input_tokens ?? 0),
		cachedTokens: cached,
		completionTokens: raw?.output_tokens ?? 0,
	};
}

/** The parts of the SDK's stream that are used here; the stable and beta streams both fit. */
interface StreamLike {
	[Symbol.asyncIterator](): AsyncIterator<{ type: string; delta?: { type?: string; text?: string } }>;
	finalMessage(): Promise<{
		content: { type: string; text?: string }[];
		stop_reason: string | null;
		usage: RawUsage;
	}>;
}

function open(config: ModelConfig, options: ChatOptions): StreamLike {
	requireKey(config);
	const client = new Anthropic({
		// A local server needs no key, but the SDK insists on a value.
		apiKey: config.apiKey ?? "no-key-needed",
		authToken: null,
		baseURL: config.baseUrl,
		maxRetries: 1,
	});
	const params = buildParams(config, options);
	const request = { signal: options.signal };
	if (params.fallbacks !== undefined) {
		type BetaParams = Parameters<typeof client.beta.messages.stream>[0];
		return client.beta.messages.stream({ ...params, betas: [FALLBACK_BETA] } as unknown as BetaParams, request) as unknown as StreamLike;
	}
	type Params = Parameters<typeof client.messages.stream>[0];
	return client.messages.stream(params as unknown as Params, request) as unknown as StreamLike;
}

function toLlmError(error: unknown, config: ModelConfig): LlmError {
	if (error instanceof LlmError) return error;
	const message = (error instanceof Error ? error.message : String(error)).slice(0, 400);
	// Most specific first: a connection failure is an APIError without a status.
	if (error instanceof Anthropic.APIConnectionError) return new LlmError(`Could not reach ${config.host}: ${message}`, 0);
	if (error instanceof Anthropic.APIError && typeof error.status === "number") {
		return new LlmError(`${config.host} returned ${error.status}: ${message}`, error.status);
	}
	return new LlmError(`Could not reach ${config.host}: ${message}`, 0);
}

/** A declined request will be declined again, so it is reported as a client error. */
function checkStop(stopReason: string | null, config: ModelConfig, wholeReplyUsage?: TokenUsage): void {
	if (stopReason === "refusal") throw new LlmError(`${config.host} declined this request.`, 422);
	if (wholeReplyUsage && stopReason === "max_tokens") throw new OutputLimitError(config.host, config.model, wholeReplyUsage);
}

async function complete(config: ModelConfig, options: ChatOptions): Promise<{ content: string; usage: TokenUsage }> {
	try {
		// Streamed even for one-shot calls: long replies outlive plain request timeouts.
		const final = await open(config, options).finalMessage();
		const usage = toUsage(final.usage);
		checkStop(final.stop_reason, config, usage);
		const content = final.content
			.map((block) => (block.type === "text" ? (block.text ?? "") : ""))
			.join("")
			.trim();
		if (!content) throw new LlmError(`${config.host} returned an empty reply.`, 502);
		return { content, usage };
	} catch (error) {
		throw toLlmError(error, config);
	}
}

export function createAnthropicModel(config: ModelConfig): TextModel {
	return {
		model: config.model,
		async json<T>(options: ChatOptions) {
			const { content, usage } = await complete(config, options);
			return { data: parseJsonReply<T>(content, config.host), usage };
		},
		async text(options: ChatOptions) {
			const { content, usage } = await complete(config, options);
			return { text: content, usage };
		},
		async stream(options: ChatOptions): Promise<ChatStream> {
			let usage = toUsage(null);
			let stream: StreamLike;
			try {
				stream = open(config, options);
			} catch (error) {
				throw toLlmError(error, config);
			}
			async function* text(): AsyncGenerator<string, void, void> {
				try {
					for await (const event of stream) {
						if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) yield event.delta.text;
					}
					const final = await stream.finalMessage();
					usage = toUsage(final.usage);
					checkStop(final.stop_reason, config);
				} catch (error) {
					throw toLlmError(error, config);
				}
			}
			return { text: text(), usage: () => usage };
		},
	};
}
