/** Prompts for turning a book into story data. All three calls use JSON mode. */
import type { ChatMessage } from "../llm/deepseek";

// ---------------------------------------------------------------- per part
export interface RawBeat {
	text?: unknown;
	characters?: unknown;
	location?: unknown;
}

export interface RawPartCharacter {
	name?: unknown;
	aliases?: unknown;
	importance?: unknown;
	description?: unknown;
}

export interface PartAnalysis {
	summary?: unknown;
	beats?: RawBeat[];
	characters?: RawPartCharacter[];
}

const PART_SYSTEM = `You are a literary analyst preparing a book for an interactive-fiction engine. You read one part of the book at a time and extract what a game master needs to run that part as a sequence of playable scenes.

Work only from the text you are given. Do not add events, traits or names from your own knowledge of the book. Write in the same language as the text.

Reply with a single JSON object in exactly this shape:
{
  "summary": "...",
  "beats": [ { "text": "...", "characters": ["..."], "location": "..." } ],
  "characters": [ { "name": "...", "aliases": ["..."], "importance": "major", "description": "..." } ]
}

summary: 150 to 250 words. What happens in this part, in order, plus the world details a game master must know: places, rules of the world, important objects, questions left open.

beats: the story events of this part, in order, as 4 to 9 beats. A beat is one concrete thing that happens and moves the story on: an arrival, a meeting, a discovery, a decision, a danger, an escape. For each beat:
- "text": one present-tense sentence of at most 30 words that names who does what.
- "characters": every character PRESENT in the scene when it happens, including silent companions and animals, each by the fullest name the text uses.
- "location": where it happens, in a few words.
If the part contains no story at all (a preface, a dedication, an author's note), return "beats": [].

characters: everyone who appears or is importantly mentioned in this part. For each:
- "name": the fullest name the text uses. For an unnamed narrator or figure, use the label the text itself uses (for example "The Time Traveller" or "the narrator").
- "aliases": other names, titles or nicknames the text uses for them.
- "importance": "major", "supporting" or "minor" within this part.
- "description": 2 to 4 sentences on what this part shows of their appearance, personality, abilities, aims and relationships, and how they speak if that is distinctive.
List a group that acts as one (a crowd, a people, a pack) once, as a group.`;

export function partPrompt(input: {
	title: string;
	author: string | null;
	partNumber: number;
	partCount: number;
	partTitle: string | null;
	text: string;
}): ChatMessage[] {
	const by = input.author ? ` by ${input.author}` : "";
	const heading = input.partTitle ? ` (${input.partTitle})` : "";
	return [
		{ role: "system", content: PART_SYSTEM },
		{
			role: "user",
			content: `Book: "${input.title}"${by}. This is part ${input.partNumber} of ${input.partCount}${heading}.\n\n<text>\n${input.text}\n</text>\n\nReturn the JSON object for this part.`,
		},
	];
}

// -------------------------------------------------------------------- cast
export interface RawCastEntry {
	name?: unknown;
	aliases?: unknown;
	category?: unknown;
	summary?: unknown;
	appearance?: unknown;
	personality?: unknown;
	abilities?: unknown;
	background?: unknown;
	role?: unknown;
	arc?: unknown;
	goals?: unknown;
	relationships?: unknown;
	speech_style?: unknown;
}

