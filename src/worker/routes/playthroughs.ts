/** Playthrough routes: start, list, read, play a turn, delete. */
import { Hono } from "hono";
import type { Context } from "hono";
import type { CreatePlaythroughRequest, PlaythroughDetail, ReadingReport, TurnRequest } from "../../shared/types";
import { requireUser } from "../auth/session";
import {
	getPlaythrough,
	getReadyBook,
	loadCast,
	loadMessages,
	PLAYTHROUGH_SELECT,
	toBookSummary,
	toPlaythroughSummary,
	type PlaythroughRow,
} from "../db/queries";
import type { AppEnv } from "../env";
import { badRequest, conflict, notFound, readJson } from "../lib/http";
import { recordReadingTime } from "../lib/reading-time";
import { newId, now, parseJson } from "../lib/util";
import type { TurnCommand } from "../story/playthrough-do";
import { normalizePointer } from "../story/state";
import type { Beat, StoryPointer } from "../story/types";

export const playthroughRoutes = new Hono<AppEnv>();
playthroughRoutes.use("*", requireUser);

/** Loads a playthrough and checks it belongs to the signed-in user. */
async function ownPlaythrough(c: Context<AppEnv>): Promise<PlaythroughRow> {
	const row = await getPlaythrough(c.env, c.req.param("id") ?? "");
	if (!row || row.user_id !== c.var.user.id) throw notFound("That playthrough does not exist.");
	return row;
}

const turnWriter = (c: Context<AppEnv>, playthroughId: string) =>
	c.env.PLAYTHROUGH.get(c.env.PLAYTHROUGH.idFromName(playthroughId));

