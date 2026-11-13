import { describe, expect, it } from "vitest";
import { NameIndex, buildCast, firstAppearance, linkBeats } from "../ingest/cast";
import { applyTurn, beatsBefore, buildWindow, normalizePointer, STALL_LIMIT, type PartBeats } from "./state";
import { parseBeatsDone, TurnStreamParser, type ParsedEvent } from "./stream-parser";
import type { Beat } from "./types";

// ----------------------------------------------------------- stream parser
interface ParsedMessage {
	speaker: string;
	text: string;
}

function collect(events: ParsedEvent[]): { messages: ParsedMessage[]; state: string | null } {
	const messages: ParsedMessage[] = [];
	let state: string | null = null;
	let open = false;
	for (const event of events) {
		if (event.type === "start") {
			expect(open, "a message must end before the next starts").toBe(false);
			messages.push({ speaker: event.speaker, text: "" });
			open = true;
		} else if (event.type === "delta") {
			expect(open, "delta outside a message").toBe(true);
			messages[messages.length - 1].text += event.text;
		} else if (event.type === "end") {
			open = false;
		} else {
			state = event.raw;
		}
	}
	expect(open).toBe(false);
	return { messages, state };
}

function parseInChunks(text: string, size: number) {
	const parser = new TurnStreamParser();
	const events: ParsedEvent[] = [];
	for (let i = 0; i < text.length; i += size) events.push(...parser.push(text.slice(i, i + size)));
	events.push(...parser.finish());
	return collect(events);
}

const SAMPLE = [
	"@narrator: The yard falls still at your laughter. The rusted gate swings open.",
	'@Dorothy: "I never thought I should see that gate opened by your own hand."',
	"@Cowardly Lion: *blinking* Well! This is the most astonishing thing I have ever seen.",
	'@state: {"beats_done": ["p8.b2", "p8.b3"]}',
	"",
].join("\n");

describe("TurnStreamParser", () => {
	const expected = [
		{ speaker: "narrator", text: "The yard falls still at your laughter. The rusted gate swings open." },
		{ speaker: "Dorothy", text: '"I never thought I should see that gate opened by your own hand."' },
		{ speaker: "Cowardly Lion", text: "*blinking* Well! This is the most astonishing thing I have ever seen." },
	];

	it("parses speakers, text and state", () => {
		const result = parseInChunks(SAMPLE, SAMPLE.length);
		expect(result.messages).toEqual(expected);
		expect(parseBeatsDone(result.state!)).toEqual(["p8.b2", "p8.b3"]);
	});

	it("gives the same result however the stream is fragmented", () => {
		for (const size of [1, 2, 3, 5, 7, 11, 16, 33, 64]) {
			const result = parseInChunks(SAMPLE, size);
			expect(result.messages, `chunk size ${size}`).toEqual(expected);
			expect(parseBeatsDone(result.state!), `chunk size ${size}`).toEqual(["p8.b2", "p8.b3"]);
		}
	});

	it("streams text before the message is complete", () => {
		const parser = new TurnStreamParser();
		const events = parser.push("@narrator: The wind rises");
		expect(events).toEqual([
			{ type: "start", speaker: "narrator" },
			{ type: "delta", text: "The wind rises" },
		]);
		expect(parser.push(" over the prairie.")).toEqual([{ type: "delta", text: " over the prairie." }]);
	});

	it("keeps paragraph breaks inside a message and trims trailing whitespace", () => {
		const result = parseInChunks("@narrator: First paragraph.  \n\nSecond paragraph.\n\n\n@Toto: Woof!\n", 4);
		expect(result.messages).toEqual([
			{ speaker: "narrator", text: "First paragraph.\n\nSecond paragraph." },
			{ speaker: "Toto", text: "Woof!" },
		]);
	});

	it("treats untagged text as narration", () => {
		const result = parseInChunks("The house lifts into the air.\n@Aunt Em: Dorothy!", 3);
		expect(result.messages).toEqual([
			{ speaker: "narrator", text: "The house lifts into the air." },
			{ speaker: "Aunt Em", text: "Dorothy!" },
		]);
	});

	it("does not mistake an @ inside prose or a long @-line for a tag", () => {
		const long = `@${"x".repeat(80)}: not a tag`;
		const result = parseInChunks(`@narrator: Meet me @ noon: sharp.\n${long}\n@Toto: Woof!`, 5);
		expect(result.messages).toEqual([
			{ speaker: "narrator", text: `Meet me @ noon: sharp.\n${long}` },
			{ speaker: "Toto", text: "Woof!" },
		]);
	});

	it("handles a missing state line and empty input", () => {
		expect(parseInChunks("@narrator: Only this.", 2)).toEqual({ messages: [{ speaker: "narrator", text: "Only this." }], state: null });
		expect(parseInChunks("", 1)).toEqual({ messages: [], state: null });
		expect(parseInChunks("   \n\n", 1)).toEqual({ messages: [], state: null });
	});
});

