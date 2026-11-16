/**
 * One Durable Object per playthrough. It writes the playthrough's turns.
 *
 * Why a Durable Object: a turn can take longer than a plain Worker is allowed
 * to keep running after the browser disconnects. Here the turn runs as a
 * detached task (`ctx.waitUntil`) that is not tied to any client's stream, so
 * it always finishes and is saved. Browsers subscribe to the task's events and
 * may come and go; the in-memory `run` also makes double turns impossible.
 *
 * All durable data lives in D1; the object itself keeps nothing but caches.
 */
import { DurableObject } from "cloudflare:workers";
import type { Message, TurnEvent } from "../../shared/types";
import { getPlaythrough, loadCast, loadMessages, toPlaythroughSummary, type PlaythroughRow } from "../db/queries";
import type { Bindings } from "../env";
import { NameIndex } from "../ingest/cast";
import { LlmError, logUsage, textModel } from "../llm";
import { newId, now, parseJson, slugify, truncate } from "../lib/util";
import { buildMemoryMessages, buildTurnMessages, type HistoryTurn, type PromptBook, type PromptPart } from "./prompt";
import { applyTurn, buildWindow, normalizePointer, STALL_LIMIT, type BeatWindow, type PartBeats } from "./state";
import { parseBeatsDone, TurnStreamParser, type ParsedEvent } from "./stream-parser";
import type { Beat, CastMember, StoryPointer } from "./types";

export interface TurnCommand {
	playthroughId: string;
	userId: string;
	content?: string;
	opening?: boolean;
}

/** Turns kept word for word when older ones are folded into the memory summary. */
const KEEP_TURNS = 6;
/** Fold older turns into memory once this many are held word for word. */
const MAX_VERBATIM_TURNS = 16;
const TURN_TIMEOUT_MS = 90_000;

/** A problem the player should be told about as-is. */
class TurnFault extends Error {}

interface Subscriber {
	send(event: TurnEvent): void;
	close(): void;
}

interface TurnRun {
	events: TurnEvent[];
	finished: boolean;
	subscribers: Set<Subscriber>;
}

interface BookContext {
	bookId: string;
	updatedAt: number;
	book: PromptBook;
	cast: CastMember[];
	names: NameIndex;
	/** Number of beats in each part, by part index. */
	counts: number[];
	parts: Map<number, PromptPart>;
}

interface Draft {
	speakerId: string;
	speakerName: string;
	content: string;
	/** Lines the model wrote for the player's own character are dropped. */
	suppressed: boolean;
	index: number;
}

const encoder = new TextEncoder();
const frame = (event: TurnEvent): Uint8Array => encoder.encode(`data: ${JSON.stringify(event)}\n\n`);

function friendlyError(error: unknown): string {
	if (error instanceof TurnFault) return error.message;
	if (error instanceof LlmError) {
		if (error.status === 401 || error.status === 403) {
			return "The storyteller is not set up yet: the model provider's API key is missing or was rejected.";
		}
		if (error.status === 402) return "The storyteller is out of credit. The site owner needs to top up the model provider's account.";
		if (error.status === 400 || error.status === 404) {
			return "The storyteller is not set up correctly. The site owner needs to check the model settings.";
		}
		if (error.status === 422) return "The storyteller declined to continue this scene. Try a different action.";
		if (error.status === 429 || error.status === 529) return "The storyteller is busy right now. Please try again in a moment.";
	}
	if (error instanceof Error && error.name === "AbortError") return "The storyteller took too long to answer. Please try again.";
	return "The storyteller could not continue. Please try again.";
}

/** "*The wind rises.*" -> "The wind rises." (narration is styled by the page, not by asterisks). */
function unwrapAsterisks(text: string): string {
	const match = /^\*([^*]+)\*$/.exec(text.trim());
	return match ? match[1].trim() : text.trim();
}

