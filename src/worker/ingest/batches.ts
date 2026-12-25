import type { Bindings } from "../env";
import type { IngestParams } from "./workflow";

// Each part instance can make 8 x 4 calls. The next instance with no pending
// parts gets its own allowance for cast, story and cover.
export const PARTS_PER_RUN = 8;

export async function pendingBatch(db: D1Database, bookId: string) {
	// Parallel completions need not form a contiguous prefix.
	const { results } = await db
		.prepare("SELECT idx FROM book_parts WHERE book_id = ? AND summary IS NULL ORDER BY idx LIMIT ?")
		.bind(bookId, PARTS_PER_RUN)
		.all<{ idx: number }>();
	return { indices: results.map((row) => row.idx) };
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