describe("parseBeatsDone", () => {
	it("extracts ids and tolerates malformed payloads", () => {
		expect(parseBeatsDone('{"beats_done":["p0.b1"]}')).toEqual(["p0.b1"]);
		expect(parseBeatsDone('```json {"beats_done": ["p1.b0", 3, null]} ```')).toEqual(["p1.b0"]);
		expect(parseBeatsDone('{"beats_done": []}')).toEqual([]);
		expect(parseBeatsDone("no json here")).toEqual([]);
		expect(parseBeatsDone('{"beats_done": "p0.b1"}')).toEqual([]);
		expect(parseBeatsDone('{"beats_done": [')).toEqual([]);
	});
});

// ------------------------------------------------------------ plot tracking
const beat = (partIdx: number, n: number, characters: string[]): Beat => ({
	id: `p${partIdx}.b${n}`,
	text: `beat ${partIdx}.${n}`,
	characters,
	location: null,
});

// Part 0 is a preface with no beats; the witch only appears in part 2.
const PARTS: PartBeats[] = [
	{ idx: 0, beats: [] },
	{ idx: 1, beats: [beat(1, 0, ["dorothy"]), beat(1, 1, ["dorothy", "scarecrow"]), beat(1, 2, ["dorothy", "scarecrow"])] },
	{ idx: 2, beats: [beat(2, 0, ["witch"]), beat(2, 1, ["witch", "dorothy"]), beat(2, 2, ["dorothy"])] },
	{ idx: 3, beats: [beat(3, 0, ["dorothy"]), beat(3, 1, ["dorothy"])] },
];
const COUNTS = PARTS.map((part) => part.beats.length);
const LAST = PARTS.length - 1;

describe("normalizePointer", () => {
	it("skips parts without beats and detects the end", () => {
		expect(normalizePointer({ partIdx: 0, beatIdx: 0 }, COUNTS)).toEqual({ partIdx: 1, beatIdx: 0 });
		expect(normalizePointer({ partIdx: 1, beatIdx: 3 }, COUNTS)).toEqual({ partIdx: 2, beatIdx: 0 });
		expect(normalizePointer({ partIdx: 3, beatIdx: 1 }, COUNTS)).toEqual({ partIdx: 3, beatIdx: 1 });
		expect(normalizePointer({ partIdx: 3, beatIdx: 2 }, COUNTS)).toBeNull();
	});

	it("counts completed beats for progress", () => {
		expect(beatsBefore({ partIdx: 1, beatIdx: 0 }, COUNTS)).toBe(0);
		expect(beatsBefore({ partIdx: 2, beatIdx: 1 }, COUNTS)).toBe(4);
		expect(beatsBefore(null, COUNTS)).toBe(8);
	});
});

