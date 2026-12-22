/**
 * Cuts a book into "parts" of roughly 2,800 words for the story engine.
 *
 * Parts follow chapter boundaries where possible: small chapters are packed
 * together, oversized chapters are divided at paragraph breaks.
 */
import { countWords, type Paragraph } from "./normalize";

export interface BookPart {
	idx: number;
	title: string | null;
	text: string;
	wordCount: number;
}

export interface SplitOptions {
	/** Preferred size of a part, in words. */
	target?: number;
	/** A part is never packed beyond this. */
	max?: number;
}

interface Chapter {
	title: string | null;
	paragraphs: string[];
	words: number;
}

const NUMBER_WORD =
	"one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last";
const HEADING_PATTERNS: RegExp[] = [
	new RegExp(
		`^(chapter|book|part|canto|act|scene|stave|letter|volume|section)\\s+([ivxlcdm]+|\\d+|${NUMBER_WORD})\\b[.:]?`,
		"i",
	),
	/^[IVXLCDM]{1,7}\.?$/,
	/^\d{1,3}\.?$/,
	/^(prologue|epilogue|introduction|preface|foreword|afterword|conclusion)\.?$/i,
	/^第\s*[一二三四五六七八九十百千零〇两\d]+\s*[章回节節卷部篇集]/,
];

/** True when a line is a chapter-style heading ("Chapter IV", "II.", "第三章"). */
export function isHeadingLine(line: string): boolean {
	const trimmed = line.trim();
	if (trimmed.length === 0 || trimmed.length > 80) return false;
	return HEADING_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/** A short line with no sentence punctuation, e.g. a chapter's name under its number. */
function looksLikeTitle(paragraph: Paragraph): boolean {
	if (paragraph.lines.length !== 1) return false;
	const line = paragraph.lines[0];
	return line.length <= 70 && !/[.!?。！？”"]$/.test(line) && !isHeadingLine(line);
}

function toChapters(paragraphs: Paragraph[]): Chapter[] {
	const chapters: Chapter[] = [];
	let current: Chapter = { title: null, paragraphs: [], words: 0 };

	for (let i = 0; i < paragraphs.length; i++) {
		const paragraph = paragraphs[i];
		if (isHeadingLine(paragraph.lines[0]) && paragraph.lines.length <= 3) {
			if (current.paragraphs.length > 0 || current.title) chapters.push(current);
			const titleParts = [...paragraph.lines];
			// "CHAPTER I" followed by its name as a separate short paragraph.
			if (titleParts.length === 1 && i + 2 < paragraphs.length && looksLikeTitle(paragraphs[i + 1])) {
				titleParts.push(paragraphs[i + 1].lines[0]);
				i++;
			}
			current = { title: titleParts.join(" — "), paragraphs: [], words: 0 };
			continue;
		}
		current.paragraphs.push(paragraph.text);
		current.words += countWords(paragraph.text);
	}
	if (current.paragraphs.length > 0) chapters.push(current);
	return chapters;
}

/** Divides paragraphs into `pieces` runs of similar length. */
function divideEvenly(paragraphs: string[], totalWords: number, pieces: number): string[][] {
	const perPiece = totalWords / pieces;
	const result: string[][] = [];
	let run: string[] = [];
	let runWords = 0;
	for (const paragraph of paragraphs) {
		const words = countWords(paragraph);
		if (run.length > 0 && runWords + words / 2 > perPiece && result.length < pieces - 1) {
			result.push(run);
			run = [];
			runWords = 0;
		}
		run.push(paragraph);
		runWords += words;
	}
	if (run.length > 0) result.push(run);
	return result;
}

/** Breaks a single enormous paragraph at sentence ends. */
function splitHugeParagraph(text: string, max: number): string[] {
	if (countWords(text) <= max) return [text];
	const sentences = text.match(/[^.!?。！？]+[.!?。！？]+["”’)]*\s*|[^.!?。！？]+$/g) ?? [text];
	const pieces: string[] = [];
	let run = "";
	for (const sentence of sentences) {
		if (run && countWords(run + sentence) > max) {
			pieces.push(run.trim());
			run = "";
		}
		run += sentence;
	}
	if (run.trim()) pieces.push(run.trim());
	return pieces;
}

export function splitIntoParts(paragraphs: Paragraph[], options: SplitOptions = {}): BookPart[] {
	const target = options.target ?? 2800;
	const max = options.max ?? Math.round(target * 1.35);

	let chapters = toChapters(paragraphs);

	// Title pages and dedications before the first chapter carry no story.
	if (chapters.length > 1 && chapters[0].title === null && chapters[0].words < 300) {
		chapters = chapters.slice(1);
	}

	// Units: whole chapters, or slices of chapters that are too big for one part.
	const units: Chapter[] = [];
	for (const chapter of chapters) {
		const paras = chapter.paragraphs.flatMap((p) => splitHugeParagraph(p, max));
		if (chapter.words <= max) {
			units.push({ ...chapter, paragraphs: paras });
			continue;
		}
		const pieces = Math.ceil(chapter.words / target);
		divideEvenly(paras, chapter.words, pieces).forEach((slice, n) => {
			units.push({
				title: chapter.title ? (n === 0 ? chapter.title : `${chapter.title} (cont.)`) : null,
				paragraphs: slice,
				words: slice.reduce((sum, p) => sum + countWords(p), 0),
			});
		});
	}

	// Pack consecutive units into parts.
	const parts: BookPart[] = [];
	let bucket: Chapter[] = [];
	let bucketWords = 0;
	const flush = () => {
		if (bucket.length === 0) return;
		const titles = bucket.map((unit) => unit.title).filter((t): t is string => !!t && !t.endsWith("(cont.)"));
		const first = bucket[0].title;
		const title =
			titles.length > 1 ? `${titles[0]} … ${titles[titles.length - 1]}` : (titles[0] ?? first ?? null);
		const text = bucket
			.map((unit) => {
				const heading = unit.title && !unit.title.endsWith("(cont.)") ? `## ${unit.title}\n\n` : "";
				return heading + unit.paragraphs.join("\n\n");
			})
			.join("\n\n");
		parts.push({ idx: parts.length, title, text, wordCount: bucketWords });
		bucket = [];
		bucketWords = 0;
	};

	for (const unit of units) {
		if (unit.words === 0) continue;
		if (bucket.length > 0 && bucketWords + unit.words > max) flush();
		bucket.push(unit);
		bucketWords += unit.words;
		if (bucketWords >= target) flush();
	}
	flush();

	// A short tail reads better attached to the part before it.
	if (parts.length > 1) {
		const last = parts[parts.length - 1];
		const previous = parts[parts.length - 2];
		if (last.wordCount < target * 0.25 && previous.wordCount + last.wordCount <= max * 1.15) {
			previous.text += `\n\n${last.text}`;
			previous.wordCount += last.wordCount;
			parts.pop();
		}
	}
	return parts;
}
