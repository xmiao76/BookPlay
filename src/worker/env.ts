import type { Me } from "../shared/types";

/**
 * Everything the Worker reads from its environment. Declared by hand (rather than
 * using the generated `Env`) because `wrangler types` narrows vars to string
 * literals and cannot see secrets that are only set in production.
 */
export interface Bindings {
	DB: D1Database;
	BUCKET: R2Bucket;
	INGEST: Workflow;
	PLAYTHROUGH: DurableObjectNamespace;

	APP_NAME: string;
	DEEPSEEK_BASE_URL: string;
	MODEL_PLAY: string;
	MODEL_INGEST: string;

	// Secrets
	/** Comma-separated emails that are always allowed in and are admins. */
	ADMIN_EMAILS?: string;
	DEEPSEEK_API_KEY?: string;
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	/** "1" enables the localhost-only development sign-in. */
	DEV_LOGIN?: string;
}

export type AppEnv = {
	Bindings: Bindings;
	Variables: { user: Me };
};
