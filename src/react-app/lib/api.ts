import type {
	AdminBook,
	AllowlistEntry,
	ApiError,
	AuthConfig,
	BookDetail,
	BookSummary,
	CreatePlaythroughRequest,
	LeaderboardEntry,
	Me,
	ModelCheck,
	ModelsReport,
	Persona,
	PlaythroughDetail,
	PlaythroughSummary,
	ReadingReport,
	TurnEvent,
	TurnRequest,
	UpdateBookRequest,
	UsageReport,
} from "../../shared/types";
import { readTurnEvents } from "./sse";

/** Any failed API call. `status` is the HTTP status, or 0 when the server was unreachable. */
export class ApiRequestError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "ApiRequestError";
		this.status = status;
	}
}

export function isAbortError(err: unknown): boolean {
	return (
		typeof err === "object" &&
		err !== null &&
		(err as { name?: unknown }).name === "AbortError"
	);
}

/** Normalises anything thrown by this module into an ApiRequestError. */
export function toApiError(err: unknown): ApiRequestError {
	if (err instanceof ApiRequestError) return err;
	if (isAbortError(err)) return new ApiRequestError(0, "The request was cancelled.");
	return new ApiRequestError(0, "Something went wrong. Please try again.");
}

let onUnauthorized: (() => void) | null = null;

/** The auth provider registers here so that a 401 from any call signs the UI out. */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
	onUnauthorized = handler;
}

function fallbackMessage(status: number): string {
	if (status === 401) return "You need to sign in to continue.";
	if (status === 403) return "You're not allowed to do that.";
	if (status === 404) return "We couldn't find that.";
	if (status === 409) return "That's already in progress.";
	if (status >= 500) return "The server ran into a problem. Please try again.";
	return `The request failed (${status}).`;
}

async function errorFrom(response: Response): Promise<ApiRequestError> {
	let message = "";
	try {
		const data = (await response.json()) as Partial<ApiError> | null;
		if (data && typeof data.error === "string") message = data.error;
	} catch {
		// Not JSON: fall back to a message for the status code.
	}
	if (response.status === 401) onUnauthorized?.();
	return new ApiRequestError(response.status, message || fallbackMessage(response.status));
}

interface RequestOptions {
	/** Sent as JSON. */
	body?: unknown;
	/** Sent as multipart/form-data (the browser sets the boundary). */
	form?: FormData;
	signal?: AbortSignal;
	accept?: string;
}

/** Same-origin fetch that resolves only for 2xx and throws ApiRequestError otherwise. */
async function send(
	method: string,
	path: string,
	options: RequestOptions = {},
): Promise<Response> {
	const headers: Record<string, string> = { Accept: options.accept ?? "application/json" };
	let body: BodyInit | undefined;
	if (options.form) {
		body = options.form;
	} else if (options.body !== undefined) {
		headers["Content-Type"] = "application/json";
		body = JSON.stringify(options.body);
	}

	let response: Response;
	try {
		response = await fetch(path, {
			method,
			headers,
			body,
			credentials: "same-origin",
			signal: options.signal,
		});
	} catch (err) {
		if (isAbortError(err)) throw err;
		throw new ApiRequestError(
			0,
			"Couldn't reach the server. Check your connection and try again.",
		);
	}
	if (!response.ok) throw await errorFrom(response);
	return response;
}

async function json<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
	const response = await send(method, path, options);
	try {
		return (await response.json()) as T;
	} catch (err) {
		if (isAbortError(err)) throw err;
		throw new ApiRequestError(response.status, "The server sent a reply we couldn't read.");
	}
}

const seg = encodeURIComponent;

