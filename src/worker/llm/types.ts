/**
 * The model layer's shared vocabulary. Callers ask `textModel(env, job)` for a
 * `TextModel` and never see which provider or wire protocol is behind it.
 */

export interface ChatMessage {
	role: "system" | "user" | "assistant";
	content: string;
}

export interface TokenUsage {
	/** Everything sent, cached or not. */
	promptTokens: number;
	/** The part of `promptTokens` served from the provider's prompt cache. */
	cachedTokens: number;
	completionTokens: number;
}

export interface ChatOptions {
	messages: ChatMessage[];
	/** Ceiling on the visible reply. Adapters raise it where reasoning shares the budget. */
	maxTokens: number;
	/** Ignored by providers and modes that do not take it. */
	temperature?: number;
	/** Let the model reason before answering. Off for play turns, which need to start fast. */
	reasoning?: boolean;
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

/** A provider reported a length stop. Never pass the partial reply to a JSON parser. */
export class OutputLimitError extends LlmError {
	constructor(
		host: string,
		readonly model: string,
		readonly usage: TokenUsage | undefined,
	) {
		super(`${host}'s reply was cut off at the token limit.`, 502);
		this.name = "OutputLimitError";
	}
}

export interface ChatStream {
	/** Text fragments in generation order. */
	text: AsyncGenerator<string, void, void>;
	/** Token usage; populated once `text` has been fully consumed. */
	usage: () => TokenUsage;
}

export interface TextModel {
	/** Model id, as recorded in the usage log. */
	readonly model: string;
	/** One-shot call whose reply is a JSON object. The prompt must ask for JSON and show the shape. */
	json<T>(options: ChatOptions): Promise<{ data: T; usage: TokenUsage }>;
	/** One-shot call returning the reply as plain text. */
	text(options: ChatOptions): Promise<{ text: string; usage: TokenUsage }>;
	/** Streaming call, for play turns. */
	stream(options: ChatOptions): Promise<ChatStream>;
}

/** What the model is being asked to do; each job can be given its own provider and model. */
export type Job = "play" | "ingest" | "cover";
export const JOBS: readonly Job[] = ["play", "ingest", "cover"];

/** Wire protocols the site can speak. */
export type Protocol = "openai" | "anthropic";

/**
 * Provider habits that differ inside one protocol:
 * - `deepseek`: reasoning is switched with `thinking: {type}`.
 * - `openai`:   `max_completion_tokens`, no sampling parameters.
 * - `claude`:   Anthropic's own API (no sampling parameters, effort instead of a thinking switch).
 * - `generic`:  the protocol's plain standard fields only.
 */
export type Dialect = "deepseek" | "openai" | "claude" | "generic";

export interface ModelConfig {
	job: Job;
	protocol: Protocol;
	/** Without a trailing slash. */
	baseUrl: string;
	/** Host name, used in error messages and the admin page. */
	host: string;
	apiKey: string | undefined;
	model: string;
	dialect: Dialect;
	/** "prompt" for providers without a JSON response mode. */
	jsonMode: "native" | "prompt";
	/** Merged into every request body last; a null value removes the field. */
	extraBody: Record<string, unknown>;
}
