/*
 * The play screen's state machine, kept free of React so it can be read (and
 * tested) on its own:
 *
 *   - `playReducer` folds server data and turn events into what is on screen;
 *   - `loadSession`, `runTurn` and friends talk to the API and dispatch into it.
 *
 * A turn reaches us one of two ways: we POST it ourselves (`runTurn`), or one
 * is already being written and we follow it (`attach`). Whenever a stream ends
 * without a `done`/`error` event we ask the server where things stand instead
 * of guessing.
 */
import type {
	BookSummary,
	Message,
	MessageRole,
	PlaythroughDetail,
	PlaythroughSummary,
	TurnEvent,
	TurnRequest,
} from "../../shared/types";
import { api, attachTurnStream, streamTurn, toApiError, type ApiRequestError } from "./api";

/** An assistant message that is still arriving. */
export interface StreamedMessage {
	index: number;
	speakerId: string;
	speakerName: string;
	content: string;
}

/** A turn that did not complete. `retry` is what "Try again" resends, if anything. */
export interface TurnFailure {
	message: string;
	retry: TurnRequest | null;
}

export interface PlayState {
	/** Fixed at initial load, even if a stream reconnects. */
	serverTime: number;
	phase: "loading" | "ready" | "failed";
	loadError: ApiRequestError | null;
	playthrough: PlaythroughSummary | null;
	book: BookSummary | null;
	/** Messages the server has saved. */
	messages: Message[];
	/** The player's message for the turn in flight (optimistic until the server echoes it). */
	pendingUser: Message | null;
	/** Narrator/character messages of the turn in flight. */
	streamed: StreamedMessage[];
	/** A turn is being written; the composer is locked. */
	generating: boolean;
	failure: TurnFailure | null;
	/** What is typed in the composer. */
	draft: string;
}

export const initialPlayState: PlayState = {
	serverTime: 0,
	phase: "loading",
	loadError: null,
	playthrough: null,
	book: null,
	messages: [],
	pendingUser: null,
	streamed: [],
	generating: false,
	failure: null,
	draft: "",
};

export type PlayAction =
	| { type: "loaded"; detail: PlaythroughDetail }
	| { type: "load_failed"; error: ApiRequestError }
	/** Fresh truth from the server replaces everything in flight. */
	| { type: "synced"; detail: PlaythroughDetail; failure: TurnFailure | null }
	| { type: "draft"; text: string }
	/** The player sent `message`: show it at once and lock the composer. */
	| { type: "send"; message: Message }
	/** A turn starts without a new player message (the opening scene, or a retry). */
	| { type: "turn_begin" }
	| { type: "turn_event"; event: TurnEvent; request: TurnRequest | null }
	| { type: "turn_failed"; failure: TurnFailure }
	/** Our POST was refused with 409: another turn is being written. */
	| { type: "turn_conflict"; request: TurnRequest };

function applyDetail(state: PlayState, detail: PlaythroughDetail): PlayState {
	return {
		...state,
		serverTime: state.serverTime || detail.serverTime,
		phase: "ready",
		loadError: null,
		playthrough: detail.playthrough,
		book: detail.book,
		messages: detail.messages,
		pendingUser: null,
		streamed: [],
		generating: detail.generating,
	};
}

function applyTurnEvent(
	state: PlayState,
	event: TurnEvent,
	request: TurnRequest | null,
): PlayState {
	switch (event.type) {
		case "turn_start":
		case "message_end":
			return state;

		case "user_message":
			return { ...state, pendingUser: event.message };

		case "message_start": {
			const streamed = state.streamed
				.filter((message) => message.index !== event.index)
				.concat({
					index: event.index,
					speakerId: event.speakerId,
					speakerName: event.speakerName,
					content: "",
				})
				.sort((a, b) => a.index - b.index);
			return { ...state, streamed };
		}

		case "delta": {
			// A delta for a message we never saw start (joined mid-stream) is
			// shown as narration rather than dropped.
			const known = state.streamed.some((message) => message.index === event.index);
			const streamed = known
				? state.streamed.map((message) =>
						message.index === event.index
							? { ...message, content: message.content + event.text }
							: message,
					)
				: [
						...state.streamed,
						{
							index: event.index,
							speakerId: "narrator",
							speakerName: "Narrator",
							content: event.text,
						},
					];
			return { ...state, streamed };
		}

		case "done": {
			const finalIds = new Set(event.messages.map((message) => message.id));
			const messages = state.messages.filter((message) => !finalIds.has(message.id));
			const player = state.pendingUser;
			if (player && !finalIds.has(player.id) && !messages.some((m) => m.id === player.id)) {
				messages.push(player);
			}
			messages.push(...event.messages);
			return {
				...state,
				messages,
				pendingUser: null,
				streamed: [],
				generating: false,
				failure: null,
				playthrough: event.playthrough,
			};
		}

		case "error":
			// The half-written reply is discarded; the player's message stays on
			// screen so "Try again" visibly resends it.
			return {
				...state,
				streamed: [],
				generating: false,
				failure: { message: event.message, retry: request },
			};

		default:
			return state;
	}
}