playthroughRoutes.post("/playthroughs", async (c) => {
	const body = await readJson<CreatePlaythroughRequest>(c.req.raw);
	if (body.mode !== "arc" && body.mode !== "sandbox") throw badRequest("Choose a story mode.");
	if (!body.characterId === !body.personaId) throw badRequest("Choose one character or one persona to play as.");

	const book = await getReadyBook(c.env, body.bookId ?? "", c.var.user.id);
	if (!book) throw notFound("That book is not in the library.");

	// Every part's beats: needed to place the starting point.
	const { results: partRows } = await c.env.DB.prepare(`SELECT idx, beats_json FROM book_parts WHERE book_id = ? ORDER BY idx`)
		.bind(book.id)
		.all<{ idx: number; beats_json: string | null }>();
	const beatsByPart = partRows.map((row) => parseJson<Beat[]>(row.beats_json, []));
	const counts = beatsByPart.map((beats) => beats.length);
	const bookStart = normalizePointer({ partIdx: 0, beatIdx: 0 }, counts);
	if (!bookStart) throw conflict("This book has no story to play yet.");

	let playerName: string;
	let playerDescription = "";
	let characterId: string | null = null;
	let personaId: string | null = null;
	let presenceSlug: string | null = null;
	let start: StoryPointer = bookStart;

	if (body.characterId) {
		const member = (await loadCast(c.env, book.id)).find((entry) => entry.id === body.characterId);
		if (!member) throw notFound("That character is not in this book.");
		characterId = member.id;
		playerName = member.name;
		// A book character enters the story where they first appear.
		start = normalizePointer({ partIdx: member.firstPartIdx, beatIdx: member.firstBeatIdx }, counts) ?? bookStart;
		// Only track presence for characters the beats actually mention; anyone
		// else is treated as present throughout, like a custom persona.
		const mentioned = beatsByPart.some((beats) => beats.some((beat) => beat.characters.includes(member.slug)));
		presenceSlug = mentioned ? member.slug : null;
	} else {
		const persona = await c.env.DB.prepare(`SELECT id, name, description FROM personas WHERE id = ? AND user_id = ?`)
			.bind(body.personaId, c.var.user.id)
			.first<{ id: string; name: string; description: string }>();
		if (!persona) throw notFound("That persona does not exist.");
		personaId = persona.id;
		playerName = persona.name;
		playerDescription = persona.description;
	}

	const id = newId();
	const timestamp = now();
	await c.env.DB.prepare(
		`INSERT INTO playthroughs (id, user_id, book_id, character_id, persona_id, player_name, player_description, presence_slug,
		   mode, part_idx, beat_idx, created_at, last_message_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	)
		.bind(
			id,
			c.var.user.id,
			book.id,
			characterId,
			personaId,
			playerName,
			playerDescription,
			presenceSlug,
			body.mode,
			start.partIdx,
			start.beatIdx,
			timestamp,
			timestamp,
		)
		.run();

	const row = await getPlaythrough(c.env, id);
	return c.json({ playthrough: toPlaythroughSummary(row!) });
});

playthroughRoutes.get("/playthroughs", async (c) => {
	const bookId = c.req.query("bookId");
	const statement = bookId
		? c.env.DB.prepare(`${PLAYTHROUGH_SELECT} WHERE pt.user_id = ? AND pt.book_id = ? ORDER BY pt.last_message_at DESC`).bind(
				c.var.user.id,
				bookId,
			)
		: c.env.DB.prepare(`${PLAYTHROUGH_SELECT} WHERE pt.user_id = ? ORDER BY pt.last_message_at DESC LIMIT 100`).bind(c.var.user.id);
	const { results } = await statement.all<PlaythroughRow>();
	return c.json({ playthroughs: results.map(toPlaythroughSummary) });
});

playthroughRoutes.get("/playthroughs/:id", async (c) => {
	const row = await ownPlaythrough(c);
	const book = await getReadyBook(c.env, row.book_id, c.var.user.id);
	if (!book) throw notFound("This book is not available right now.");

	let generating = false;
	if (row.status === "active") {
		const status = await turnWriter(c, row.id).fetch("https://playthrough/status");
		generating = ((await status.json()) as { generating: boolean }).generating;
	}

	// While a turn is being written, show only the turns that are complete; the
	// one in flight arrives through the stream.
	const messages = (await loadMessages(c.env, row.id)).filter((message) => !generating || message.turn <= row.turn_count);
	const detail: PlaythroughDetail = {
		serverTime: now(),
		playthrough: toPlaythroughSummary(row),
		book: toBookSummary(book),
		messages,
		generating,
	};
	return c.json(detail);
});

playthroughRoutes.post("/playthroughs/:id/reading-time", async (c) => {
	const userId = c.var.user.id;
	const owned = await c.env.DB.prepare("SELECT 1 FROM playthroughs WHERE id = ? AND user_id = ?")
		.bind(c.req.param("id"), userId).first();
	if (!owned) throw notFound("That playthrough does not exist.");
	const report = await readJson<ReadingReport>(c.req.raw);
	const timestamp = now();
	// The client can correct its clock even when validation rejects this interval.
	c.header("X-BookPlay-Time", String(timestamp));
	await recordReadingTime(c.env, userId, report, timestamp);
	return c.body(null, 204);
});

playthroughRoutes.post("/playthroughs/:id/turns", async (c) => {
	const row = await ownPlaythrough(c);
	if (row.status !== "active") throw conflict("This story has ended.");
	const body = await readJson<TurnRequest>(c.req.raw);
	const content = typeof body.content === "string" ? body.content.trim() : "";
	if (!body.opening && !content) throw badRequest("Say or do something first.");
	if (content.length > 4000) throw badRequest("That message is too long (4,000 characters at most).");

	const command: TurnCommand = { playthroughId: row.id, userId: c.var.user.id, content, opening: !!body.opening };
	// The Durable Object's streaming response is passed straight through.
	return turnWriter(c, row.id).fetch("https://playthrough/turn", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(command),
	});
});

playthroughRoutes.get("/playthroughs/:id/stream", async (c) => {
	const row = await ownPlaythrough(c);
	return turnWriter(c, row.id).fetch("https://playthrough/stream");
});

playthroughRoutes.delete("/playthroughs/:id", async (c) => {
	const row = await ownPlaythrough(c);
	// Messages and turn records go with it (ON DELETE CASCADE).
	await c.env.DB.prepare(`DELETE FROM playthroughs WHERE id = ?`).bind(row.id).run();
	return c.json({ ok: true });
});