export const api = {
	// ------------------------------------------------------------- auth
	authConfig: (signal?: AbortSignal) => json<AuthConfig>("GET", "/api/auth/config", { signal }),
	me: (signal?: AbortSignal) => json<{ user: Me }>("GET", "/api/me", { signal }),
	devLogin: (body: { email: string; name?: string }) =>
		json<{ user: Me }>("POST", "/api/auth/dev-login", { body }),
	logout: () => json<{ ok: true }>("POST", "/api/auth/logout"),

	// ------------------------------------------------------------ books
	listBooks: (signal?: AbortSignal) =>
		json<{ books: BookSummary[] }>("GET", "/api/books", { signal }),
	getBook: (id: string, signal?: AbortSignal) =>
		json<{ book: BookDetail }>("GET", `/api/books/${seg(id)}`, { signal }),
	leaderboard: (signal?: AbortSignal) =>
		json<{ readers: LeaderboardEntry[] }>("GET", "/api/leaderboard", { signal }),

	// --------------------------------------------------------- personas
	listPersonas: (signal?: AbortSignal) =>
		json<{ personas: Persona[] }>("GET", "/api/personas", { signal }),
	createPersona: (body: { name: string; description: string }) =>
		json<{ persona: Persona }>("POST", "/api/personas", { body }),
	deletePersona: (id: string) => json<{ ok: true }>("DELETE", `/api/personas/${seg(id)}`),

	// ----------------------------------------------------- playthroughs
	createPlaythrough: (body: CreatePlaythroughRequest) =>
		json<{ playthrough: PlaythroughSummary }>("POST", "/api/playthroughs", { body }),
	listPlaythroughs: (bookId?: string, signal?: AbortSignal) =>
		json<{ playthroughs: PlaythroughSummary[] }>(
			"GET",
			bookId ? `/api/playthroughs?bookId=${seg(bookId)}` : "/api/playthroughs",
			{ signal },
		),
	getPlaythrough: (id: string, signal?: AbortSignal) =>
		json<PlaythroughDetail>("GET", `/api/playthroughs/${seg(id)}`, { signal }),
	// This also runs during page exit. A statistics failure must never interrupt a story.
	reportReading: async (id: string, report: ReadingReport) => {
		const response = await fetch(`/api/playthroughs/${seg(id)}/reading-time`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(report),
			keepalive: true,
			signal: AbortSignal.timeout(15_000),
		});
		const time = Number(response.headers.get("X-BookPlay-Time"));
		return { status: response.status, serverTime: Number.isSafeInteger(time) && time > 0 ? time : undefined };
	},
	deletePlaythrough: (id: string) =>
		json<{ ok: true }>("DELETE", `/api/playthroughs/${seg(id)}`),

	// ------------------------------------------------------------ admin
	adminListBooks: (signal?: AbortSignal) =>
		json<{ books: AdminBook[] }>("GET", "/api/admin/books", { signal }),
	/** `form` carries `file` or `text`, plus optional `title` and `author`. */
	adminCreateBook: (form: FormData) =>
		json<{ book: AdminBook }>("POST", "/api/admin/books", { form }),
	adminRetryBook: (id: string) =>
		json<{ book: AdminBook }>("POST", `/api/admin/books/${seg(id)}/retry`),
	/** Starts drawing a new cover in the background; `book.stage` is set until it is done. */
	adminNewCover: (id: string) =>
		json<{ book: AdminBook }>("POST", `/api/admin/books/${seg(id)}/cover`),
	adminUpdateBook: (id: string, body: UpdateBookRequest) =>
		json<{ book: AdminBook }>("PATCH", `/api/admin/books/${seg(id)}`, { body }),
	adminDeleteBook: (id: string) =>
		json<{ ok: true }>("DELETE", `/api/admin/books/${seg(id)}`),
	adminGetAllowlist: (signal?: AbortSignal) =>
		json<{ entries: AllowlistEntry[]; admins: string[] }>("GET", "/api/admin/allowlist", {
			signal,
		}),
	adminAddAllowlist: (email: string) =>
		json<{ entry: AllowlistEntry }>("POST", "/api/admin/allowlist", { body: { email } }),
	adminRemoveAllowlist: (email: string) =>
		json<{ ok: true }>("DELETE", `/api/admin/allowlist/${seg(email)}`),
	adminUsage: (signal?: AbortSignal) =>
		json<UsageReport>("GET", "/api/admin/usage", { signal }),
	adminModels: (signal?: AbortSignal) =>
		json<ModelsReport>("GET", "/api/admin/models", { signal }),
	/** Sends one tiny request to each job's model. Slow providers can take a while. */
	adminTestModels: () => json<{ checks: ModelCheck[] }>("POST", "/api/admin/models/test"),
};

/**
 * Starts a turn and feeds its events to `onEvent` until the stream closes.
 *
 * Rejects with ApiRequestError when the server refuses the turn (status 409
 * means one is already being written) and with an AbortError when `signal`
 * fires. Resolving does not by itself mean the turn finished: the caller
 * should have seen a `done` or `error` event.
 */
export async function streamTurn(
	id: string,
	body: TurnRequest,
	onEvent: (event: TurnEvent) => void,
	signal?: AbortSignal,
): Promise<void> {
	const response = await send("POST", `/api/playthroughs/${seg(id)}/turns`, {
		body,
		signal,
		accept: "text/event-stream",
	});
	await readTurnEvents(response, onEvent);
}

/**
 * Follows the turn that is already being written. Resolves `false` straight
 * away when the server answers 204 (nothing in flight), otherwise `true` once
 * the stream has closed.
 */
export async function attachTurnStream(
	id: string,
	onEvent: (event: TurnEvent) => void,
	signal?: AbortSignal,
): Promise<boolean> {
	const response = await send("GET", `/api/playthroughs/${seg(id)}/stream`, {
		signal,
		accept: "text/event-stream",
	});
	if (response.status === 204) return false;
	await readTurnEvents(response, onEvent);
	return true;
}