export function playReducer(state: PlayState, action: PlayAction): PlayState {
	switch (action.type) {
		case "loaded":
			return applyDetail(state, action.detail);

		case "load_failed":
			return { ...state, phase: "failed", loadError: action.error };

		case "synced":
			return { ...applyDetail(state, action.detail), failure: action.failure };

		case "draft":
			return { ...state, draft: action.text };

		case "send":
			return {
				...state,
				pendingUser: action.message,
				streamed: [],
				generating: true,
				failure: null,
				draft: "",
			};

		case "turn_begin":
			return { ...state, streamed: [], generating: true, failure: null };

		case "turn_event":
			return applyTurnEvent(state, action.event, action.request);

		case "turn_failed":
			return { ...state, streamed: [], generating: false, failure: action.failure };

		case "turn_conflict":
			// Our message was not accepted. Hand the text back to the composer
			// (unless the player has typed something new) and follow the other turn.
			return {
				...state,
				pendingUser: null,
				streamed: [],
				generating: true,
				failure: null,
				draft: state.draft === "" ? (action.request.content ?? "") : state.draft,
			};

		default:
			return state;
	}
}

// ---------------------------------------------------------------- rendering

export type ChatItemKind = "narrator" | "character" | "player";

export interface ChatItem {
	key: string;
	kind: ChatItemKind;
	speakerName: string;
	content: string;
	/** A player message whose turn failed and has not been resent. */
	unsent: boolean;
}

function kindOf(role: MessageRole, speakerId: string): ChatItemKind {
	if (role === "user" || speakerId === "player") return "player";
	return speakerId === "narrator" ? "narrator" : "character";
}

/** Saved messages, then the player's message in flight, then what is streaming. */
export function toChatItems(
	messages: Message[],
	pendingUser: Message | null,
	streamed: StreamedMessage[],
	failed: boolean,
): ChatItem[] {
	const items: ChatItem[] = messages.map((message) => ({
		key: message.id,
		kind: kindOf(message.role, message.speakerId),
		speakerName: message.speakerName,
		content: message.content,
		unsent: false,
	}));
	if (pendingUser && !messages.some((message) => message.id === pendingUser.id)) {
		items.push({
			key: "pending-user",
			kind: "player",
			speakerName: pendingUser.speakerName,
			content: pendingUser.content,
			unsent: failed,
		});
	}
	for (const message of streamed) {
		items.push({
			key: `stream-${message.index}`,
			kind: kindOf("assistant", message.speakerId),
			speakerName: message.speakerName,
			content: message.content,
			unsent: false,
		});
	}
	return items;
}

// ------------------------------------------------------------------- driver

type Dispatch = (action: PlayAction) => void;

/** How many times we re-attach when the server keeps saying "still generating". */
const MAX_ATTACH_ATTEMPTS = 5;
const REATTACH_DELAY_MS = 1000;

const OPENING: TurnRequest = { opening: true };

function delay(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				resolve();
			},
			{ once: true },
		);
	});
}

function needsOpening(detail: PlaythroughDetail): boolean {
	return detail.messages.length === 0 && detail.playthrough.status === "active";
}

/** First load: fetch the playthrough, then resume or begin whatever turn it needs. */
export async function loadSession(
	id: string,
	dispatch: Dispatch,
	signal: AbortSignal,
): Promise<void> {
	let detail: PlaythroughDetail;
	try {
		detail = await api.getPlaythrough(id, signal);
	} catch (err) {
		if (!signal.aborted) dispatch({ type: "load_failed", error: toApiError(err) });
		return;
	}
	if (signal.aborted) return;

	dispatch({ type: "loaded", detail });
	if (detail.generating) {
		await attach(id, dispatch, signal, 1);
	} else if (needsOpening(detail)) {
		dispatch({ type: "turn_begin" });
		await runTurn(id, OPENING, 0, dispatch, signal);
	}
}

