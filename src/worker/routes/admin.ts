/** Admin routes: add and manage books, manage who may sign in, see usage. */
import { Hono } from "hono";
import { bookFileProblem, isEpub, MAX_TEXT_BYTES } from "../../shared/bookUpload";
import type { AllowlistEntry, ModelCheck, ModelsReport, UpdateBookRequest, UsageReport, UsageRow } from "../../shared/types";
import { requireAdmin } from "../auth/session";
import { getAdminBook, listAdminBooks, STALE_STAGE_MS } from "../db/queries";
import type { AppEnv, Bindings } from "../env";
import { startIngest } from "../ingest/batches";
import { extractEpub } from "../ingest/epub";
import type { IngestParams } from "../ingest/workflow";
import { badRequest, conflict, notFound, readJson } from "../lib/http";
import { logUsage, textModel } from "../llm";
import { coverArtMode, describeModels, isLocalHost, resolveImageModel } from "../llm/config";
import { JOBS } from "../llm/types";
import { newId, now, parseEmailList } from "../lib/util";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use("*", requireAdmin);

/** Decodes an uploaded text file: UTF-8 first, then UTF-16, GB18030 (Chinese) and Windows-1252. */
export function decodeText(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(buffer);
	try {
		return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(buffer);
	} catch {
		// Not UTF-8: fall through to legacy encodings.
	}
	try {
		const text = new TextDecoder("gb18030").decode(buffer);
		const sample = text.slice(0, 5000);
		const cjk = (sample.match(/\p{Script=Han}/gu) ?? []).length;
		if (sample.length > 0 && cjk / sample.length > 0.2) return text;
	} catch {
		// Encoding not available in this runtime.
	}
	try {
		return new TextDecoder("windows-1252").decode(buffer);
	} catch {
		return new TextDecoder("utf-8").decode(buffer);
	}
}

/** "alice_in_wonderland.txt" -> "Alice In Wonderland" */
function titleFromFilename(filename: string): string {
	const base = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
	return base.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase()) || "Untitled book";
}

async function stopIngest(env: Bindings, bookId: string, attempt: number): Promise<void> {
	try {
		const instance = await env.INGEST.get(`${bookId}-${attempt}`);
		await instance.terminate();
	} catch {
		// Already finished, or never started.
	}
}

// ------------------------------------------------------------------- books
adminRoutes.get("/books", async (c) => c.json({ books: await listAdminBooks(c.env, c.var.user.id) }));

adminRoutes.post("/books", async (c) => {
	const form = await c.req.parseBody();
	const file = form.file;
	const pasted = typeof form.text === "string" ? form.text : "";
	let titleInput = typeof form.title === "string" ? form.title.trim() : "";
	let authorInput = typeof form.author === "string" ? form.author.trim() : "";

	let text: string;
	let filename = "";
	if (file instanceof File) {
		const problem = bookFileProblem(file);
		if (problem) throw badRequest(problem);
		filename = file.name;
		if (isEpub(file)) {
			const epub = await extractEpub(file);
			text = epub.text;
			titleInput ||= epub.title;
			authorInput ||= epub.author;
		} else {
			text = decodeText(await file.arrayBuffer());
		}
	} else if (pasted.trim()) {
		if (pasted.length > MAX_TEXT_BYTES) throw badRequest("That text is larger than 8 MB.");
		text = pasted;
	} else {
		throw badRequest("Choose a .txt or .epub file, or paste the book's text.");
	}
	if (text.trim().length < 1500 && text.trim().split(/\s+/).length < 200) {
		throw badRequest("That text is too short to make a playable book.");
	}

	const bookId = newId();
	const sourceKey = `books/${bookId}/source.txt`;
	const title = titleInput || (filename ? titleFromFilename(filename) : "Untitled book");
	const timestamp = now();

	await c.env.BUCKET.put(sourceKey, text, { httpMetadata: { contentType: "text/plain; charset=utf-8" } });
	await c.env.DB.prepare(
		`INSERT INTO books (id, title, author, title_locked, author_locked, status, stage, progress, source_key, created_by, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, 'queued', 'Waiting to start', 0, ?, ?, ?, ?)`,
	)
		// Keep admin overrides and EPUB metadata through analysis and retries.
		.bind(bookId, title, authorInput || null, titleInput ? 1 : 0, authorInput ? 1 : 0, sourceKey, c.var.user.id, timestamp, timestamp)
		.run();
	await queueIngest(c.env, bookId, 0);

	return c.json({ book: await getAdminBook(c.env, bookId, c.var.user.id) });
});