export class PlaythroughDO extends DurableObject<Bindings> {
	private run: TurnRun | null = null;
	private bookContext: BookContext | null = null;

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);

		if (request.method === "GET" && url.pathname === "/status") {
			return Response.json({ generating: this.generating });
		}
		if (request.method === "GET" && url.pathname === "/stream") {
			return this.run && !this.run.finished ? this.streamResponse(this.run) : new Response(null, { status: 204 });
		}
		if (request.method === "POST" && url.pathname === "/turn") {
			const command = (await request.json()) as TurnCommand;
			// Checked after the await: requests to one object can interleave at awaits.
			if (this.generating) return Response.json({ error: "A turn is already being written." }, { status: 409 });

			const run: TurnRun = { events: [], finished: false, subscribers: new Set() };
			this.run = run;
			this.ctx.waitUntil(this.execute(run, command));
			return this.streamResponse(run);
		}
		return new Response("Not found", { status: 404 });
	}

	private get generating(): boolean {
		return !!this.run && !this.run.finished;
	}

	/** A response that replays the run's events so far and then follows it live. */
	private streamResponse(run: TurnRun): Response {
		let subscriber: Subscriber | null = null;
		const stream = new ReadableStream<Uint8Array>({
			start: (controller) => {
				for (const event of run.events) controller.enqueue(frame(event));
				if (run.finished) {
					controller.close();
					return;
				}
				subscriber = {
					send: (event) => {
						try {
							controller.enqueue(frame(event));
						} catch {
							// The client has gone; the run carries on without it.
						}
					},
					close: () => {
						try {
							controller.close();
						} catch {
							// Already closed.
						}
					},
				};
				run.subscribers.add(subscriber);
			},
			cancel: () => {
				if (subscriber) run.subscribers.delete(subscriber);
			},
		});
		return new Response(stream, {
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-cache, no-transform",
				"x-accel-buffering": "no",
			},
		});
	}

	private async execute(run: TurnRun, command: TurnCommand): Promise<void> {
		const emit = (event: TurnEvent) => {
			run.events.push(event);
			for (const subscriber of run.subscribers) subscriber.send(event);
		};
		let afterTurn: (() => Promise<void>) | null = null;
		try {
			afterTurn = await this.playTurn(command, emit);
		} catch (error) {
			if (!(error instanceof TurnFault)) console.error("Turn failed:", error);
			emit({ type: "error", message: friendlyError(error) });
		} finally {
			run.finished = true;
			for (const subscriber of run.subscribers) subscriber.close();
			run.subscribers.clear();
		}
		// Housekeeping runs after the turn is released, so the player is never kept waiting on it.
		if (afterTurn) {
			try {
				await afterTurn();
			} catch (error) {
				console.error("Memory refresh failed:", error);
			}
		}
	}

	// ------------------------------------------------------------- one turn
	private async playTurn(command: TurnCommand, emit: (event: TurnEvent) => void): Promise<(() => Promise<void>) | null> {
		const env = this.env;
		const db = env.DB;

		const row = await getPlaythrough(env, command.playthroughId);
		if (!row || row.user_id !== command.userId) throw new TurnFault("This playthrough no longer exists.");
		if (row.status !== "active") throw new TurnFault("This story has ended.");

		const opening = !!command.opening;
		const content = truncate((command.content ?? "").trim(), 4000);
		const openingExists = !!(await db
			.prepare(`SELECT 1 AS ok FROM messages WHERE playthrough_id = ? AND turn = 0 LIMIT 1`)
			.bind(row.id)
			.first());
		if (opening && openingExists) throw new TurnFault("The story has already begun.");
		if (!opening && !openingExists) throw new TurnFault("The story has not begun yet.");
		if (!opening && !content) throw new TurnFault("Say or do something first.");

		const context = await this.loadBook(row.book_id);
		const turn = opening ? 0 : row.turn_count + 1;
		const arc = row.mode === "arc";

		const pointer = normalizePointer({ partIdx: row.part_idx, beatIdx: row.beat_idx }, context.counts);
		if (arc && !pointer) {
			await db.prepare(`UPDATE playthroughs SET status = 'completed' WHERE id = ?`).bind(row.id).run();
			throw new TurnFault("This story has ended.");
		}

		// Story position: the part to show the model, and (Book arc) the upcoming beats.
		const partIdx = pointer?.partIdx ?? row.part_idx;
		const part = await this.loadPart(context, partIdx);
		let window: BeatWindow | null = null;
		if (pointer && (arc || opening)) window = await this.loadWindow(context, pointer, row.presence_slug);
		const forced = arc && !opening && row.stall_turns >= STALL_LIMIT;

		const canonSoFar = await this.loadCanonSoFar(row.book_id, partIdx);
		const history = await this.loadHistory(row);

		// Leftovers of a turn that failed part-way must not pile up.
		await db.batch([
			db.prepare(`DELETE FROM messages WHERE playthrough_id = ? AND turn >= ?`).bind(row.id, turn),
			db.prepare(`DELETE FROM turns WHERE playthrough_id = ? AND turn >= ?`).bind(row.id, turn),
		]);

		emit({ type: "turn_start", turn });
		if (!opening) {
			const userMessage: Message = {
				id: newId(),
				turn,
				seq: 0,
				role: "user",
				speakerId: "player",
				speakerName: row.player_name,
				content,
				createdAt: now(),
			};
			await db
				.prepare(
					`INSERT INTO messages (id, playthrough_id, turn, seq, role, speaker_id, speaker_name, content, created_at)
					 VALUES (?, ?, ?, 0, 'user', 'player', ?, ?, ?)`,
				)
				.bind(userMessage.id, row.id, turn, row.player_name, content, userMessage.createdAt)
				.run();
			emit({ type: "user_message", message: userMessage });
		}

		const castMember = row.character_id ? (context.cast.find((member) => member.id === row.character_id) ?? null) : null;
		const messages = buildTurnMessages({
			book: context.book,
			cast: context.cast,
			player: { name: row.player_name, castMember, description: row.player_description },
			mode: row.mode,
			part,
			canonSoFar,
			memory: row.memory_summary,
			history,
			window,
			forced,
			opening,
			playerInput: opening ? null : content,
		});

		let drafts: Draft[];
		let stateRaw: string | null;
		try {
			({ drafts, stateRaw } = await this.generate(row, castMember, context, messages, emit));
		} catch (error) {
			// Put the playthrough back as it was so "Try again" starts clean.
			await db.prepare(`DELETE FROM messages WHERE playthrough_id = ? AND turn >= ?`).bind(row.id, turn).run();
			throw error;
		}

		// ---- apply the turn to the story state
		let nextPointer: StoryPointer | null = pointer;
		let stallTurns = row.stall_turns;
		let beatsDone: string[] = [];
		if (arc && window) {
			let reported = parseBeatsDone(stateRaw ?? "");
			if (opening) {
				// The opening may complete the current beat at most.
				const allowed = new Set(window.beats.slice(0, window.targetIndex + 1).map((beat) => beat.id));
				reported = reported.filter((id) => allowed.has(id));
			}
			const outcome = applyTurn({ window, reportedDone: reported, forced, stallTurns: row.stall_turns, counts: context.counts });
			nextPointer = outcome.pointer;
			stallTurns = opening ? 0 : outcome.stallTurns;
			beatsDone = outcome.beatsDone;
		}
		const completed = arc && nextPointer === null;

		// ---- save
		const timestamp = now();
		const saved: Message[] = drafts.map((draft, i) => ({
			id: newId(),
			turn,
			seq: i + 1,
			role: "assistant",
			speakerId: draft.speakerId,
			speakerName: draft.speakerName,
			content: draft.content,
			createdAt: timestamp + i,
		}));
		await db.batch([
			...saved.map((message) =>
				db
					.prepare(
						`INSERT INTO messages (id, playthrough_id, turn, seq, role, speaker_id, speaker_name, content, created_at)
						 VALUES (?, ?, ?, ?, 'assistant', ?, ?, ?, ?)`,
					)
					.bind(message.id, row.id, turn, message.seq, message.speakerId, message.speakerName, message.content, message.createdAt),
			),
			db
				.prepare(`INSERT OR REPLACE INTO turns (playthrough_id, turn, beats_done_json, created_at) VALUES (?, ?, ?, ?)`)
				.bind(row.id, turn, JSON.stringify(beatsDone), timestamp),
			db
				.prepare(
					`UPDATE playthroughs SET turn_count = ?, part_idx = ?, beat_idx = ?, stall_turns = ?, status = ?, last_message_at = ? WHERE id = ?`,
				)
				.bind(
					turn,
					arc ? (nextPointer?.partIdx ?? context.counts.length) : row.part_idx,
					arc ? (nextPointer?.beatIdx ?? 0) : row.beat_idx,
					stallTurns,
					completed ? "completed" : "active",
					timestamp,
					row.id,
				),
		]);

		const updated = await getPlaythrough(env, row.id);
		emit({ type: "done", messages: saved, playthrough: toPlaythroughSummary(updated ?? row) });

		if (completed || turn + 1 - row.memory_upto_turn <= MAX_VERBATIM_TURNS) return null;
		return () => this.refreshMemory(row, context, history, turn);
	}

	/** Calls the model and relays its output as events. Retries once if it produced nothing usable. */
	private async generate(
		row: PlaythroughRow,
		castMember: CastMember | null,
		context: BookContext,
		messages: ReturnType<typeof buildTurnMessages>,
		emit: (event: TurnEvent) => void,
	): Promise<{ drafts: Draft[]; stateRaw: string | null }> {
		const model = textModel(this.env, "play");

		for (let attempt = 0; ; attempt++) {
			const drafts: Draft[] = [];
			let stateRaw: string | null = null;
			let current: Draft | null = null;
			// The last shown message whose end has not been announced yet. Its end is
			// held back so that, if the model splits one speaker's text into two
			// messages (it likes to write two narrator blocks), they become one.
			let open: Draft | null = null;
			let joinNext = false;
			let visibleCount = 0;
			let emittedAnything = false;

			const closeOpen = () => {
				if (open) emit({ type: "message_end", index: open.index });
				open = null;
			};

			const handle = (events: ParsedEvent[]) => {
				for (const event of events) {
					if (event.type === "start") {
						const speaker = this.resolveSpeaker(event.speaker, row, castMember, context);
						if (speaker.suppressed) {
							current = { ...speaker, content: "", index: -1 };
							drafts.push(current);
						} else if (open && open.speakerId === speaker.speakerId) {
							current = open;
							open = null;
							joinNext = current.content.length > 0;
						} else {
							closeOpen();
							current = { ...speaker, content: "", index: visibleCount };
							drafts.push(current);
							visibleCount += 1;
							emittedAnything = true;
							emit({ type: "message_start", index: current.index, speakerId: current.speakerId, speakerName: current.speakerName });
						}
					} else if (event.type === "delta" && current) {
						const text = joinNext ? `\n\n${event.text}` : event.text;
						joinNext = false;
						current.content += text;
						if (!current.suppressed) emit({ type: "delta", index: current.index, text });
					} else if (event.type === "end" && current) {
						if (!current.suppressed) open = current;
						current = null;
					} else if (event.type === "state") {
						stateRaw = event.raw;
					}
				}
			};

			const abort = new AbortController();
			const timer = setTimeout(() => abort.abort(), TURN_TIMEOUT_MS);
			try {
				const stream = await model.stream({
					messages,
					maxTokens: 900,
					temperature: 0.85,
					reasoning: false,
					signal: abort.signal,
				});
				const parser = new TurnStreamParser();
				for await (const text of stream.text) handle(parser.push(text));
				handle(parser.finish());
				closeOpen();
				await logUsage(this.env, {
					kind: "turn",
					model: model.model,
					usage: stream.usage(),
					userId: row.user_id,
					bookId: row.book_id,
					playthroughId: row.id,
				});
			} catch (error) {
				// Adapters report an aborted request in their own ways; the timer is the truth.
				if (abort.signal.aborted) throw new TurnFault("The storyteller took too long to answer. Please try again.");
				throw error;
			} finally {
				clearTimeout(timer);
			}

			const usable = drafts
				.filter((draft) => !draft.suppressed)
				.map((draft) => ({ ...draft, content: draft.speakerId === "narrator" ? unwrapAsterisks(draft.content) : draft.content.trim() }))
				.filter((draft) => draft.content.length > 0);
			if (usable.length > 0) return { drafts: usable, stateRaw };
			// Nothing was shown yet, so a silent second try is safe.
			if (attempt === 0 && !emittedAnything) continue;
			throw new TurnFault("The storyteller lost the thread. Please try again.");
		}
	}

	private resolveSpeaker(
		tag: string,
		row: PlaythroughRow,
		castMember: CastMember | null,
		context: BookContext,
	): { speakerId: string; speakerName: string; suppressed: boolean } {
		const name = tag.trim().replace(/^\*+|\*+$/g, "");
		const lower = name.toLowerCase();
		if (lower === "narrator" || lower === "narration") return { speakerId: "narrator", speakerName: "Narrator", suppressed: false };

		const slug = context.names.resolve(name);
		const isPlayer = lower === row.player_name.toLowerCase() || (!!castMember && slug === castMember.slug);
		if (isPlayer) return { speakerId: "player", speakerName: row.player_name, suppressed: true };

		const member = slug ? context.cast.find((entry) => entry.slug === slug) : undefined;
		if (member) return { speakerId: member.slug, speakerName: member.name, suppressed: false };
		return { speakerId: slugify(name), speakerName: truncate(name, 60), suppressed: false };
	}

	// ------------------------------------------------------------- loading
	private async loadBook(bookId: string): Promise<BookContext> {
		const db = this.env.DB;
		const book = await db
			.prepare(`SELECT title, author, language, plot_summary, style_notes, status, updated_at FROM books WHERE id = ?`)
			.bind(bookId)
			.first<{
				title: string;
				author: string | null;
				language: string;
				plot_summary: string | null;
				style_notes: string | null;
				status: string;
				updated_at: number;
			}>();
		if (!book || book.status !== "ready") throw new TurnFault("This book is not available right now.");

		const cached = this.bookContext;
		if (cached && cached.bookId === bookId && cached.updatedAt === book.updated_at) return cached;

		const cast = await loadCast(this.env, bookId);
		const { results } = await db
			.prepare(`SELECT idx, COALESCE(json_array_length(beats_json), 0) AS n FROM book_parts WHERE book_id = ? ORDER BY idx`)
			.bind(bookId)
			.all<{ idx: number; n: number }>();
		const counts: number[] = [];
		for (const part of results) counts[part.idx] = part.n;
		for (let i = 0; i < counts.length; i++) counts[i] ??= 0;

		this.bookContext = {
			bookId,
			updatedAt: book.updated_at,
			book: {
				title: book.title,
				author: book.author,
				language: book.language,
				plotSummary: book.plot_summary ?? "",
				styleNotes: book.style_notes ?? "",
			},
			cast,
			names: new NameIndex(cast),
			counts,
			parts: new Map(),
		};
		return this.bookContext;
	}

	private async loadPart(context: BookContext, idx: number): Promise<PromptPart | null> {
		const cached = context.parts.get(idx);
		if (cached) return cached;
		const row = await this.env.DB.prepare(`SELECT idx, title, text, beats_json FROM book_parts WHERE book_id = ? AND idx = ?`)
			.bind(context.bookId, idx)
			.first<{ idx: number; title: string | null; text: string; beats_json: string | null }>();
		if (!row) return null;
		const part: PromptPart = { idx: row.idx, title: row.title, text: row.text, beats: parseJson<Beat[]>(row.beats_json, []) };
		// Keep only the current part: one playthrough reads the book front to back.
		context.parts.clear();
		context.parts.set(idx, part);
		return part;
	}

	private async loadWindow(context: BookContext, pointer: StoryPointer, presenceSlug: string | null): Promise<BeatWindow> {
		const { results } = await this.env.DB.prepare(
			`SELECT idx, beats_json FROM book_parts WHERE book_id = ? AND idx >= ? ORDER BY idx LIMIT 4`,
		)
			.bind(context.bookId, pointer.partIdx)
			.all<{ idx: number; beats_json: string | null }>();
		const parts: PartBeats[] = results.map((row) => ({ idx: row.idx, beats: parseJson<Beat[]>(row.beats_json, []) }));
		return buildWindow(pointer, parts, presenceSlug, { lastPartIdx: context.counts.length - 1 });
	}

	private async loadCanonSoFar(bookId: string, beforePartIdx: number): Promise<{ idx: number; title: string | null; summary: string }[]> {
		const { results } = await this.env.DB.prepare(
			`SELECT idx, title, summary FROM book_parts
			 WHERE book_id = ? AND idx < ? AND summary IS NOT NULL ORDER BY idx DESC LIMIT 12`,
		)
			.bind(bookId, beforePartIdx)
			.all<{ idx: number; title: string | null; summary: string }>();
		return results.reverse();
	}

	/** The turns not yet folded into memory, oldest first. */
	private async loadHistory(row: PlaythroughRow): Promise<HistoryTurn[]> {
		const stored = await loadMessages(this.env, row.id, row.memory_upto_turn - 1);
		const { results: turnRows } = await this.env.DB.prepare(
			`SELECT turn, beats_done_json FROM turns WHERE playthrough_id = ? AND turn >= ?`,
		)
			.bind(row.id, row.memory_upto_turn)
			.all<{ turn: number; beats_done_json: string }>();
		const beatsByTurn = new Map(turnRows.map((entry) => [entry.turn, parseJson<string[]>(entry.beats_done_json, [])]));

		const turns = new Map<number, HistoryTurn>();
		for (const message of stored) {
			// Only finished turns count; a turn is finished once turn_count has reached it.
			if (message.turn > row.turn_count) continue;
			let entry = turns.get(message.turn);
			if (!entry) {
				entry = { turn: message.turn, playerInput: null, messages: [], beatsDone: beatsByTurn.get(message.turn) ?? [] };
				turns.set(message.turn, entry);
			}
			if (message.role === "user") entry.playerInput = message.content;
			else entry.messages.push({ speakerId: message.speakerId, speakerName: message.speakerName, content: message.content });
		}
		return [...turns.values()].filter((entry) => entry.messages.length > 0).sort((a, b) => a.turn - b.turn);
	}

	// -------------------------------------------------------------- memory
	/** Folds all but the most recent turns into the playthrough's running summary. */
	private async refreshMemory(row: PlaythroughRow, context: BookContext, history: HistoryTurn[], currentTurn: number): Promise<void> {
		const foldBelow = currentTurn - KEEP_TURNS + 1;
		const toFold = history.filter((entry) => entry.turn < foldBelow);
		if (toFold.length === 0) return;

		const model = textModel(this.env, "play");
		const { data, usage } = await model.json<{ summary?: unknown }>({
			maxTokens: 1200,
			temperature: 0.2,
			reasoning: false,
			messages: buildMemoryMessages({
				bookTitle: context.book.title,
				playerName: row.player_name,
				previousMemory: row.memory_summary,
				turns: toFold,
			}),
		});
		await logUsage(this.env, { kind: "memory", model: model.model, usage, userId: row.user_id, bookId: row.book_id, playthroughId: row.id });

		const summary = typeof data.summary === "string" ? data.summary.trim() : "";
		if (!summary) return;
		// Guarded so a slower refresh can never overwrite a newer one.
		await this.env.DB.prepare(
			`UPDATE playthroughs SET memory_summary = ?, memory_upto_turn = ? WHERE id = ? AND memory_upto_turn < ?`,
		)
			.bind(summary, foldBelow, row.id, foldBelow)
			.run();
	}
}
