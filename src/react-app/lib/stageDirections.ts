/**
 * Splits a story message into runs for display. Text between *asterisks* is
 * italic; in a speech bubble an italic run is usually a stage direction
 * ("*without turning from her dishpan*") and reads best on a line of its own,
 * apart from the words the character says. A short italic run inside a
 * sentence ("I *never* said that") is stress and stays where it is.
 */
export interface TextRun {
	kind: "upright" | "emphasis" | "direction";
	text: string;
}

const UPPERCASE = /\p{Lu}/u;
const LETTER = /\p{L}/u;
/** A sentence is still running if the line so far ends in one of these. */
const MID_SENTENCE = /[\p{L}\p{N},，、]/u;
const CLOSING_PUNCTUATION = /[,.!?;:，。！？；：]/;

/** Last visible character before the run, on the same line. */
function lastOnLine(text: string): string {
	return text.slice(text.lastIndexOf("\n") + 1).trimEnd().slice(-1);
}

/** First visible character after the run, on the same line. */
function firstOnLine(text: string): string {
	const end = text.indexOf("\n");
	return (end === -1 ? text : text.slice(0, end)).trimStart().charAt(0);
}

function continuesSentence(next: string): boolean {
	return (LETTER.test(next) && !UPPERCASE.test(next)) || CLOSING_PUNCTUATION.test(next);
}

function isDirection(run: string, before: string, after: string): boolean {
	const body = run.trim();
	if (body === "") return false;
	const words = body.split(/\s+/).length;
	// Stress is a word or two; anything longer is someone doing something.
	if (words > 3 || body.length > 24) return true;

	const prev = lastOnLine(before);
	const next = firstOnLine(after);
	if (prev === "") {
		// Opens the line: "*sighs* Fine." is a direction, "*Never* say that" is stress.
		return !(words === 1 && UPPERCASE.test(body.charAt(0)) && continuesSentence(next));
	}
	// Inside a sentence that carries on (or ends) around it, it is stress.
	return !(MID_SENTENCE.test(prev) && (next === "" || continuesSentence(next)));
}

export function splitRuns(text: string, separateDirections: boolean): TextRun[] {
	const parts = text.split("*");
	const direction = parts.map(
		(part, index) =>
			separateDirections &&
			index % 2 === 1 &&
			isDirection(part, parts[index - 1] ?? "", parts[index + 1] ?? ""),
	);

	const runs: TextRun[] = [];
	parts.forEach((part, index) => {
		if (index % 2 === 1) {
			if (direction[index]) runs.push({ kind: "direction", text: part.trim() });
			else if (part !== "") runs.push({ kind: "emphasis", text: part });
			return;
		}
		// A direction already breaks the line, so white space that touched it
		// would only add a blank one.
		let upright = part;
		if (direction[index - 1]) upright = upright.trimStart();
		if (direction[index + 1]) upright = upright.trimEnd();
		if (upright !== "") runs.push({ kind: "upright", text: upright });
	});
	return runs;
}
