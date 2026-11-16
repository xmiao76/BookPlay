/**
 * Works out which provider, protocol and model each job uses, from settings.
 *
 * Default provider (all jobs):
 *   LLM_PROTOCOL   "openai" (default) or "anthropic"
 *   LLM_BASE_URL   provider address; defaults to DeepSeek for "openai" and
 *                  to Anthropic for "anthropic"
 *   LLM_API_KEY    secret; for DeepSeek addresses the older DEEPSEEK_API_KEY
 *                  is used when this is not set
 *   MODEL_PLAY, MODEL_INGEST, MODEL_COVER (cover defaults to the ingest model)
 *
 * Any job can be pointed elsewhere with PLAY_*, INGEST_* or COVER_* versions of
 * PROTOCOL, BASE_URL, API_KEY, DIALECT, JSON_MODE and EXTRA_BODY. The cover job
 * follows the ingest job unless it has settings of its own.
 *
 * A key is only ever sent to the host it was configured for: a job that moves to
 * another host needs its own <JOB>_API_KEY.
 */
import { type Dialect, type Job, JOBS, LlmError, type ModelConfig, type Protocol } from "./types";

/** Where settings are read from: the Worker's `Bindings`, or a plain object in tests. */
export type ModelEnv = object;

const DEEPSEEK_URL = "https://api.deepseek.com";
const ANTHROPIC_URL = "https://api.anthropic.com";

const DIALECTS: readonly Dialect[] = ["deepseek", "openai", "claude", "generic"];

