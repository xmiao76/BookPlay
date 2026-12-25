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
 *   The three /api/books routes and /api/leaderboard are public: they work
 *   signed out (nothing is then "in progress", and no leaderboard row is yours).
 *   Everything else below needs a signed-in user.
 *   GET    /api/books                        -> { books: BookSummary[] }
 *   GET    /api/books/:id                    -> { book: BookDetail }
 *   GET    /api/books/:id/cover              -> the cover picture (use BookSummary.coverUrl in <img>)
 *   GET    /api/leaderboard                  -> { readers: LeaderboardEntry[] }  (top 100)
 *
 *   GET    /api/personas                     -> { personas: Persona[] }
 *   POST   /api/personas  {name,description} -> { persona: Persona }
 *   DELETE /api/personas/:id                 -> { ok: true }
 *
 *   POST   /api/playthroughs  CreatePlaythroughRequest -> { playthrough: PlaythroughSummary }
 *   GET    /api/playthroughs?bookId=         -> { playthroughs: PlaythroughSummary[] }
 *   GET    /api/playthroughs/:id             -> PlaythroughDetail
 *   POST   /api/playthroughs/:id/reading-time ReadingReport -> 204 (X-BookPlay-Time in epoch ms)
 *   POST   /api/playthroughs/:id/turns  TurnRequest -> text/event-stream of TurnEvent
 *                                               (409 if a turn is already being written)
 *   GET    /api/playthroughs/:id/stream      -> text/event-stream of TurnEvent for the turn
 *                                               in flight, or 204 if nothing is generating
 *   DELETE /api/playthroughs/:id             -> { ok: true }
 *
 *   GET    /api/admin/books                  -> { books: AdminBook[] }
 *   POST   /api/admin/books  (multipart: file | text, title?, author?) -> { book: AdminBook }
 *   POST   /api/admin/books/:id/retry        -> { book: AdminBook }
 *   POST   /api/admin/books/:id/cover        -> { book: AdminBook }   (draws a new cover in the background;
 *                                               409 if one is already being drawn)
 *   PATCH  /api/admin/books/:id  UpdateBookRequest -> { book: AdminBook }
 *   DELETE /api/admin/books/:id              -> { ok: true }
 *   GET    /api/admin/allowlist              -> { entries: AllowlistEntry[]; admins: string[] }
 *   POST   /api/admin/allowlist  {email}     -> { entry: AllowlistEntry }
 *   DELETE /api/admin/allowlist/:email       -> { ok: true }
 *   GET    /api/admin/usage                  -> UsageReport
 *   GET    /api/admin/models                 -> ModelsReport
 *   POST   /api/admin/models/test            -> { checks: ModelCheck[] }  (one tiny request per job)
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
	/** Any Google account may sign in. When false, only approved emails can. */
	openSignIn: boolean;
	reading: ReadingSettings;
}

export interface ReadingSettings {
	idleTimeoutSeconds: number;
	syncIntervalSeconds: number;
}

/** One continuous foreground interval on the server's clock. Never includes input or story text. */
export interface ReadingReport {
	from: number;
	to: number;
	/** Zero on pause. Otherwise the deadline if no more activity occurs. */
	idleAt: number;
	/** The time a queued interval was sent. Omitted for immediate reports. */
	sentAt?: number;
}

export const READING_RETRY_MS = 24 * 60 * 60 * 1000;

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
	/** Address of the cover picture, or null when the book has only its typeset cover. */
	coverUrl: string | null;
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

/** A reader who has finished at least one book in Book arc mode. */
export interface LeaderboardEntry {
	/** Tied readers share a rank: 1, 2, 2, 4. */
	rank: number;
	/** Partly hidden ("jo•••@gmail.com"), except on the signed-in reader's own row. */
	email: string;
	/** Different books finished; finishing the same book twice counts once. */
	booksCompleted: number;
	/** Time across both modes since tracking began. */
	readingSeconds: number;
	/** This row is the signed-in reader. */
	isYou: boolean;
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
	/** Anchor the reading timer independently of the reader's system clock. */
	serverTime: number;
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
	/**
	 * Human-readable name of the step in progress. A ready book has one only
	 * while a new cover is being drawn.
	 */
	stage: string | null;
	/** 0..100 */
	progress: number;
	/** Why processing failed; on a ready book, a note about something minor such as a cover that could not be drawn. */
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

/** What each kind of model work is called in settings: story turns, book processing, cover drawing. */
export type ModelJob = "play" | "ingest" | "cover";

export interface ModelInfo {
	job: ModelJob;
	/** Wire protocol: "openai" (Chat Completions) or "anthropic" (Messages). Null when the settings are broken. */
	protocol: "openai" | "anthropic" | null;
	/** Host name of the provider. */
	host: string | null;
	model: string | null;
	/** An API key is configured for this host. The key itself is never sent to the browser. */
	keySet: boolean;
	/** What is wrong with this job's settings, if anything. */
	problem: string | null;
}

export interface ModelsReport {
	models: ModelInfo[];
	/** How covers get a picture: drawn by the cover model as SVG, made by an image model, or not at all. */
	coverArt: "svg" | "image" | "off";
	/** The image model, when coverArt is "image". */
	image: { host: string; model: string; keySet: boolean } | null;
	/** What is wrong with the cover settings, if anything. */
	coverProblem: string | null;
}

export interface ModelCheck {
	job: ModelJob;
	ok: boolean;
	/** How long the tiny test request took. */
	ms: number;
	/** The provider's error when the check failed. */
	error: string | null;
}
