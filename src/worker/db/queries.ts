/** Row shapes and the mapping from database rows to API types. */
import type {
	AdminBook,
	BookStatus,
	BookSummary,
	CharacterCard,
	CharacterCategory,
	Message,
	PlaythroughSummary,
	StoryMode,
} from "../../shared/types";
import type { Bindings } from "../env";
import type { CompletedReader } from "../lib/leaderboard";
import { clamp, parseJson, truncate } from "../lib/util";
import type { CastMember, CharacterProfile } from "../story/types";

// ------------------------------------------------------------------- books
export interface BookRow {
	id: string;
	title: string;
	author: string | null;
	description: string | null;
	published_year: string | null;
	language: string;
	status: BookStatus;
	stage: string | null;
	progress: number;
	error: string | null;
	attempt: number;
	word_count: number;
	part_count: number;
	plot_summary: string | null;
	style_notes: string | null;
	/** R2 key of the cover picture, when one has been made. */
	cover_key: string | null;
	source_key: string;
	created_at: number;
	updated_at: number;
	in_progress?: number;
	character_count?: number;
}

/**
 * Address of a book's cover picture. The file name is part of it, so a new
 * cover gets a new address and browsers can keep the old one cached for good.
 */
export function coverUrl(bookId: string, coverKey: string | null): string | null {
	if (!coverKey) return null;
	const file = coverKey.slice(coverKey.lastIndexOf("/") + 1);
	return `/api/books/${encodeURIComponent(bookId)}/cover?v=${encodeURIComponent(file)}`;
}

export function toBookSummary(row: BookRow): BookSummary {
	return {
		id: row.id,
		title: row.title,
		author: row.author,
		description: row.description,
		publishedYear: row.published_year,
		language: row.language,
		wordCount: row.word_count,
		coverUrl: coverUrl(row.id, row.cover_key),
		inProgress: !!row.in_progress,
	};
}

/** A cover being drawn for longer than this has died; stop showing it as busy. */
export const STALE_STAGE_MS = 20 * 60 * 1000;

export function toAdminBook(row: BookRow, now = Date.now()): AdminBook {
	// A ready book only has a stage while its cover is being redrawn.
	const abandoned = row.status === "ready" && row.stage !== null && now - row.updated_at > STALE_STAGE_MS;
	return {
		...toBookSummary(row),
		status: row.status,
		stage: abandoned ? null : row.stage,
		progress: row.progress,
		error: row.error,
		partCount: row.part_count,
		characterCount: row.character_count ?? 0,
		createdAt: row.created_at,
	};
}

const IN_PROGRESS = `EXISTS (SELECT 1 FROM playthroughs p WHERE p.book_id = b.id AND p.user_id = ?1 AND p.status = 'active') AS in_progress`;

/** `userId` null (signed out): every book shows as not in progress. */
export async function listReadyBooks(env: Bindings, userId: string | null): Promise<BookSummary[]> {
	const { results } = await env.DB.prepare(
		`SELECT b.*, ${IN_PROGRESS} FROM books b WHERE b.status = 'ready' ORDER BY b.title COLLATE NOCASE`,
	)
		.bind(userId)
		.all<BookRow>();
	return results.map(toBookSummary);
}

export async function getReadyBook(env: Bindings, bookId: string, userId: string | null): Promise<BookRow | null> {
	return env.DB.prepare(`SELECT b.*, ${IN_PROGRESS} FROM books b WHERE b.id = ?2 AND b.status = 'ready'`)
		.bind(userId, bookId)
		.first<BookRow>();
}

export async function listAdminBooks(env: Bindings, userId: string): Promise<AdminBook[]> {
	const { results } = await env.DB.prepare(
		`SELECT b.*, ${IN_PROGRESS}, (SELECT COUNT(*) FROM characters c WHERE c.book_id = b.id) AS character_count
		 FROM books b ORDER BY b.created_at DESC`,
	)
		.bind(userId)
		.all<BookRow>();
	return results.map((row) => toAdminBook(row));
}

export async function getAdminBook(env: Bindings, bookId: string, userId: string): Promise<AdminBook | null> {
	const row = await env.DB.prepare(
		`SELECT b.*, ${IN_PROGRESS}, (SELECT COUNT(*) FROM characters c WHERE c.book_id = b.id) AS character_count
		 FROM books b WHERE b.id = ?2`,
	)
		.bind(userId, bookId)
		.first<BookRow>();
	return row ? toAdminBook(row) : null;
}

// -------------------------------------------------------------- characters
interface CharacterRow {
	id: string;
	slug: string;
	name: string;
	aliases_json: string;
	category: CharacterCategory;
	profile_json: string;
	first_part_idx: number;
	first_beat_idx: number;
}

const EMPTY_PROFILE: CharacterProfile = {
	summary: "",
	appearance: "",
	personality: "",
	abilities: "",
	background: "",
	role: "",
	arc: "",
	goals: "",
	relationships: "",
	speechStyle: "",
};