const CAST_SYSTEM = `You are compiling the cast list of a book for an interactive-fiction engine in which a player chooses one character to play. For every part of the book, in order, you receive a summary and the character notes extracted from that part. The same character may appear under different names in different parts.

Reply with a single JSON object in exactly this shape:
{
  "characters": [
    {
      "name": "...", "aliases": ["..."], "category": "Protagonist",
      "summary": "...", "appearance": "...", "personality": "...", "abilities": "...",
      "background": "...", "role": "...", "arc": "...", "goals": "...",
      "relationships": "...", "speech_style": "..."
    }
  ]
}

Rules:
- Merge every mention of the same individual into one entry. "name" is their best-known full name. "aliases" lists EVERY other name, title or spelling used for them anywhere in the notes, without duplicates; the engine uses these to recognise the character.
- Include at most 20 entries: everyone who matters to the plot, most important first. Leave out people who are only mentioned in passing. Keep a group that acts as one (a people, a pack) as a single entry.
- "category" is exactly one of "Protagonist", "Major Supporting", "Antagonist", "Minor".
- "summary": one or two sentences a player would read when choosing whom to play.
- "appearance", "personality", "abilities", "background", "role", "goals", "relationships": one to three sentences each. If the book does not say, write "Not described."
- "arc": how they change between their first and last appearance, in one to three sentences.
- "speech_style": how they talk (vocabulary, rhythm, verbal habits) in one or two sentences, so an actor could imitate them.
- Use only what the notes support. Write in the same language as the notes.`;

export function castPrompt(input: {
	title: string;
	author: string | null;
	parts: { title: string | null; summary: string; characters: { name: string; aliases: string[]; importance: string; description: string }[] }[];
}): ChatMessage[] {
	const by = input.author ? ` by ${input.author}` : "";
	const body = input.parts
		.map((part, i) => {
			const characters = part.characters
				.map((c) => {
					const aliases = c.aliases.length ? ` (also: ${c.aliases.join(", ")})` : "";
					return `- ${c.name}${aliases} [${c.importance}]: ${c.description}`;
				})
				.join("\n");
			return `### Part ${i + 1}${part.title ? `: ${part.title}` : ""}\nSummary: ${part.summary}\nCharacters:\n${characters || "- (none)"}`;
		})
		.join("\n\n");
	return [
		{ role: "system", content: CAST_SYSTEM },
		{ role: "user", content: `Book: "${input.title}"${by}.\n\n${body}\n\nReturn the JSON cast list.` },
	];
}

// ------------------------------------------------------------------- bible
export interface BookBible {
	title?: unknown;
	author?: unknown;
	published_year?: unknown;
	description?: unknown;
	plot_summary?: unknown;
	style_notes?: unknown;
}

const BIBLE_SYSTEM = `You are writing the story-bible header of a book for an interactive-fiction engine. You receive the summary of every part of the book, in order, and a sample of the book's opening text.

Reply with a single JSON object in exactly this shape:
{ "title": "...", "author": "...", "published_year": "...", "description": "...", "plot_summary": "...", "style_notes": "..." }

- "title": the book's proper title. "author": the author's name, or null if you cannot tell. "published_year": the year of first publication as a string, or null if unsure. For these three fields only, you may use your own knowledge of the book.
- "description": one sentence of at most 30 words that makes someone want to play this story, giving nothing away beyond the opening situation.
- "plot_summary": the whole plot from beginning to end in 500 to 900 words, in order, covering every major turn and the ending. Use only the part summaries.
- "style_notes": 80 to 150 words describing how this book sounds, for a narrator who will retell it in the second person and present tense: sentence rhythm, vocabulary and period flavour, humour or mood, how dialogue is handled, and what would feel out of place. Describe the voice; do not tell the narrator which point of view or tense to use.
Write "description" and "plot_summary" in the book's own language, and "style_notes" in English.`;

export function biblePrompt(input: {
	title: string;
	author: string | null;
	partSummaries: { title: string | null; summary: string }[];
	openingSample: string;
}): ChatMessage[] {
	const by = input.author ? ` by ${input.author}` : "";
	const summaries = input.partSummaries
		.map((part, i) => `### Part ${i + 1}${part.title ? `: ${part.title}` : ""}\n${part.summary}`)
		.join("\n\n");
	return [
		{ role: "system", content: BIBLE_SYSTEM },
		{
			role: "user",
			content: `Working title: "${input.title}"${by}.\n\n## Part summaries\n\n${summaries}\n\n## Sample of the opening text\n\n<sample>\n${input.openingSample}\n</sample>\n\nReturn the JSON story-bible header.`,
		},
	];
}
