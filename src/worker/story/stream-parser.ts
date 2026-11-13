/**
 * Incremental parser for the play engine's line-tagged output:
 *
 *   @narrator: The yard falls still...
 *   @Dorothy: "Oh, you mustn't go off alone!"
 *   @state: {"beats_done":["p3.b4"]}
 *
 * Text arrives in arbitrary fragments. The parser emits a `start` when a new
 * speaker tag is recognised, `delta`s for that message's text as soon as it is
 * safe to show, and `end` when the message is over. The `@state` line is
 * collected silently and emitted once as `state`.
 *
 * Tolerances: text before any tag becomes a narrator message; lines that merely
 * begin with "@" are treated as text; trailing whitespace is trimmed.
 */

export type ParsedEvent =
	| { type: "start"; speaker: string }
	| { type: "delta"; text: string }
	| { type: "end" }
	| { type: "state"; raw: string };

/** A tag is "@", a name of up to 60 characters without line breaks, then ":". */
const MAX_TAG_LENGTH = 62;

export class TurnStreamParser {
	/** Unconsumed input. When `atLineStart`, it begins at the start of a line. */
	private pending = "";
	private atLineStart = true;
	private mode: "none" | "message" | "state" = "none";
	/** Whitespace seen inside a message that is only emitted if more text follows. */
	private heldWhitespace = "";
	private messageHasText = false;
	private stateRaw = "";
	private stateSeen = false;

	push(chunk: string): ParsedEvent[] {
		this.pending += chunk;
		return this.drain(false);
	}

	/** Call once the stream has ended. */
	finish(): ParsedEvent[] {
		const events = this.drain(true);
		this.closeCurrent(events);
		return events;
	}

	private drain(final: boolean): ParsedEvent[] {
		const events: ParsedEvent[] = [];
		for (;;) {
			if (this.pending.length === 0) break;
			if (this.atLineStart) {
				if (!this.readLineStart(events, final)) break;
			} else {
				this.readText(events);
			}
		}
		return events;
	}

	/** Decides whether the line starts with a tag. Returns false to wait for more input. */
	private readLineStart(events: ParsedEvent[], final: boolean): boolean {
		const leading = /^[ \t]*/.exec(this.pending)![0].length;
		const rest = this.pending.slice(leading);

		if (rest.length === 0) {
			if (!final) return false;
			this.pending = "";
			return true;
		}
		if (rest[0] === "\n") {
			// Blank line: keep it as a paragraph break inside a message.
			this.pending = rest.slice(1);
			if (this.mode === "message" && this.messageHasText) this.heldWhitespace += "\n";
			return true;
		}
		if (rest[0] !== "@") {
			this.atLineStart = false;
			this.pending = rest;
			return true;
		}

		const newline = rest.indexOf("\n");
		const colon = rest.indexOf(":");
		const colonUsable = colon !== -1 && colon <= MAX_TAG_LENGTH && (newline === -1 || colon < newline);
		if (colonUsable) {
			const name = rest.slice(1, colon).trim();
			if (name.length > 0) {
				this.beginTagged(name, events);
				this.pending = rest.slice(colon + 1).replace(/^[ \t]+/, "");
				this.atLineStart = false;
				return true;
			}
		}
		const undecided = !final && colon === -1 && newline === -1 && rest.length < MAX_TAG_LENGTH;
		if (undecided) return false;

		// Starts with "@" but is not a tag: ordinary text.
		this.atLineStart = false;
		this.pending = rest;
		return true;
	}

	private beginTagged(name: string, events: ParsedEvent[]): void {
		this.closeCurrent(events);
		if (name.toLowerCase() === "state") {
			this.mode = "state";
			this.stateSeen = true;
			return;
		}
		this.mode = "message";
		this.messageHasText = false;
		this.heldWhitespace = "";
		events.push({ type: "start", speaker: name });
	}

	/** Consumes text up to and including the next line break. */
	private readText(events: ParsedEvent[]): void {
		const newline = this.pending.indexOf("\n");
		const segment = newline === -1 ? this.pending : this.pending.slice(0, newline);
		this.pending = newline === -1 ? "" : this.pending.slice(newline + 1);

		if (this.mode === "state") {
			this.stateRaw += segment;
		} else if (segment.length > 0) {
			if (this.mode === "none") {
				if (segment.trim().length > 0) {
					// Text before any tag: treat it as narration.
					this.mode = "message";
					this.messageHasText = false;
					this.heldWhitespace = "";
					events.push({ type: "start", speaker: "narrator" });
					this.emitText(segment, events);
				}
			} else {
				this.emitText(segment, events);
			}
		}

		if (newline !== -1) {
			this.atLineStart = true;
			// Spaces before a line break are never worth keeping.
			if (this.mode === "message" && this.messageHasText) {
				this.heldWhitespace = `${this.heldWhitespace.replace(/[ \t]+$/, "")}\n`;
			}
		}
	}

	private emitText(segment: string, events: ParsedEvent[]): void {
		const trailing = /[ \t]*$/.exec(segment)![0];
		let body = trailing.length > 0 ? segment.slice(0, -trailing.length) : segment;
		if (!this.messageHasText) body = body.replace(/^\s+/, "");
		if (body.length > 0) {
			const prefix = this.messageHasText ? this.heldWhitespace : "";
			events.push({ type: "delta", text: prefix + body });
			this.messageHasText = true;
			this.heldWhitespace = trailing;
		} else if (this.messageHasText) {
			this.heldWhitespace += segment;
		}
	}

	private closeCurrent(events: ParsedEvent[]): void {
		if (this.mode === "message") events.push({ type: "end" });
		if (this.mode === "state" && this.stateSeen) {
			events.push({ type: "state", raw: this.stateRaw.trim() });
			this.stateRaw = "";
			this.stateSeen = false;
		}
		this.mode = "none";
		this.heldWhitespace = "";
		this.messageHasText = false;
	}
}

/** Reads the beat ids out of a `@state` payload. Tolerates junk around the JSON. */
export function parseBeatsDone(raw: string): string[] {
	const start = raw.indexOf("{");
	const end = raw.lastIndexOf("}");
	if (start === -1 || end <= start) return [];
	try {
		const value = JSON.parse(raw.slice(start, end + 1)) as { beats_done?: unknown };
		return Array.isArray(value.beats_done) ? value.beats_done.filter((id): id is string => typeof id === "string") : [];
	} catch {
		return [];
	}
}
