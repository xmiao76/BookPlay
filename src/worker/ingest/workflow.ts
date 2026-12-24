/**
 * Background job that turns the stored book text into a playable book.
 *
 *   split  ->  one analysis call per part (4 at a time)  ->  cast  ->  story bible  ->  ready  ->  cover
 *
 * The cover is drawn last, once the book is already playable, because it can
 * take minutes and is optional: if it cannot be drawn the book keeps its
 * typeset cover. A run with `task: "cover"` only redraws the cover of a ready book.
 *
 * Each instance processes a bounded batch. D1 holds the text and the results,
 * so the next instance can continue without repeating successful model calls.
 */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import type { Bindings } from "../env";
import { type Job, LlmError, logUsage, type TextModel, textModel } from "../llm";
import { coverArtMode, coverReasoning, resolveImageModel } from "../llm/config";
import { generateImage } from "../llm/image";
import { parseJson, truncate } from "../lib/util";
import type { Beat } from "../story/types";
import { runAnalysis, STEP } from "./analysis";
import { pendingBatch, startIngest } from "./batches";
import { asText, buildCast, cleanPartCharacters, firstAppearance, linkBeats, NameIndex, type PartCharacterNote } from "./cast";
import { normalizeBook } from "./normalize";
import {
	biblePrompt,
	castPrompt,
	coverImagePrompt,
	coverPrompt,
	partPrompt,
	type BookBible,
	type CoverBrief,
	type PartAnalysis,
	type RawBeat,
	type RawCastEntry,
} from "./prompts";
import { splitIntoParts } from "./split";
import { sanitizeSvg, type SanitizedSvg } from "./svg";

export interface IngestParams {
	bookId: string;
	attempt?: number;
	/** "cover" redraws the cover of a book that is already playable; otherwise the whole book is processed. */
	task?: "cover";
}

/**
 * The cover is a nicety, drawn after the book is already playable: one retry,
 * then the book keeps its typeset cover. A drawing takes about a minute, or
 * about five with COVER_REASONING on, hence the long timeout.
 */
const COVER_STEP = {
	retries: { limit: 1, delay: "10 seconds", backoff: "constant" },
	timeout: "14 minutes",
} as const;

/** How many drawings to ask for before giving up on an unusable one. */
const COVER_ATTEMPTS = 2;

interface CoverResult {
	/** R2 key of the new cover, or null when none was made. */
	cover: string | null;
	/** Why none was made, for the admin page. Null when all is well or covers are switched off. */
	note: string | null;
}

/** A short reason for the admin page when the cover step itself failed. */
function coverFailure(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error);
	return truncate(`The cover could not be drawn: ${raw.replace(/^(?:\w*Error:\s*)+/, "")}`, 300);
}

const MAP_CONCURRENCY = 4;

/** Re-throws model errors that will never succeed (bad key, bad request) as non-retryable. */
function rethrow(error: unknown): never {
	if (error instanceof LlmError && !error.retryable) throw new NonRetryableError(error.message);
	throw error;
}