describe("buildWindow", () => {
	it("offers the next few beats, crossing into the next part", () => {
		const window = buildWindow({ partIdx: 1, beatIdx: 1 }, PARTS, null, { lastPartIdx: LAST });
		expect(window.beats.map((b) => b.id)).toEqual(["p1.b1", "p1.b2", "p2.b0"]);
		expect(window.beats.every((b) => b.onstage)).toBe(true);
		expect(window.reachesEnd).toBe(false);
		expect(window.targetIndex).toBe(0);
	});

	it("extends past beats the player's character is absent from", () => {
		// The Scarecrow is absent after part 1, so the window keeps growing.
		const window = buildWindow({ partIdx: 1, beatIdx: 2 }, PARTS, "scarecrow", { lastPartIdx: LAST });
		expect(window.beats.map((b) => b.id)).toEqual(["p1.b2", "p2.b0", "p2.b1", "p2.b2", "p3.b0", "p3.b1"]);
		expect(window.beats.map((b) => b.onstage)).toEqual([true, false, false, false, false, false]);
		expect(window.reachesEnd).toBe(true);
	});

	it("targets the first beat the player is present for", () => {
		const window = buildWindow({ partIdx: 1, beatIdx: 2 }, PARTS, "witch", { lastPartIdx: LAST });
		expect(window.beats.map((b) => b.id)).toEqual(["p1.b2", "p2.b0", "p2.b1"]);
		expect(window.targetIndex).toBe(1);
	});

	it("flags the end of the book", () => {
		const window = buildWindow({ partIdx: 3, beatIdx: 0 }, PARTS, null, { lastPartIdx: LAST });
		expect(window.beats.map((b) => b.id)).toEqual(["p3.b0", "p3.b1"]);
		expect(window.reachesEnd).toBe(true);
	});

	it("does not claim the end when later parts were not loaded", () => {
		const window = buildWindow({ partIdx: 1, beatIdx: 2 }, PARTS.slice(0, 2), null, { lastPartIdx: LAST });
		expect(window.beats.map((b) => b.id)).toEqual(["p1.b2"]);
		expect(window.reachesEnd).toBe(false);
	});
});

describe("applyTurn", () => {
	const windowAt = (partIdx: number, beatIdx: number, slug: string | null = null) =>
		buildWindow({ partIdx, beatIdx }, PARTS, slug, { lastPartIdx: LAST });

	it("advances past reported beats, in order", () => {
		const outcome = applyTurn({ window: windowAt(1, 0), reportedDone: ["p1.b1"], forced: false, stallTurns: 1, counts: COUNTS });
		expect(outcome.pointer).toEqual({ partIdx: 1, beatIdx: 2 });
		expect(outcome.beatsDone).toEqual(["p1.b0", "p1.b1"]);
		expect(outcome.advanced).toBe(2);
		expect(outcome.stallTurns).toBe(0);
	});

	it("moves into the next part when a part's beats run out", () => {
		const outcome = applyTurn({ window: windowAt(1, 2), reportedDone: ["p1.b2"], forced: false, stallTurns: 0, counts: COUNTS });
		expect(outcome.pointer).toEqual({ partIdx: 2, beatIdx: 0 });
	});

	it("ignores beats outside the window and counts a stalled turn", () => {
		const outcome = applyTurn({ window: windowAt(1, 0), reportedDone: ["p3.b1", "nonsense"], forced: false, stallTurns: 0, counts: COUNTS });
		expect(outcome.pointer).toEqual({ partIdx: 1, beatIdx: 0 });
		expect(outcome.advanced).toBe(0);
		expect(outcome.stallTurns).toBe(1);
	});

	it("advances on a forced turn even if the model reports nothing", () => {
		const outcome = applyTurn({ window: windowAt(1, 0), reportedDone: [], forced: true, stallTurns: STALL_LIMIT, counts: COUNTS });
		expect(outcome.pointer).toEqual({ partIdx: 1, beatIdx: 1 });
		expect(outcome.stallTurns).toBe(0);
	});

	it("on a forced turn skips to the first beat the player is present for", () => {
		const outcome = applyTurn({ window: windowAt(1, 2, "witch"), reportedDone: [], forced: true, stallTurns: STALL_LIMIT, counts: COUNTS });
		expect(outcome.beatsDone).toEqual(["p1.b2", "p2.b0"]);
		expect(outcome.pointer).toEqual({ partIdx: 2, beatIdx: 1 });
	});

	it("never stalls forever: a passive player still reaches the end", () => {
		let pointer = normalizePointer({ partIdx: 0, beatIdx: 0 }, COUNTS);
		let stallTurns = 0;
		let turns = 0;
		while (pointer && turns < 100) {
			const window = buildWindow(pointer, PARTS, null, { lastPartIdx: LAST });
			const forced = stallTurns >= STALL_LIMIT;
			const outcome = applyTurn({ window, reportedDone: [], forced, stallTurns, counts: COUNTS });
			pointer = outcome.pointer;
			stallTurns = outcome.stallTurns;
			turns += 1;
		}
		expect(pointer).toBeNull();
		expect(turns).toBe(8 * (STALL_LIMIT + 1));
	});

	it("completes the story when the last beat is done", () => {
		const outcome = applyTurn({ window: windowAt(3, 0), reportedDone: ["p3.b1"], forced: false, stallTurns: 0, counts: COUNTS });
		expect(outcome.pointer).toBeNull();
	});
});

