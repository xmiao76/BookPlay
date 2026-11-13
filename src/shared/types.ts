/**
 * The API contract shared by the Worker (src/worker) and the React app (src/react-app).
 *
 * Conventions
 * - All endpoints live under /api and return JSON. Any non-2xx response is `ApiError`.
 * - Timestamps are Unix epoch milliseconds.
 * - A 401 means "not signed in"; a 403 means "signed in but not allowed".
 *
 * Endpoints
 *   GET    /api/auth/config                  -> AuthConfig
 *   GET    /api/auth/google/start?redirect=  -> 302 to Google (navigate, do not fetch)
 *   POST   /api/auth/dev-login  {email,name?}-> { user: Me }            (localhost dev only)
 *   POST   /api/auth/logout                  -> { ok: true }
 *   GET    /api/me                           -> { user: Me }
 *
 *   GET    /api/books                        -> { books: BookSummary[] }
 *   GET    /api/books/:id                    -> { book: BookDetail }
 *
 *   GET    /api/personas                     -> { personas: Persona[] }
 *   POST   /api/personas  {name,description} -> { persona: Persona }
 *   DELETE /api/personas/:id                 -> { ok: true }
 *
 *   POST   /api/playthroughs  CreatePlaythroughRequest -> { playthrough: PlaythroughSummary }
 *   GET    /api/playthroughs?bookId=         -> { playthroughs: PlaythroughSummary[] }
 *   GET    /api/playthroughs/:id             -> PlaythroughDetail
 *   POST   /api/playthroughs/:id/turns  TurnRequest -> text/event-stream of TurnEvent
 *                                               (409 if a turn is already being written)
 *   GET    /api/playthroughs/:id/stream      -> text/event-stream of TurnEvent for the turn
 *                                               in flight, or 204 if nothing is generating
 *   DELETE /api/playthroughs/:id             -> { ok: true }
 *
 *   GET    /api/admin/books                  -> { books: AdminBook[] }
 *   POST   /api/admin/books  (multipart: file | text, title?, author?) -> { book: AdminBook }
 *   POST   /api/admin/books/:id/retry        -> { book: AdminBook }
 *   PATCH  /api/admin/books/:id  UpdateBookRequest -> { book: AdminBook }
 *   DELETE /api/admin/books/:id              -> { ok: true }
 *   GET    /api/admin/allowlist              -> { entries: AllowlistEntry[]; admins: string[] }
 *   POST   /api/admin/allowlist  {email}     -> { entry: AllowlistEntry }
 *   DELETE /api/admin/allowlist/:email       -> { ok: true }
 *   GET    /api/admin/usage                  -> UsageReport
 *
 * Server-sent events: every event is one `data: <JSON TurnEvent>\n\n` frame.
 */

export interface ApiError {
	error: string;
}

// ------------------------------------------------------------------ auth
export type UserRole = "user" | "admin";

export interface Me {
	id: string;
	email: string;
	name: string;
	avatarUrl: string | null;
	role: UserRole;
}

export interface AuthConfig {
	appName: string;
	/** Google sign-in is configured on this deployment. */
	google: boolean;
	/** The localhost-only development login is enabled. */
	devLogin: boolean;
}

// ----------------------------------------------------------------- books
export type BookStatus = "queued" | "processing" | "ready" | "failed";

export interface BookSummary {
	id: string;
	title: string;
	author: string | null;
	description: string | null;
	publishedYear: string | null;
	language: string;
	wordCount: number;
	/** The signed-in user has an unfinished playthrough of this book. */
	inProgress: boolean;
}

export type CharacterCategory = "Protagonist" | "Major Supporting" | "Antagonist" | "Minor";

export interface CharacterCard {
	id: string;
	slug: string;
	name: string;
	category: CharacterCategory;
	/** One or two sentences shown in the character picker. */
	summary: string;
}

export interface BookDetail extends BookSummary {
	characters: CharacterCard[];
}

// ------------------------------------------------------------------ play
export type StoryMode = "arc" | "sandbox";
export type PlaythroughStatus = "active" | "completed";

export interface Persona {
	id: string;
	name: string;
	description: string;
}

export interface CreatePlaythroughRequest {
	bookId: string;
	/** Exactly one of characterId / personaId. */
	characterId?: string;
	personaId?: string;
	mode: StoryMode;
}

export interface PlaythroughSummary {
	id: string;
	bookId: string;
	bookTitle: string;
	/** Name of the character or persona the user plays. */
	playerName: string;
	/** Null when playing a custom persona. */
	characterId: string | null;
	mode: StoryMode;
	status: PlaythroughStatus;
	turnCount: number;
	/** 0..1 through the book's story beats (Book arc); null in Go off script. */
	progress: number | null;
	createdAt: number;
	lastMessageAt: number;
}

export type MessageRole = "user" | "assistant";

export interface Message {
	id: string;
	turn: number;
	seq: number;
	role: MessageRole;
	/** "player", "narrator", or a character slug. */
	speakerId: string;
	speakerName: string;
	/** Markdown-lite: *asterisks* mark narration/action, the rest is speech. */
	content: string;
	createdAt: number;
}

export interface PlaythroughDetail {
	playthrough: PlaythroughSummary;
	book: BookSummary;
	messages: Message[];
	/** A turn is being written right now; attach via GET .../stream. */
	generating: boolean;
}

export interface TurnRequest {
	/** What the player says or does. Required unless `opening` is true. */
	content?: string;
	/** Ask for the opening scene. Only valid on a playthrough with no messages. */
	opening?: boolean;
}

export type TurnEvent =
	| { type: "turn_start"; turn: number }
	/** The player's own message, as stored. */
	| { type: "user_message"; message: Message }
	/** A new narrator/character message begins; `index` counts from 0 within the turn. */
	| { type: "message_start"; index: number; speakerId: string; speakerName: string }
	| { type: "delta"; index: number; text: string }
	| { type: "message_end"; index: number }
	/** The turn is saved. `messages` are the final assistant messages for the turn. */
	| { type: "done"; messages: Message[]; playthrough: PlaythroughSummary }
	| { type: "error"; message: string };

// ----------------------------------------------------------------- admin
export interface AdminBook extends BookSummary {
	status: BookStatus;
	/** Human-readable name of the processing step in progress. */
	stage: string | null;
	/** 0..100 */
	progress: number;
	error: string | null;
	partCount: number;
	characterCount: number;
	createdAt: number;
}

export interface UpdateBookRequest {
	title?: string;
	author?: string | null;
	description?: string | null;
	publishedYear?: string | null;
}

export interface AllowlistEntry {
	email: string;
	addedBy: string | null;
	createdAt: number;
}

export interface UsageRow {
	kind: string;
	model: string;
	calls: number;
	promptTokens: number;
	cachedTokens: number;
	completionTokens: number;
}

export interface UsageReport {
	/** Totals over the last 30 days, grouped by call kind and model. */
	rows: UsageRow[];
}