export class IngestBookWorkflow extends WorkflowEntrypoint<Bindings, IngestParams> {
	async run(event: Readonly<WorkflowEvent<IngestParams>>, step: WorkflowStep): Promise<void> {
		const { bookId, task, attempt = 0 } = event.payload;
		const db = this.env.DB;
		// Names the cover file. Taken from the run, not the clock, so a retried step overwrites its own file.
		const stamp = event.timestamp.getTime();

		// Runs on a book that is already playable, and leaves it so whatever happens.
		const drawCover = async (): Promise<void> => {
			let note: string | null;
			try {
				note = (await step.do("cover", COVER_STEP, () => this.drawCover(bookId, stamp))).note;
			} catch (error) {
				note = coverFailure(error);
			}
			await step.do("cover-done", () => this.finishCover(bookId, note));
		};

		if (task === "cover") {
			await drawCover();
			return;
		}

		let activeAttempt = attempt;
		try {
			const batch = await step.do("prepare", STEP, () => this.prepareBatch(bookId, attempt));
			if (!batch) return; // Deleted or superseded.

			for (let start = 0; start < batch.indices.length; start += MAP_CONCURRENCY) {
				const window = batch.indices.slice(start, start + MAP_CONCURRENCY);
				await Promise.all(window.map((idx) =>
					runAnalysis(step, this.env, bookId, `part-${idx}`, (limit) => this.analysePart(bookId, idx, limit)),
				));
			}

			if (batch.more) {
				// Reserve one deterministic successor. Keep the currently cancellable
				// instance in books.attempt, including across a replay of this step.
				const advanced = await step.do("advance", STEP, async () => {
					const current = await db.prepare(
						`UPDATE books SET attempt = ?1, updated_at = ?2
						 WHERE id = ?3 AND status = 'processing' AND attempt IN (?4, ?1)`,
					).bind(attempt + 1, Date.now(), bookId, attempt).run();
					return current.meta.changes > 0;
				});
				if (!advanced) return;
				activeAttempt = attempt + 1;
				await step.do("continue", STEP, async () => {
					await startIngest(this.env, bookId, attempt + 1);
					return { attempt: attempt + 1 };
				});
				return;
			}

			await runAnalysis(step, this.env, bookId, "cast", (limit) => this.buildCast(bookId, limit));
			await runAnalysis(step, this.env, bookId, "bible", (limit) => this.writeBible(bookId, limit));
			await step.do("finalize", STEP, () => this.finalize(bookId));
		} catch (error) {
			// The engine prefixes messages with the error class ("NonRetryableError: ..."); admins only need the rest.
			const raw = error instanceof Error ? error.message : String(error);
			const message = truncate(raw.replace(/^(?:\w*Error:\s*)+/, ""), 500);
			await step.do("mark-failed", async () => {
				await db
					.prepare(`UPDATE books SET status = 'failed', error = ?, stage = NULL, updated_at = ?
					          WHERE id = ? AND attempt = ? AND status IN ('processing', 'queued')`)
					.bind(message, Date.now(), bookId, activeAttempt)
					.run();
				return { failed: true };
			});
			throw error;
		}

		// The book is playable from here on. Its cover follows, and cannot undo that.
		await drawCover();
	}

	/** The model for a job. Settings that cannot work will never work, so they stop the run. */
	private model(job: Job): TextModel {
		try {
			return textModel(this.env, job);
		} catch (error) {
			rethrow(error);
		}
	}

	private async prepareBatch(bookId: string, attempt: number) {
		const db = this.env.DB;
		const book = await db
			.prepare(`SELECT source_key, title_locked, author_locked, part_count,
			                 (SELECT COUNT(*) FROM book_parts WHERE book_id = ?1) AS stored,
			                 (SELECT COUNT(summary) FROM book_parts WHERE book_id = ?1) AS done
			          FROM books WHERE id = ?1 AND attempt = ?2 AND status IN ('queued', 'processing')`)
			.bind(bookId, attempt)
			.first<{ source_key: string; title_locked: number; author_locked: number; part_count: number; stored: number; done: number }>();
		if (!book) return null;
		// A split is complete only after the part count has been recorded.
		if (book.part_count > 0 && book.stored === book.part_count) {
			await db.prepare(
				`UPDATE books SET status = 'processing', error = NULL, stage = ?, updated_at = ?
				 WHERE id = ? AND attempt = ?`,
			).bind(`Reading the book (${book.done} of ${book.part_count} parts)`, Date.now(), bookId, attempt).run();
		} else {
			await this.split(bookId, book);
		}
		return pendingBatch(db, bookId);
	}