function setting(env: ModelEnv, name: string): string | undefined {
	const value = (env as Record<string, unknown>)[name];
	return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** Thrown for settings that cannot work. Not retryable. */
function misconfigured(message: string): LlmError {
	return new LlmError(message, 400);
}

export function hostOf(baseUrl: string): string {
	try {
		return new URL(baseUrl).hostname.toLowerCase();
	} catch {
		throw misconfigured(`"${baseUrl}" is not a valid model address. Use a full URL such as https://api.deepseek.com.`);
	}
}

/** A model server on this machine (scripts/mock-llm.mjs, Ollama, ...) needs no key. */
export function isLocalHost(host: string): boolean {
	return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}

const isDeepSeek = (host: string): boolean => host === "deepseek.com" || host.endsWith(".deepseek.com");

function parseProtocol(value: string | undefined, name: string): Protocol | undefined {
	if (value === undefined) return undefined;
	const protocol = value.toLowerCase();
	if (protocol === "openai" || protocol === "anthropic") return protocol;
	throw misconfigured(`${name} must be "openai" or "anthropic", not "${value}".`);
}

function defaultDialect(protocol: Protocol, host: string): Dialect {
	if (isDeepSeek(host)) return "deepseek";
	if (protocol === "openai") return host === "api.openai.com" ? "openai" : "generic";
	return host === "api.anthropic.com" ? "claude" : "generic";
}

function parseDialect(value: string | undefined, name: string): Dialect | undefined {
	if (value === undefined || value.toLowerCase() === "auto") return undefined;
	const dialect = value.toLowerCase() as Dialect;
	if (DIALECTS.includes(dialect)) return dialect;
	throw misconfigured(`${name} must be one of auto, ${DIALECTS.join(", ")}; not "${value}".`);
}

function parseExtraBody(value: string | undefined, name: string): Record<string, unknown> {
	if (value === undefined) return {};
	try {
		const parsed: unknown = JSON.parse(value);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
	} catch {
		// fall through
	}
	throw misconfigured(`${name} must be a JSON object, for example {"reasoning_effort":"low"}.`);
}

/** Setting prefixes to try for a job, most specific first. */
function prefixes(job: Job): string[] {
	if (job === "cover") return ["COVER", "INGEST", "LLM"];
	return [job.toUpperCase(), "LLM"];
}

function modelName(env: ModelEnv, job: Job): string {
	const model =
		job === "play"
			? setting(env, "MODEL_PLAY")
			: job === "ingest"
				? setting(env, "MODEL_INGEST")
				: (setting(env, "MODEL_COVER") ?? setting(env, "MODEL_INGEST"));
	if (!model) throw misconfigured(`No model is set for the ${job} job (MODEL_${job.toUpperCase()}).`);
	return model;
}

export function resolveModel(env: ModelEnv, job: Job): ModelConfig {
	// The older name must not linger beside the new one: whichever lost would be
	// ignored without a word (for instance a local stand-in address in .dev.vars).
	const current = setting(env, "LLM_BASE_URL");
	const older = setting(env, "DEEPSEEK_BASE_URL");
	if (current !== undefined && older !== undefined && current.replace(/\/+$/, "") !== older.replace(/\/+$/, "")) {
		throw misconfigured("Both LLM_BASE_URL and the older DEEPSEEK_BASE_URL are set, to different addresses. Remove DEEPSEEK_BASE_URL.");
	}

	const chain = prefixes(job);
	/** First prefix in the chain that sets `name`, with the prefix that set it. */
	const find = (name: string): { value: string; from: string } | undefined => {
		for (const prefix of chain) {
			const value = setting(env, `${prefix}_${name}`);
			if (value !== undefined) return { value, from: `${prefix}_${name}` };
		}
		return undefined;
	};

	const protocol = protocolFrom(env, chain, 0);
	const baseUrl = addressFrom(env, chain, 0, protocol);
	const host = hostOf(baseUrl);

	// A key travels only to the host it was set next to: the level that sets a
	// key must itself resolve to the address this job ended up with.
	let apiKey: string | undefined;
	for (let level = 0; level < chain.length; level++) {
		const key = setting(env, `${chain[level]}_API_KEY`);
		if (key === undefined) continue;
		if (hostOf(addressFrom(env, chain, level, protocolFrom(env, chain, level))) === host) {
			apiKey = key;
			break;
		}
	}
	if (apiKey === undefined && isDeepSeek(host)) apiKey = setting(env, "DEEPSEEK_API_KEY");

	const dialectSetting = find("DIALECT");
	const jsonMode = find("JSON_MODE");
	if (jsonMode && jsonMode.value !== "native" && jsonMode.value !== "prompt") {
		throw misconfigured(`${jsonMode.from} must be "native" or "prompt", not "${jsonMode.value}".`);
	}
	const extra = find("EXTRA_BODY");

	return {
		job,
		protocol,
		baseUrl,
		host,
		apiKey,
		model: modelName(env, job),
		dialect: parseDialect(dialectSetting?.value, dialectSetting?.from ?? "LLM_DIALECT") ?? defaultDialect(protocol, host),
		jsonMode: (jsonMode?.value as "native" | "prompt" | undefined) ?? "native",
		extraBody: parseExtraBody(extra?.value, extra?.from ?? "LLM_EXTRA_BODY"),
	};
}

/** The protocol in force at `level` of the chain: the first one set there or further along, else "openai". */
function protocolFrom(env: ModelEnv, chain: string[], level: number): Protocol {
	for (let i = level; i < chain.length; i++) {
		const protocol = parseProtocol(setting(env, `${chain[i]}_PROTOCOL`), `${chain[i]}_PROTOCOL`);
		if (protocol) return protocol;
	}
	return "openai";
}

/**
 * The address a job speaking `protocol` gets, looking from `level` of the chain
 * onwards. An address belongs to the protocol it was written for, so a job that
 * switches protocol on its own does not inherit an address meant for another one.
 */
function addressFrom(env: ModelEnv, chain: string[], level: number, protocol: Protocol): string {
	for (let i = level; i < chain.length; i++) {
		const url = setting(env, `${chain[i]}_BASE_URL`);
		if (url !== undefined && protocolFrom(env, chain, i) === protocol) return url.replace(/\/+$/, "");
	}
	const fallback = protocol === "anthropic" ? ANTHROPIC_URL : (setting(env, "DEEPSEEK_BASE_URL") ?? DEEPSEEK_URL);
	return fallback.replace(/\/+$/, "");
}

/** Refuses to call a remote provider without a key, with a message an admin can act on. */
export function requireKey(config: ModelConfig): void {
	if (config.apiKey || isLocalHost(config.host)) return;
	throw new LlmError(
		`No API key is set for ${config.host} (the ${config.job} job). Add it to .dev.vars locally, or with \`wrangler secret put\` in production.`,
		401,
	);
}

// ------------------------------------------------------------------ pictures
export type CoverArt = "svg" | "image" | "off";

export function coverArtMode(env: ModelEnv): CoverArt {
	const value = (setting(env, "COVER_ART") ?? "svg").toLowerCase();
	if (value === "svg" || value === "image" || value === "off") return value;
	throw misconfigured(`COVER_ART must be "svg", "image" or "off", not "${value}".`);
}

/**
 * Whether the cover model reasons before it draws (COVER_REASONING: "off" by
 * default, or "on"). Tried on DeepSeek with the three sample books: reasoning
 * took about five minutes and five times the tokens per cover, against about a
 * minute without, and the drawings were no better for it.
 */
export function coverReasoning(env: ModelEnv): boolean {
	const value = (setting(env, "COVER_REASONING") ?? "off").toLowerCase();
	if (value === "on" || value === "off") return value === "on";
	throw misconfigured(`COVER_REASONING must be "on" or "off", not "${value}".`);
}

export interface ImageConfig {
	baseUrl: string;
	host: string;
	apiKey: string | undefined;
	model: string;
	/** For example "1024x1536". Left out of the request when not set, as some providers reject it. */
	size: string | undefined;
	extraBody: Record<string, unknown>;
}

export function resolveImageModel(env: ModelEnv): ImageConfig {
	const baseUrl = setting(env, "IMAGE_BASE_URL")?.replace(/\/+$/, "");
	const model = setting(env, "IMAGE_MODEL");
	if (!baseUrl || !model) {
		throw misconfigured('COVER_ART is "image", which needs IMAGE_BASE_URL and IMAGE_MODEL (and usually the IMAGE_API_KEY secret).');
	}
	return {
		baseUrl,
		host: hostOf(baseUrl),
		apiKey: setting(env, "IMAGE_API_KEY"),
		model,
		size: setting(env, "IMAGE_SIZE"),
		extraBody: parseExtraBody(setting(env, "IMAGE_EXTRA_BODY"), "IMAGE_EXTRA_BODY"),
	};
}

// --------------------------------------------------------------- admin page
export interface ModelSummary {
	job: Job;
	protocol: Protocol | null;
	host: string | null;
	model: string | null;
	keySet: boolean;
	/** Set when the settings for this job cannot work. */
	problem: string | null;
}

/** What the admin page shows: where each job goes, never the key itself. */
export function describeModels(env: ModelEnv): ModelSummary[] {
	return JOBS.map((job) => {
		try {
			const config = resolveModel(env, job);
			const keySet = !!config.apiKey;
			return {
				job,
				protocol: config.protocol,
				host: config.host,
				model: config.model,
				keySet,
				problem: keySet || isLocalHost(config.host) ? null : `No API key is set for ${config.host}.`,
			};
		} catch (error) {
			return { job, protocol: null, host: null, model: null, keySet: false, problem: error instanceof Error ? error.message : String(error) };
		}
	});
}
