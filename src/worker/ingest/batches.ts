import type { Bindings } from "../env";
import type { IngestParams } from "./workflow";

// Workers Free allows 50 external requests per instance. On DeepSeek, eight
// parts at four attempts each leave room for cast, bible and cover retries.
export const PARTS_PER_RUN = 8;

export async function pendingBatch(db: D1Database, bookId: string) {
	// Parallel completions need not form a contiguous prefix. Fetch one extra
	// index to decide whether to hand off, without caching any text in a step.
	const { results } = await db
		.prepare("SELECT idx FROM book_parts WHERE book_id = ? AND summary IS NULL ORDER BY idx LIMIT ?")
		.bind(bookId, PARTS_PER_RUN + 1)
		.all<{ idx: number }>();
	return { indices: results.slice(0, PARTS_PER_RUN).map((row) => row.idx), more: results.length > PARTS_PER_RUN };
}

/** The attempt identifies the current instance for both cancellation and retries. */
export async function startIngest(env: Bindings, bookId: string, attempt: number): Promise<void> {
	const id = `${bookId}-${attempt}`;
	try {
		await env.INGEST.create({ id, params: { bookId, attempt } satisfies IngestParams });
	} catch (error) {
		// A workflow step can replay after a successful create whose response was lost.
		const instance = await env.INGEST.get(id).catch(() => null);
		const state = await instance?.status().catch(() => null);
		if (!state || state.status === "unknown") throw error;
	}
}