async function queueIngest(env: Bindings, bookId: string, attempt: number) {
	try {
		await startIngest(env, bookId, attempt);
	} catch (error) {
		await env.DB.prepare(
			`UPDATE books SET status = 'failed', stage = NULL, error = 'Could not start processing. Please retry.', updated_at = ?
			 WHERE id = ? AND attempt = ? AND status = 'queued'`,
		).bind(now(), bookId, attempt).run();
		throw error;
	}
}

adminRoutes.post("/books/:id/retry", async (c) => {
	const bookId = c.req.param("id");
	// Claim a failed run once. A second click must not stop a live batch.
	const row = await c.env.DB.prepare(
		`UPDATE books SET status = 'queued', stage = 'Resuming processing', error = NULL, attempt = attempt + 1, updated_at = ?
		 WHERE id = ? AND status = 'failed' RETURNING attempt`,
	).bind(now(), bookId).first<{ attempt: number }>();
	if (!row) {
		if (!(await c.env.DB.prepare("SELECT 1 FROM books WHERE id = ?").bind(bookId).first())) throw notFound("That book no longer exists.");
		throw conflict("Only a failed book can be retried.");
	}
	await queueIngest(c.env, bookId, row.attempt);
	return c.json({ book: await getAdminBook(c.env, bookId, c.var.user.id) });
});

adminRoutes.patch("/books/:id", async (c) => {
	const bookId = c.req.param("id");
	const body = await readJson<UpdateBookRequest>(c.req.raw);
	const sets: string[] = [];
	const values: (string | null)[] = [];
	const text = (value: string | null | undefined, max: number) => (value == null ? null : value.trim().slice(0, max) || null);

	if (body.title !== undefined) {
		const title = text(body.title, 200);
		if (!title) throw badRequest("A book needs a title.");
		sets.push("title = ?", "title_locked = 1");
		values.push(title);
	}
	const optional: [column: string, value: string | null | undefined, max: number][] = [
		["author", body.author, 200],
		["description", body.description, 600],
		["published_year", body.publishedYear, 20],
	];
	for (const [column, value, max] of optional) {
		if (value === undefined) continue;
		sets.push(`${column} = ?`);
		values.push(text(value, max));
		// An author set by hand stays put if the book is processed again.
		if (column === "author") sets.push("author_locked = 1");
	}
	if (sets.length === 0) throw badRequest("Nothing to change.");

	const result = await c.env.DB.prepare(`UPDATE books SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`)
		.bind(...values, now(), bookId)
		.run();
	if (!result.meta.changes) throw notFound("That book no longer exists.");
	return c.json({ book: await getAdminBook(c.env, bookId, c.var.user.id) });
});

/**
 * Draws a new cover for a book that is already playable. The drawing runs in
 * the background (it can take a minute or two) and the book stays playable;
 * the admin page watches `stage` to see when it is done.
 */
adminRoutes.post("/books/:id/cover", async (c) => {
	const bookId = c.req.param("id");
	let mode: string;
	try {
		mode = coverArtMode(c.env);
	} catch (error) {
		throw badRequest(error instanceof Error ? error.message : "The cover settings are not valid.");
	}
	if (mode === "off") throw conflict('Cover pictures are switched off (COVER_ART is "off").');

	// Claim the book, so two clicks cannot draw two covers at once. A claim
	// older than the stale limit belongs to a run that died, and may be taken over.
	const timestamp = now();
	const claimed = await c.env.DB.prepare(
		`UPDATE books SET stage = 'Drawing the cover', error = NULL, updated_at = ?1
		 WHERE id = ?2 AND status = 'ready' AND (stage IS NULL OR updated_at < ?1 - ?3)`,
	)
		.bind(timestamp, bookId, STALE_STAGE_MS)
		.run();
	if (!claimed.meta.changes) {
		const row = await c.env.DB.prepare(`SELECT status FROM books WHERE id = ?`).bind(bookId).first<{ status: string }>();
		if (!row) throw notFound("That book no longer exists.");
		throw conflict(row.status === "ready" ? "A cover is already being drawn for this book." : "Only a finished book can be given a new cover.");
	}

	try {
		await c.env.INGEST.create({ id: `${bookId}-cover-${timestamp}`, params: { bookId, task: "cover" } satisfies IngestParams });
	} catch (error) {
		await c.env.DB.prepare(`UPDATE books SET stage = NULL WHERE id = ? AND status = 'ready'`).bind(bookId).run();
		throw error;
	}
	return c.json({ book: await getAdminBook(c.env, bookId, c.var.user.id) });
});

