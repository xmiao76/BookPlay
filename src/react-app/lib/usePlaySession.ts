import { useEffect, useReducer, useRef } from "react";
import type { Message } from "../../shared/types";
import { initialPlayState, loadSession, playReducer, runTurn, type PlayState } from "./playSession";

export interface PlaySession {
	state: PlayState;
	setDraft: (text: string) => void;
	/** Sends what is in the composer as the player's turn. */
	send: () => void;
	/** Resends the turn that failed. */
	retry: () => void;
}

/**
 * Drives one playthrough: loads it, starts the opening scene or re-attaches to
 * a turn in flight, and streams each turn the player sends. Every request is
 * aborted when the component unmounts. Remount (change `key`) to start over.
 */
export function usePlaySession(id: string): PlaySession {
	const [state, dispatch] = useReducer(playReducer, initialPlayState);
	// The signal for the current mount; turns started from event handlers share it.
	const signalRef = useRef<AbortSignal | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		signalRef.current = controller.signal;
		void loadSession(id, dispatch, controller.signal);
		return () => controller.abort();
	}, [id]);

	function setDraft(text: string) {
		dispatch({ type: "draft", text });
	}

	function send() {
		const signal = signalRef.current;
		const content = state.draft.trim();
		const playthrough = state.playthrough;
		if (!signal || signal.aborted || !playthrough || content === "") return;
		// No new turn while one is running, after the story has ended, or
		// before the opening scene exists.
		if (state.generating || playthrough.status !== "active" || state.messages.length === 0) {
			return;
		}

		const now = Date.now();
		const previous = state.messages[state.messages.length - 1];
		const message: Message = {
			id: `local-${now}`,
			turn: previous.turn + 1,
			seq: 0,
			role: "user",
			speakerId: "player",
			speakerName: playthrough.playerName,
			content,
			createdAt: now,
		};
		dispatch({ type: "send", message });
		void runTurn(id, { content }, state.messages.length, dispatch, signal);
	}

	function retry() {
		const signal = signalRef.current;
		const request = state.failure?.retry;
		if (!signal || signal.aborted || !request || state.generating) return;
		dispatch({ type: "turn_begin" });
		void runTurn(id, request, state.messages.length, dispatch, signal);
	}

	return { state, setDraft, send, retry };
}