/**
 * POSTs a turn and streams it into the reducer.
 *
 * `savedBefore` is how many saved messages the playthrough had when the turn
 * started; if the stream is cut off, it tells us whether the server kept the
 * turn anyway.
 */
export async function runTurn(
	id: string,
	request: TurnRequest,
	savedBefore: number,
	dispatch: Dispatch,
	signal: AbortSignal,
): Promise<void> {
	const turn = { settled: false };
	try {
		await streamTurn(
			id,
			request,
			(event) => {
				if (event.type === "done" || event.type === "error") turn.settled = true;
				dispatch({ type: "turn_event", event, request });
			},
			signal,
		);
	} catch (err) {
		if (signal.aborted || turn.settled) return;
		const error = toApiError(err);
		if (error.status === 409) {
			dispatch({ type: "turn_conflict", request });
			await attach(id, dispatch, signal, 1);
			return;
		}
		if (error.status > 0) {
			// The server answered and refused the turn.
			dispatch({ type: "turn_failed", failure: { message: error.message, retry: request } });
			return;
		}
		// Otherwise the connection failed: fall through and ask the server.
	}
	if (signal.aborted || turn.settled) return;
	await recover(id, request, savedBefore, dispatch, signal);
}

/** Our own stream ended without a verdict. Find out what the server did with the turn. */
async function recover(
	id: string,
	request: TurnRequest,
	savedBefore: number,
	dispatch: Dispatch,
	signal: AbortSignal,
): Promise<void> {
	const interrupted: TurnFailure = {
		message: "The connection dropped before the reply arrived.",
		retry: request,
	};
	let detail: PlaythroughDetail;
	try {
		detail = await api.getPlaythrough(id, signal);
	} catch {
		if (!signal.aborted) dispatch({ type: "turn_failed", failure: interrupted });
		return;
	}
	if (signal.aborted) return;

	if (detail.generating) {
		// Still being written server-side: pick the stream back up.
		dispatch({ type: "synced", detail, failure: null });
		await attach(id, dispatch, signal, 1);
	} else if (detail.messages.length > savedBefore) {
		// The turn was saved; show the saved version.
		dispatch({ type: "synced", detail, failure: null });
	} else {
		dispatch({ type: "turn_failed", failure: interrupted });
	}
}

/** Follows the turn already in flight, then syncs with the server's saved state. */
async function attach(
	id: string,
	dispatch: Dispatch,
	signal: AbortSignal,
	attempt: number,
): Promise<void> {
	const outcome: { failure: TurnFailure | null } = { failure: null };
	try {
		await attachTurnStream(
			id,
			(event) => {
				if (event.type === "error") outcome.failure = { message: event.message, retry: null };
				dispatch({ type: "turn_event", event, request: null });
			},
			signal,
		);
	} catch {
		// A 204, a dropped connection and a clean finish all end the same way:
		// the saved playthrough is the source of truth.
	}
	if (signal.aborted) return;
	await resync(id, dispatch, signal, attempt, outcome.failure);
}

async function resync(
	id: string,
	dispatch: Dispatch,
	signal: AbortSignal,
	attempt: number,
	failure: TurnFailure | null,
): Promise<void> {
	let detail: PlaythroughDetail;
	try {
		detail = await api.getPlaythrough(id, signal);
	} catch (err) {
		if (!signal.aborted) {
			dispatch({
				type: "turn_failed",
				failure: failure ?? { message: toApiError(err).message, retry: null },
			});
		}
		return;
	}
	if (signal.aborted) return;

	if (!detail.generating) {
		// We do not know what an attached turn was asked, so the only thing we
		// can safely offer to resend is the opening scene.
		const retry = needsOpening(detail) ? OPENING : null;
		const fallback: TurnFailure | null = retry
			? { message: "The opening scene didn't arrive.", retry }
			: null;
		dispatch({
			type: "synced",
			detail,
			failure: failure ? { message: failure.message, retry } : fallback,
		});
		return;
	}

	if (attempt >= MAX_ATTACH_ATTEMPTS) {
		dispatch({
			type: "synced",
			detail: { ...detail, generating: false },
			failure: {
				message: "The story is still being written. Give it a moment, then reload the page.",
				retry: null,
			},
		});
		return;
	}

	dispatch({ type: "synced", detail, failure: null });
	await delay(REATTACH_DELAY_MS, signal);
	if (signal.aborted) return;
	await attach(id, dispatch, signal, attempt + 1);
}
