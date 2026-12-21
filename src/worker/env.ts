import type { Me } from "../shared/types";

/**
 * Everything the Worker reads from its environment. Declared by hand (rather than
 * using the generated `Env`) because `wrangler types` narrows vars to string
 * literals and cannot see secrets that are only set in production.
 */
/** Optional per-job providers: PLAY_*, INGEST_* and COVER_* versions of the LLM_* settings and keys. */
type JobSettings = Partial<
	Record<`${"PLAY" | "INGEST" | "COVER"}_${"PROTOCOL" | "BASE_URL" | "API_KEY" | "DIALECT" | "JSON_MODE" | "EXTRA_BODY"}`, string>
>;

export interface Bindings extends JobSettings {
	DB: D1Database;
	BUCKET: R2Bucket;
	INGEST: Workflow;
	PLAYTHROUGH: DurableObjectNamespace;

	APP_NAME: string;
	/** "open": any Google account may sign in. Otherwise (or unset): approved emails only. */
	SIGN_IN?: string;
	READING_IDLE_TIMEOUT_SECONDS?: number | string;
	READING_SYNC_INTERVAL_SECONDS?: number | string;

	// ---- Models (see src/worker/llm/config.ts for how these combine) ----
	/** "openai" (default) or "anthropic": the wire protocol of the default provider. */
	LLM_PROTOCOL?: string;
	/** Address of the default provider. */
	LLM_BASE_URL?: string;
	/** auto (default), deepseek, openai, claude or generic. */
	LLM_DIALECT?: string;
	/** "native" (default) or "prompt" for providers without a JSON response mode. */
	LLM_JSON_MODE?: string;
	/** JSON object merged into every request body. */
	LLM_EXTRA_BODY?: string;
	MODEL_PLAY: string;
	MODEL_INGEST: string;
	/** Defaults to MODEL_INGEST. */
	MODEL_COVER?: string;

	/** "svg" (default: the text model draws it), "image" (an image model) or "off". */
	COVER_ART?: string;
	/** "off" (default) or "on": whether the cover model reasons before drawing. */
	COVER_REASONING?: string;
	IMAGE_BASE_URL?: string;
	IMAGE_MODEL?: string;
	/** For example "1024x1536". */
	IMAGE_SIZE?: string;

	/** Older name for the DeepSeek address; LLM_BASE_URL replaces it. */
	DEEPSEEK_BASE_URL?: string;

	// ---- Secrets ----
	/** Comma-separated emails that are always allowed in and are admins. */
	ADMIN_EMAILS?: string;
	/** Key of the default provider. */
	LLM_API_KEY?: string;
	/** Older name, still used for DeepSeek addresses when LLM_API_KEY is not set. */
	DEEPSEEK_API_KEY?: string;
	IMAGE_API_KEY?: string;
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	/** "1" enables the localhost-only development sign-in. */
	DEV_LOGIN?: string;
}

export type AppEnv = {
	Bindings: Bindings;
	/** `user` is set by requireUser/requireAdmin; `viewer` by optionalUser (null when signed out). */
	Variables: { user: Me; viewer: Me | null };
};
