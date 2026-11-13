import type { TurnEvent } from "../../shared/types";

/**
 * Incremental parser for a `text/event-stream` body.
 *
 * Feed it decoded text in whatever chunks the network delivers; it buffers
 * until a blank line closes a frame, then hands over that frame's `data:`
 * payload. A frame (or even its terminating blank line) may straddle chunks.
 */
export function createSseParser(onData: (data: string) => void) {
	let buffer = "";

	const emit = (frame: string) => {
		const data: string[] = [];
		for (const line of frame.split(/\r?\n/)) {
			// Comment lines (":keep-alive") and other fields (event:, id:) are ignored.
			if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
		}
		if (data.length > 0) onData(data.join("\n"));
	};

	return {
		push(chunk: string): void {
			buffer += chunk;
			for (;;) {
				const boundary = /\r?\n\r?\n/.exec(buffer);
				if (!boundary) break;
				const frame = buffer.slice(0, boundary.index);
				buffer = buffer.slice(boundary.index + boundary[0].length);
				emit(frame);
			}
		},
		/** Call once the stream has ended: a last frame may lack its blank line. */
		flush(): void {
			const rest = buffer;
			buffer = "";
			if (rest.trim() !== "") emit(rest);
		},
	};
}

function toTurnEvent(data: string): TurnEvent | null {
	try {
		const parsed: unknown = JSON.parse(data);
		if (
			typeof parsed === "object" &&
			parsed !== null &&
			typeof (parsed as { type?: unknown }).type === "string"
		) {
			return parsed as TurnEvent;
		}
	} catch {
		// A malformed frame is dropped rather than ending the whole turn.
	}
	return null;
}

/**
 * Reads a streaming response to its end, calling `onEvent` for each TurnEvent.
 * Rejects with an AbortError if the request's signal is aborted mid-read.
 */
export async function readTurnEvents(
	response: Response,
	onEvent: (event: TurnEvent) => void,
): Promise<void> {
	if (!response.body) return;
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	const parser = createSseParser((data) => {
		const event = toTurnEvent(data);
		if (event) onEvent(event);
	});

	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			parser.push(decoder.decode(value, { stream: true }));
		}
		parser.push(decoder.decode());
		parser.flush();
	} finally {
		reader.cancel().catch(() => undefined);
	}
}