// ----------------------------------------------------------- cast linking
describe("cast linking", () => {
	const cast = buildCast([
		{ name: "Dorothy Gale", aliases: ["Dorothy", "the little girl"], category: "Protagonist", summary: "A Kansas girl." },
		{ name: "Wicked Witch of the West", aliases: ["the Wicked Witch", "Witch of the West"], category: "antagonist" },
		{ name: "Wicked Witch of the East", aliases: [], category: "Antagonist" },
		{ name: "Tin Woodman", aliases: ["the Woodman", "Tin Man"], category: "Major Supporting" },
		{ name: "", category: "Minor" },
	]);
	const index = new NameIndex(cast);

	it("builds unique slugs and normalises categories", () => {
		expect(cast.map((c) => c.slug)).toEqual(["dorothy-gale", "wicked-witch-of-the-west", "wicked-witch-of-the-east", "tin-woodman"]);
		expect(cast[1].category).toBe("Antagonist");
		expect(cast[0].profile.appearance).toBe("Not described.");
	});

	it("resolves names, aliases and unambiguous partial names", () => {
		expect(index.resolve("Dorothy")).toBe("dorothy-gale");
		expect(index.resolve("The Little Girl")).toBe("dorothy-gale");
		expect(index.resolve("the Tin Woodman")).toBe("tin-woodman");
		expect(index.resolve("Woodman")).toBe("tin-woodman");
		expect(index.resolve("Wicked Witch of the West")).toBe("wicked-witch-of-the-west");
		expect(index.resolve("Toto")).toBeNull();
	});

	it("links beats and finds first appearances", () => {
		const part0 = linkBeats(0, [{ text: "Dorothy is swept away.", characters: ["Dorothy", "Toto"], location: "Kansas" }, { text: "" }], index);
		const part1 = linkBeats(1, [{ text: "She meets the Woodman.", characters: ["Dorothy", "the Tin Woodman"] }], index);
		expect(part0).toEqual([{ id: "p0.b0", text: "Dorothy is swept away.", characters: ["dorothy-gale", "toto"], location: "Kansas" }]);
		expect(part1[0]).toMatchObject({ id: "p1.b0", characters: ["dorothy-gale", "tin-woodman"], location: null });

		expect(firstAppearance("tin-woodman", [part0, part1], [[], []])).toEqual({ partIdx: 1, beatIdx: 0 });
		expect(firstAppearance("wicked-witch-of-the-east", [part0, part1], [[], ["wicked-witch-of-the-east"]])).toEqual({ partIdx: 1, beatIdx: 0 });
		expect(firstAppearance("nobody", [part0, part1], [[], []])).toEqual({ partIdx: 0, beatIdx: 0 });
	});
});