export async function loadCast(env: Bindings, bookId: string): Promise<CastMember[]> {
	const { results } = await env.DB.prepare(`SELECT * FROM characters WHERE book_id = ? ORDER BY sort_order`)
		.bind(bookId)
		.all<CharacterRow>();
	return results.map((row) => ({
		id: row.id,
		slug: row.slug,
		name: row.name,
		aliases: parseJson<string[]>(row.aliases_json, []),
		category: row.category,
		profile: { ...EMPTY_PROFILE, ...parseJson<Partial<CharacterProfile>>(row.profile_json, {}) },
		firstPartIdx: row.first_part_idx,
		firstBeatIdx: row.first_beat_idx,
	}));
}

export function toCharacterCard(member: CastMember): CharacterCard {
	return {
		id: member.id,
		slug: member.slug,
		name: member.name,
		category: member.category,
		summary: truncate(member.profile.summary || member.profile.role, 320),
	};
}

// ------------------------------------------------------------ playthroughs
export interface PlaythroughRow {
	id: string;
	user_id: string;
	book_id: string;
	character_id: string | null;
	persona_id: string | null;
	player_name: string;
	player_description: string;
	presence_slug: string | null;
	mode: StoryMode;
	status: "active" | "completed";
	part_idx: number;
	beat_idx: number;
	stall_turns: number;
	turn_count: number;
	memory_summary: string;
	memory_upto_turn: number;
	created_at: number;
	last_message_at: number;
	book_title: string;
	beats_before: number;
	beats_total: number;
}

/** Selects playthroughs with the book title and the beat counts needed for progress. */
export const PLAYTHROUGH_SELECT = `
	SELECT pt.*, b.title AS book_title,
	  (SELECT COALESCE(SUM(json_array_length(bp.beats_json)), 0) FROM book_parts bp WHERE bp.book_id = pt.book_id AND bp.idx < pt.part_idx) AS beats_before,
	  (SELECT COALESCE(SUM(json_array_length(bp.beats_json)), 0) FROM book_parts bp WHERE bp.book_id = pt.book_id) AS beats_total
	FROM playthroughs pt JOIN books b ON b.id = pt.book_id`;

export function toPlaythroughSummary(row: PlaythroughRow): PlaythroughSummary {
	let progress: number | null = null;
	if (row.mode === "arc") {
		progress =
			row.status === "completed" ? 1 : row.beats_total > 0 ? clamp((row.beats_before + row.beat_idx) / row.beats_total, 0, 1) : 0;
	}
	return {
		id: row.id,
		bookId: row.book_id,
		bookTitle: row.book_title,
		playerName: row.player_name,
		characterId: row.character_id,
		mode: row.mode,
		status: row.status,
		turnCount: row.turn_count,
		progress,
		createdAt: row.created_at,
		lastMessageAt: row.last_message_at,
	};
}

export async function getPlaythrough(env: Bindings, id: string): Promise<PlaythroughRow | null> {
	return env.DB.prepare(`${PLAYTHROUGH_SELECT} WHERE pt.id = ?`).bind(id).first<PlaythroughRow>();
}

// ------------------------------------------------------------- leaderboard
/**
 * Every reader who has finished at least one book, with how many different
 * books and when they finished the last of them. Only Book arc stories can
 * finish. A finished story takes no more turns, so its last message marks when
 * it ended; for a book finished twice, the first finish counts.
 */
export async function listCompletedReaders(env: Bindings): Promise<CompletedReader[]> {
	const { results } = await env.DB.prepare(
		`WITH finished AS (
		   SELECT user_id, book_id, MIN(last_message_at) AS finished_at
		   FROM playthroughs WHERE status = 'completed'
		   GROUP BY user_id, book_id
		 )
		 SELECT u.id AS user_id, u.email AS email, COUNT(*) AS books, MAX(f.finished_at) AS reached_at,
		        COALESCE((SELECT SUM(d.active_ms) FROM reading_time_daily d WHERE d.user_id = u.id), 0) AS reading_ms
		 FROM finished f JOIN users u ON u.id = f.user_id
		 GROUP BY u.id, u.email`,
	).all<{ user_id: string; email: string; books: number; reached_at: number; reading_ms: number }>();
	return results.map((row) => ({
		userId: row.user_id, email: row.email, books: row.books, reachedAt: row.reached_at,
		readingSeconds: Math.floor(row.reading_ms / 1000),
	}));
}

// ---------------------------------------------------------------- messages
export interface MessageRow {
	id: string;
	turn: number;
	seq: number;
	role: "user" | "assistant";
	speaker_id: string;
	speaker_name: string;
	content: string;
	created_at: number;
}

export const toMessage = (row: MessageRow): Message => ({
	id: row.id,
	turn: row.turn,
	seq: row.seq,
	role: row.role,
	speakerId: row.speaker_id,
	speakerName: row.speaker_name,
	content: row.content,
	createdAt: row.created_at,
});

export async function loadMessages(env: Bindings, playthroughId: string, afterTurn = -1): Promise<Message[]> {
	const { results } = await env.DB.prepare(
		`SELECT id, turn, seq, role, speaker_id, speaker_name, content, created_at
		 FROM messages WHERE playthrough_id = ? AND turn > ? ORDER BY turn, seq`,
	)
		.bind(playthroughId, afterTurn)
		.all<MessageRow>();
	return results.map(toMessage);
}