adminRoutes.delete("/books/:id", async (c) => {
	const bookId = c.req.param("id");
	const row = await c.env.DB.prepare(`SELECT attempt, source_key FROM books WHERE id = ?`)
		.bind(bookId)
		.first<{ attempt: number; source_key: string }>();
	if (!row) return c.json({ ok: true });

	await stopIngest(c.env, bookId, row.attempt);
	// Parts, characters, playthroughs and their messages go with it (ON DELETE CASCADE).
	await c.env.DB.prepare(`DELETE FROM books WHERE id = ?`).bind(bookId).run();
	// Everything stored for the book: its text and any covers.
	const stored = await c.env.BUCKET.list({ prefix: `books/${bookId}/` });
	const keys = new Set([row.source_key, ...stored.objects.map((object) => object.key)]);
	await c.env.BUCKET.delete([...keys]);
	return c.json({ ok: true });
});

// --------------------------------------------------------------- allowlist
adminRoutes.get("/allowlist", async (c) => {
	const { results } = await c.env.DB.prepare(`SELECT email, added_by, created_at FROM allowed_emails ORDER BY email`).all<{
		email: string;
		added_by: string | null;
		created_at: number;
	}>();
	const entries: AllowlistEntry[] = results.map((row) => ({ email: row.email, addedBy: row.added_by, createdAt: row.created_at }));
	return c.json({ entries, admins: parseEmailList(c.env.ADMIN_EMAILS) });
});

adminRoutes.post("/allowlist", async (c) => {
	const body = await readJson<{ email?: string }>(c.req.raw);
	const email = (body.email ?? "").trim().toLowerCase();
	if (!EMAIL.test(email)) throw badRequest("Enter a valid email address.");
	const entry: AllowlistEntry = { email, addedBy: c.var.user.email, createdAt: now() };
	await c.env.DB.prepare(`INSERT OR IGNORE INTO allowed_emails (email, added_by, created_at) VALUES (?, ?, ?)`)
		.bind(entry.email, entry.addedBy, entry.createdAt)
		.run();
	return c.json({ entry });
});

adminRoutes.delete("/allowlist/:email", async (c) => {
	const email = decodeURIComponent(c.req.param("email")).trim().toLowerCase();
	// Removing access also signs the person out everywhere.
	await c.env.DB.batch([
		c.env.DB.prepare(`DELETE FROM allowed_emails WHERE email = ?`).bind(email),
		c.env.DB.prepare(`DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = ?)`).bind(email),
	]);
	return c.json({ ok: true });
});

// ------------------------------------------------------------------ models
/** Which provider and model each job uses, as configured. Keys are never included. */
adminRoutes.get("/models", (c) => {
	const report: ModelsReport = { models: describeModels(c.env), coverArt: "svg", image: null, coverProblem: null };
	try {
		report.coverArt = coverArtMode(c.env);
		if (report.coverArt === "image") {
			const image = resolveImageModel(c.env);
			report.image = { host: image.host, model: image.model, keySet: !!image.apiKey };
			if (!image.apiKey && !isLocalHost(image.host)) report.coverProblem = `No API key is set for ${image.host} (IMAGE_API_KEY).`;
		}
	} catch (error) {
		report.coverProblem = error instanceof Error ? error.message : String(error);
	}
	return c.json(report);
});

/** Sends one tiny request per job, so a change of provider can be checked before anyone plays. */
adminRoutes.post("/models/test", async (c) => {
	const checks = await Promise.all(
		JOBS.map(async (job): Promise<ModelCheck> => {
			const started = Date.now();
			try {
				const model = textModel(c.env, job);
				const { usage } = await model.text({
					messages: [{ role: "user", content: "Reply with the single word: ready" }],
					maxTokens: 16,
					reasoning: false,
					signal: AbortSignal.timeout(45_000),
				});
				await logUsage(c.env, { kind: "model-check", model: model.model, usage, userId: c.var.user.id });
				return { job, ok: true, ms: Date.now() - started, error: null };
			} catch (error) {
				return { job, ok: false, ms: Date.now() - started, error: error instanceof Error ? error.message : String(error) };
			}
		}),
	);
	return c.json({ checks });
});

// ------------------------------------------------------------------- usage
adminRoutes.get("/usage", async (c) => {
	const since = now() - 30 * 24 * 60 * 60 * 1000;
	const { results } = await c.env.DB.prepare(
		`SELECT kind, model, COUNT(*) AS calls, SUM(prompt_tokens) AS promptTokens,
		        SUM(cached_tokens) AS cachedTokens, SUM(completion_tokens) AS completionTokens
		 FROM usage_log WHERE created_at >= ? GROUP BY kind, model ORDER BY kind, model`,
	)
		.bind(since)
		.all<UsageRow>();
	const report: UsageReport = { rows: results };
	return c.json(report);
});