	// ------------------------------------------------------------------ split
	private async split(bookId: string, book: { source_key: string; title_locked: number; author_locked: number }) {
		const db = this.env.DB;
		// Keep both admin overrides and metadata already read from the EPUB.
		const titleLocked = !!book.title_locked;
		const authorLocked = !!book.author_locked;

		const object = await this.env.BUCKET.get(book.source_key);
		if (!object) throw new NonRetryableError("The uploaded text file is missing from storage.");
		const normalized = normalizeBook(await object.text());
		const parts = splitIntoParts(normalized.paragraphs);
		if (parts.length === 0) throw new NonRetryableError("The file contains no readable text.");

		// A failed split may have written only a subset of the parts.
		await db.batch([
			db.prepare(`DELETE FROM book_parts WHERE book_id = ?`).bind(bookId),
			db.prepare(`DELETE FROM characters WHERE book_id = ?`).bind(bookId),
		]);
		for (let i = 0; i < parts.length; i += 8) {
			await db.batch(
				parts.slice(i, i + 8).map((part) =>
					db
						.prepare(`INSERT INTO book_parts (book_id, idx, title, text, word_count) VALUES (?, ?, ?, ?, ?)`)
						.bind(bookId, part.idx, part.title, part.text, part.wordCount),
				),
			);
		}

		await db
			.prepare(
				`UPDATE books SET status = 'processing', stage = ?, progress = 5, error = NULL, language = ?,
				   word_count = ?, part_count = ?,
				   title = CASE WHEN ?5 = 0 AND ?6 IS NOT NULL THEN ?6 ELSE title END,
				   author = CASE WHEN ?7 = 0 AND ?8 IS NOT NULL THEN ?8 ELSE author END,
				   updated_at = ?9
				 WHERE id = ?10`,
			)
			.bind(
				`Reading the book (0 of ${parts.length} parts)`,
				normalized.language,
				normalized.wordCount,
				parts.length,
				titleLocked ? 1 : 0,
				normalized.title,
				authorLocked ? 1 : 0,
				normalized.author,
				Date.now(),
				bookId,
			)
			.run();
	}

	// ---------------------------------------------------------------- per part
	private async analysePart(bookId: string, idx: number, maxTokens: number): Promise<{ beats: number }> {
		const db = this.env.DB;
		const row = await db
			.prepare(
				`SELECT p.title AS part_title, p.text, p.summary, b.title, b.author, b.part_count
				 FROM book_parts p JOIN books b ON b.id = p.book_id WHERE p.book_id = ? AND p.idx = ?`,
			)
			.bind(bookId, idx)
			.first<{ part_title: string | null; text: string; summary: string | null; title: string; author: string | null; part_count: number }>();
		if (!row) throw new NonRetryableError(`Part ${idx} is missing.`);
		if (row.summary !== null) return { beats: 0 }; // D1 write succeeded before a step retry.

		const model = this.model("ingest");
		const { data, usage } = await model.json<PartAnalysis>({
			maxTokens,
			temperature: 0.2,
			messages: partPrompt({
				title: row.title,
				author: row.author,
				partNumber: idx + 1,
				partCount: row.part_count,
				partTitle: row.part_title,
				text: row.text,
			}),
		}).catch(rethrow);
		await logUsage(this.env, { kind: "ingest-part", model: model.model, usage, bookId });

		const summary = asText(data.summary);
		if (!summary) throw new Error(`The analysis of part ${idx + 1} came back without a summary.`);
		const beats: RawBeat[] = Array.isArray(data.beats) ? data.beats : [];
		const characters = cleanPartCharacters(data.characters);

		await db
			.prepare(`UPDATE book_parts SET summary = ?, beats_json = ?, characters_json = ? WHERE book_id = ? AND idx = ?`)
			.bind(summary, JSON.stringify(beats), JSON.stringify(characters), bookId, idx)
			.run();

		// Progress is derived from what is stored, so parallel steps cannot race each other.
		await db
			.prepare(
				`UPDATE books SET
				   progress = 5 + CAST(70.0 * (SELECT COUNT(*) FROM book_parts WHERE book_id = ?1 AND summary IS NOT NULL) / MAX(part_count, 1) AS INTEGER),
				   stage = 'Reading the book (' || (SELECT COUNT(*) FROM book_parts WHERE book_id = ?1 AND summary IS NOT NULL) || ' of ' || part_count || ' parts)',
				   updated_at = ?2
				 WHERE id = ?1`,
			)
			.bind(bookId, Date.now())
			.run();

		return { beats: beats.length };
	}

