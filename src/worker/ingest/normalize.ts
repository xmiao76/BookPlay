/**
 * Turns a raw uploaded text file into clean paragraphs.
 *
 * Handles Project Gutenberg wrappers (licence header/footer, table of contents,
 * illustration markers) and hard-wrapped lines, and works for plain text that
 * has none of those.
 */

export interface Paragraph {
	/** The paragraph as flowing text (hard wraps joined; verse keeps its line breaks). */
	text: string;
	/** The original lines, trimmed. Used for heading detection. */
	lines: string[];
}

export interface NormalizedBook {
	/** Title from a Project Gutenberg header, when present. */
	title: string | null;
	author: string | null;
	/** "en", "zh", "ja", "ko", or a lowercase language name from the file header. */
	language: string;
	paragraphs: Paragraph[];
	wordCount: number;
}

const GUTENBERG_START = /^\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK.*$/im;
const GUTENBERG_END = /^\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK.*$/im;

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const CJK_GLOBAL = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

export function normalizeBook(raw: string): NormalizedBook {
	// Drop a byte-order mark, then normalise line endings.
	let text = (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).replace(/\r\n?/g, "\n");

	let title: string | null = null;
	let author: string | null = null;
	let headerLanguage: string | null = null;

	const start = GUTENBERG_START.exec(text);
	if (start) {
		const header = text.slice(0, start.index);
		title = matchHeaderField(header, "Title");
		author = matchHeaderField(header, "Author");
		headerLanguage = matchHeaderField(header, "Language");
		text = text.slice(start.index + start[0].length);
	}
	const end = GUTENBERG_END.exec(text);
	if (end) text = text.slice(0, end.index);

	// [Illustration] and [Illustration: caption spanning lines]
	text = text.replace(/\[Illustration(?::[^\]]*)?\]/gi, "");
	text = stripTableOfContents(text);

	const paragraphs = toParagraphs(text);
	const language = detectLanguage(paragraphs, headerLanguage);
	const wordCount = paragraphs.reduce((sum, p) => sum + countWords(p.text), 0);

	return { title, author, language, paragraphs, wordCount };
}

function matchHeaderField(header: string, field: string): string | null {
	const match = new RegExp(`^${field}:\\s*(.+)$`, "im").exec(header);
	return match ? match[1].trim() : null;
}

/**
 * Removes a "Contents" list: the heading plus the run of short lines after it,
 * up to the first gap of two or more blank lines. Left alone if it does not look
 * like a list (long lines, or it runs on too far).
 */
function stripTableOfContents(text: string): string {
	const lines = text.split("\n");
	const headingIdx = lines.findIndex((line, i) => i < 400 && /^\s*(table of\s+)?contents\.?\s*$/i.test(line));
	if (headingIdx === -1) return text;

	let i = headingIdx + 1;
	while (i < lines.length && lines[i].trim() === "") i++;

	let blankRun = 0;
	let consumed = 0;
	let endIdx = -1;
	for (; i < lines.length; i++) {
		const line = lines[i].trim();
		if (line === "") {
			blankRun++;
			if (blankRun >= 2) {
				endIdx = i;
				break;
			}
			continue;
		}
		blankRun = 0;
		consumed++;
		if (line.length > 90 || consumed > 400) return text;
	}
	if (endIdx === -1 || consumed === 0) return text;
	return [...lines.slice(0, headingIdx), ...lines.slice(endIdx)].join("\n");
}

function toParagraphs(text: string): Paragraph[] {
	const paragraphs: Paragraph[] = [];
	for (const block of text.split(/\n[ \t]*\n+/)) {
		const lines = block
			.split("\n")
			.map((line) => line.replace(/\s+/g, " ").trim())
			.filter(Boolean);
		if (lines.length === 0) continue;
		paragraphs.push({ lines, text: joinLines(lines) });
	}
	return paragraphs;
}

/** Joins hard-wrapped prose into one line; keeps line breaks for verse (all lines short). */
function joinLines(lines: string[]): string {
	if (lines.length === 1) return lines[0];
	const longest = Math.max(...lines.map((line) => line.length));
	const cjk = CJK.test(lines[0]);
	if (!cjk && longest < 50) return lines.join("\n");
	return lines.join(cjk ? "" : " ");
}

function detectLanguage(paragraphs: Paragraph[], headerLanguage: string | null): string {
	const sample = paragraphs
		.slice(0, 200)
		.map((p) => p.text)
		.join(" ")
		.slice(0, 20000);
	const cjkCount = (sample.match(CJK_GLOBAL) ?? []).length;
	if (sample.length > 0 && cjkCount / sample.length > 0.2) {
		if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(sample)) return "ja";
		if (/\p{Script=Hangul}/u.test(sample)) return "ko";
		return "zh";
	}
	if (headerLanguage) {
		const lower = headerLanguage.toLowerCase();
		return lower === "english" ? "en" : lower;
	}
	return "en";
}

/**
 * Length of a text in "words". CJK text has no spaces, so its characters are
 * counted and scaled (about 1.6 characters carry what one English word does).
 */
export function countWords(text: string): number {
	const cjkChars = (text.match(CJK_GLOBAL) ?? []).length;
	const rest = text.replace(CJK_GLOBAL, " ");
	const latinWords = (rest.match(/[^\s]+/g) ?? []).length;
	return latinWords + Math.round(cjkChars / 1.6);
}