	// -------------------------------------------------------------------- cast
	private async buildCast(bookId: string, maxTokens: number): Promise<{ characters: number; beats: number }> {
		const db = this.env.DB;
		await db
			.prepare(`UPDATE books SET stage = 'Assembling the cast', progress = 78, updated_at = ? WHERE id = ?`)
			.bind(Date.now(), bookId)
			.run();

		const book = await db.prepare(`SELECT title, author FROM books WHERE id = ?`).bind(bookId).first<{ title: string; author: string | null }>();
		if (!book) throw new NonRetryableError("The book no longer exists.");
		const { results: parts } = await db
			.prepare(`SELECT idx, title, summary, beats_json, characters_json FROM book_parts WHERE book_id = ? ORDER BY idx`)
			.bind(bookId)
			.all<{ idx: number; title: string | null; summary: string | null; beats_json: string | null; characters_json: string | null }>();

		const notes = parts.map((part) => parseJson<PartCharacterNote[]>(part.characters_json, []));
		const model = this.model("ingest");
		const { data, usage } = await model.json<{ characters?: RawCastEntry[] }>({
			maxTokens,
			temperature: 0.2,
			messages: castPrompt({
				title: book.title,
				author: book.author,
				parts: parts.map((part, i) => ({ title: part.title, summary: part.summary ?? "", characters: notes[i] })),
			}),
		}).catch(rethrow);
		await logUsage(this.env, { kind: "ingest-cast", model: model.model, usage, bookId });

		const cast = buildCast(data.characters);
		if (cast.length === 0) throw new Error("The cast list came back empty.");

		const index = new NameIndex(cast);
		const beatsByPart: Beat[][] = parts.map((part) => linkBeats(part.idx, parseJson<RawBeat[]>(part.beats_json, []), index));
		const noteSlugsByPart = notes.map((partNotes) =>
			partNotes.map((note) => index.resolve(note.name)).filter((slug): slug is string => !!slug),
		);

		const statements: D1PreparedStatement[] = [db.prepare(`DELETE FROM characters WHERE book_id = ?`).bind(bookId)];
		cast.forEach((member, order) => {
			const first = firstAppearance(member.slug, beatsByPart, noteSlugsByPart);
			statements.push(
				db
					.prepare(
						`INSERT INTO characters (id, book_id, slug, name, aliases_json, category, sort_order, profile_json, first_part_idx, first_beat_idx)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					)
					.bind(
						`${bookId}:${member.slug}`,
						bookId,
						member.slug,
						member.name,
						JSON.stringify(member.aliases),
						member.category,
						order,
						JSON.stringify(member.profile),
						first.partIdx,
						first.beatIdx,
					),
			);
		});
		parts.forEach((part, i) => {
			statements.push(
				db.prepare(`UPDATE book_parts SET beats_json = ? WHERE book_id = ? AND idx = ?`).bind(JSON.stringify(beatsByPart[i]), bookId, part.idx),
			);
		});
		for (let i = 0; i < statements.length; i += 40) await db.batch(statements.slice(i, i + 40));

		return { characters: cast.length, beats: beatsByPart.reduce((sum, beats) => sum + beats.length, 0) };
	}

	// ------------------------------------------------------------------- bible
	private async writeBible(bookId: string, maxTokens: number): Promise<{ ok: true }> {
		const db = this.env.DB;
		await db
			.prepare(`UPDATE books SET stage = 'Writing the story bible', progress = 88, updated_at = ? WHERE id = ?`)
			.bind(Date.now(), bookId)
			.run();

		const book = await db
			.prepare(`SELECT title, author, title_locked, author_locked FROM books WHERE id = ?`)
			.bind(bookId)
			.first<{ title: string; author: string | null; title_locked: number; author_locked: number }>();
		if (!book) throw new NonRetryableError("The book no longer exists.");
		const titleLocked = !!book.title_locked;
		const authorLocked = !!book.author_locked;
		const { results: parts } = await db
			.prepare(`SELECT idx, title, summary, beats_json FROM book_parts WHERE book_id = ? ORDER BY idx`)
			.bind(bookId)
			.all<{ idx: number; title: string | null; summary: string | null; beats_json: string | null }>();

		// Sample the prose from the first part that actually contains story.
		const firstStory = parts.find((part) => parseJson<Beat[]>(part.beats_json, []).length > 0) ?? parts[0];
		const sampleRow = await db
			.prepare(`SELECT text FROM book_parts WHERE book_id = ? AND idx = ?`)
			.bind(bookId, firstStory.idx)
			.first<{ text: string }>();

		const model = this.model("ingest");
		const { data, usage } = await model.json<BookBible>({
			maxTokens,
			temperature: 0.3,
			messages: biblePrompt({
				title: book.title,
				author: book.author,
				partSummaries: parts.map((part) => ({ title: part.title, summary: part.summary ?? "" })),
				openingSample: truncate(sampleRow?.text ?? "", 9000),
			}),
		}).catch(rethrow);
		await logUsage(this.env, { kind: "ingest-bible", model: model.model, usage, bookId });

		const plot = asText(data.plot_summary);
		if (!plot) throw new Error("The story bible came back without a plot summary.");

		await db
			.prepare(
				`UPDATE books SET plot_summary = ?1, style_notes = ?2, description = COALESCE(?3, description),
				   published_year = COALESCE(published_year, ?4),
				   title = CASE WHEN ?5 = 0 AND ?6 IS NOT NULL THEN ?6 ELSE title END,
				   author = CASE WHEN ?7 = 0 AND author IS NULL THEN ?8 ELSE author END,
				   updated_at = ?9
				 WHERE id = ?10`,
			)
			.bind(
				plot,
				asText(data.style_notes),
				asText(data.description) || null,
				asText(data.published_year) || null,
				titleLocked ? 1 : 0,
				asText(data.title) || null,
				authorLocked ? 1 : 0,
				asText(data.author) || null,
				Date.now(),
				bookId,
			)
			.run();
		return { ok: true };
	}

	// ------------------------------------------------------------------- cover
	/**
	 * Makes a cover picture and stores it. A drawing that cannot be used is a
	 * result, not an error: the book carries on with its typeset cover and the
	 * reason is shown to the admin. Only failures worth a retry are thrown.
	 */
	private async drawCover(bookId: string, stamp: number): Promise<CoverResult> {
		const mode = coverArtMode(this.env);
		if (mode === "off") return { cover: null, note: null };

		const db = this.env.DB;
		await db
			.prepare(`UPDATE books SET stage = 'Drawing the cover', updated_at = ? WHERE id = ? AND status = 'ready'`)
			.bind(Date.now(), bookId)
			.run();

		const book = await db
			.prepare(`SELECT title, author, published_year, description, plot_summary, cover_key FROM books WHERE id = ?`)
			.bind(bookId)
			.first<{
				title: string;
				author: string | null;
				published_year: string | null;
				description: string | null;
				plot_summary: string | null;
				cover_key: string | null;
			}>();
		if (!book) throw new NonRetryableError("The book no longer exists.");
		const { results: cast } = await db
			.prepare(`SELECT name, profile_json FROM characters WHERE book_id = ? ORDER BY sort_order LIMIT 6`)
			.bind(bookId)
			.all<{ name: string; profile_json: string }>();

		const brief: CoverBrief = {
			title: book.title,
			author: book.author,
			publishedYear: book.published_year,
			description: book.description,
			plotSummary: book.plot_summary ? truncate(book.plot_summary, 2400) : null,
			characters: cast
				.map((member) => ({ name: member.name, appearance: asText(parseJson<{ appearance?: unknown }>(member.profile_json, {}).appearance) }))
				.filter((member) => member.appearance !== "" && !/^not described\.?$/i.test(member.appearance))
				.slice(0, 4),
		};

		let body: string | Uint8Array;
		let contentType: string;
		let extension: string;
		if (mode === "svg") {
			const model = this.model("cover");
			let drawing: SanitizedSvg = { ok: false, reason: "No drawing was made." };
			for (let attempt = 0; attempt < COVER_ATTEMPTS && !drawing.ok; attempt++) {
				const { text, usage } = await model.text({ maxTokens: 12000, reasoning: coverReasoning(this.env), messages: coverPrompt(brief) }).catch(rethrow);
				await logUsage(this.env, { kind: "ingest-cover", model: model.model, usage, bookId });
				drawing = sanitizeSvg(text);
			}
			if (!drawing.ok) return { cover: null, note: `The cover could not be drawn: ${drawing.reason}` };
			body = drawing.svg;
			contentType = "image/svg+xml";
			extension = "svg";
		} else {
			const image = resolveImageModel(this.env);
			const picture = await generateImage(image, coverImagePrompt(brief)).catch(rethrow);
			await logUsage(this.env, { kind: "cover-image", model: image.model, usage: { promptTokens: 0, cachedTokens: 0, completionTokens: 0 }, bookId });
			body = picture.bytes;
			contentType = picture.contentType;
			extension = picture.extension;
		}

		const key = `books/${bookId}/cover-${stamp}.${extension}`;
		await this.env.BUCKET.put(key, body, { httpMetadata: { contentType } });
		const saved = await db.prepare(`UPDATE books SET cover_key = ?, updated_at = ? WHERE id = ?`).bind(key, Date.now(), bookId).run();
		if (!saved.meta.changes) {
			// The book was deleted while its cover was being drawn.
			await this.env.BUCKET.delete(key);
			throw new NonRetryableError("The book no longer exists.");
		}
		if (book.cover_key && book.cover_key !== key) await this.env.BUCKET.delete(book.cover_key);
		return { cover: key, note: null };
	}

	/**
	 * Ends the cover step. The book was ready throughout, so only the stage
	 * changes, plus a note when no cover could be made (on a ready book `error`
	 * holds at most that note).
	 */
	private async finishCover(bookId: string, note: string | null): Promise<{ ok: true }> {
		await this.env.DB.prepare(`UPDATE books SET stage = NULL, error = ?, updated_at = ? WHERE id = ? AND status = 'ready'`)
			.bind(note, Date.now(), bookId)
			.run();
		return { ok: true };
	}

	// ---------------------------------------------------------------- finalize
	private async finalize(bookId: string): Promise<{ ok: true }> {
		const db = this.env.DB;
		const counts = await db
			.prepare(
				`SELECT (SELECT COUNT(*) FROM characters WHERE book_id = ?1) AS characters,
				        (SELECT COALESCE(SUM(json_array_length(beats_json)), 0) FROM book_parts WHERE book_id = ?1) AS beats`,
			)
			.bind(bookId)
			.first<{ characters: number; beats: number }>();
		if (!counts || counts.characters === 0 || counts.beats === 0) {
			throw new NonRetryableError("Processing finished, but no characters or story beats were found in this text.");
		}
		await db
			.prepare(`UPDATE books SET status = 'ready', stage = NULL, progress = 100, error = NULL, updated_at = ? WHERE id = ?`)
			.bind(Date.now(), bookId)
			.run();
		return { ok: true };
	}
}
