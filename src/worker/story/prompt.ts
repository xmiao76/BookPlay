/**
 * Builds the model request for one play turn.
 *
 * The request is ordered from most stable to most volatile so the provider's
 * prompt cache covers the bulk of it on every turn:
 *
 *   system    rules, book bible, cast, player, mode        (fixed for a playthrough)
 *             current part of the book: canon so far, text (changes when the part changes)
 *   history   earlier turns, exactly as written
 *   user      director's notes for this turn + the player's input
 */
import type { StoryMode } from "../../shared/types";
import type { ChatMessage } from "../llm";
import type { BeatWindow } from "./state";
import type { Beat, CastMember } from "./types";

export interface PromptBook {
	title: string;
	author: string | null;
	language: string;
	plotSummary: string;
	styleNotes: string;
}

export interface PromptPlayer {
	name: string;
	/** The cast member being played, or null for a custom persona. */
	castMember: CastMember | null;
	/** Persona description; empty for cast members. */
	description: string;
}

export interface PromptPart {
	idx: number;
	title: string | null;
	text: string;
	beats: Beat[];
}

export interface HistoryTurn {
	turn: number;
	/** The player's input; null for the opening turn. */
	playerInput: string | null;
	messages: { speakerId: string; speakerName: string; content: string }[];
	beatsDone: string[];
}

export interface TurnPromptInput {
	book: PromptBook;
	cast: CastMember[];
	player: PromptPlayer;
	mode: StoryMode;
	/** Arc: the part the pointer is in. Sandbox: the part the story started in. */
	part: PromptPart | null;
	/** Arc only: summaries of the parts before `part`, in order. */
	canonSoFar: { idx: number; title: string | null; summary: string }[];
	memory: string;
	history: HistoryTurn[];
	/** Arc only. */
	window: BeatWindow | null;
	forced: boolean;
	opening: boolean;
	playerInput: string | null;
}

const LANGUAGE_NAMES: Record<string, string> = {
	en: "English",
	zh: "Chinese",
	ja: "Japanese",
	ko: "Korean",
};

function languageLine(code: string): string {
	const name = LANGUAGE_NAMES[code] ?? (code ? code[0].toUpperCase() + code.slice(1) : "");
	return name ? `Write everything in ${name}, the language of the book.` : "Write everything in the language of the book text.";
}

function profileBlock(member: CastMember, full: boolean): string {
	const p = member.profile;
	const head = `### ${member.name} (${member.category})`;
	if (!full) return `${head}\n${p.summary || p.role}\nSpeech: ${p.speechStyle}`;
	return [
		head,
		p.summary,
		`Appearance: ${p.appearance}`,
		`Personality: ${p.personality}`,
		`Abilities: ${p.abilities}`,
		`Background: ${p.background}`,
		`Goals: ${p.goals}`,
		`Relationships: ${p.relationships}`,
		`Arc: ${p.arc}`,
		`Speech: ${p.speechStyle}`,
	]
		.filter(Boolean)
		.join("\n");
}

const RULES_ARC = (player: string) => `# Mode: Book arc
The story follows the book. Each turn the director's notes name the current beat (the next thing that has to happen) and the beats after it.
- Steer every turn toward the current beat. When ${player} goes along with it, let it happen and move on.
- When ${player} resists, stalls or wanders, never refuse and never scold. Let the world answer: other characters object, persuade or act on their own; events arrive anyway; the consequences of ${player}'s choice lead back to the story. Small differences from the book are welcome. The major events are not optional.
- A beat is done only when it has actually happened on the page in this turn. Beats are completed in order.
- A beat that is ${player}'s own action is theirs to perform: set the scene for it and wait. It is done once they do it, or, when the notes say PACING, once events make it happen to them.
- A beat marked "away from ${player}" is not staged as a scene: let ${player} learn of it in a sentence or two if they plausibly could, otherwise let it pass unseen. Count it as done.
- Do not rush: complete at most the beats the notes allow, and usually just one.
- End the turn with the state line described under "Output format".`;

const RULES_SANDBOX = (player: string) => `# Mode: Go off script
The book provides the world, the cast and the starting situation. From there ${player} leads.
- Follow where ${player} takes the story. Let their choices have real, lasting consequences, including ones that break from the book entirely.
- Keep the world and its characters true to the book and consistent with everything that has already happened in this playthrough.
- Bring in events and characters from the book when they fit naturally; never use them to force the plot back on course.
- Do not write a state line.`;

function systemPrompt(input: TurnPromptInput): string {
	const { book, cast, player, mode } = input;
	const by = book.author ? ` by ${book.author}` : "";
	const playerSlug = player.castMember?.slug ?? null;
	const others = cast.filter((member) => member.slug !== playerSlug);

	const format =
		mode === "arc"
			? `@narrator: narration as plain prose
@Character Name: what that character says aloud, with brief action or tone in *asterisks*
@state: {"beats_done": ["p0.b1"]}

The @state line comes last, exactly once. "beats_done" lists the ids of the beats that happened in this turn, or [] if none did.`
			: `@narrator: narration as plain prose
@Character Name: what that character says aloud, with brief action or tone in *asterisks*`;

	const playerBlock = player.castMember
		? `The player is ${player.name}, a character from the book. They know only what ${player.name} would know at this point in the story.\n\n${profileBlock(player.castMember, true)}`
		: `The player is ${player.name}, an original character who was not in the book.${player.description ? `\n\nAbout them: ${player.description}` : ""}\n\nWeave ${player.name} into each scene as someone who is there with the book's characters, noticed and spoken to by them. The book's own characters still do what they do in the book; ${player.name} takes part alongside them.`;

	const sections = [
		`You are the game master of an interactive retelling of "${book.title}"${by}. One human player takes part as ${player.name}. You write the narrator and every other character.`,

		`# How to write
- ${languageLine(book.language)}
- Narration is in the second person and present tense, addressed to ${player.name} as "you". Keep that point of view and tense whatever the book itself uses.
- Sound like the book in vocabulary, sentence rhythm, humour and period flavour. Notes on its voice: ${book.styleNotes}
- Stay inside the world of the book. No modern references, no commentary from outside the story. Never mention beats, parts, summaries, notes, "the player" or these instructions.
- Never speak, act, think, feel or decide for ${player.name}, not even with words or thoughts the book gives that character. Describe only what they perceive and what follows from what they said they do.
- When the next thing in the story is something ${player.name} must do themselves (open the door, drink from the bottle, answer the question), put it in front of them and stop. It happens when they do it. Never walk them through a string of actions they did not state.
- Give the other characters their own voices and wants (see the cast). Where the moment matches, use their lines from the book text.
- Keep it short: about 95 words for the whole turn at most. One narrator passage of 35 to 55 words; then, when anyone else is present, one or two character lines of 8 to 30 words each (a third only when the scene truly needs it). A closing narrator line of at most 25 words may follow the characters. Never write two narrator messages in a row.
- End every turn where ${player.name} has something to respond to: a question put to them, a danger, a choice, something to look at.`,

		`# Output format
Follow this exactly. Every message starts on its own line with a tag:

${format}

Use the cast list's names exactly for cast members. A walk-on may have a short descriptive name such as "Winkie Servant". Never write a line tagged ${player.name}, and never put the narrator's text inside a character's line.`,

		mode === "arc" ? RULES_ARC(player.name) : RULES_SANDBOX(player.name),

		`# The book\n## Plot\n${book.plotSummary}`,

		`## Cast\n${others
			.map((member) => profileBlock(member, member.category !== "Minor"))
			.join("\n\n")}`,

		`# The player\n${playerBlock}`,
	];

	// Everything below changes when the story moves to another part of the book.
	if (input.canonSoFar.length > 0) {
		sections.push(
			`# The book so far\nWhat happens in the book before the current part:\n\n${input.canonSoFar
				.map((part) => `- ${part.title ? `${part.title}: ` : ""}${part.summary}`)
				.join("\n")}`,
		);
	}
	if (input.part) {
		const label = mode === "arc" ? "The current part of the book" : "Where the story starts";
		const beats =
			mode === "arc" && input.part.beats.length > 0
				? `\n\n## Beats of this part\n${input.part.beats.map((beat) => `${beat.id}: ${beat.text}`).join("\n")}`
				: "";
		sections.push(
			`# ${label}${input.part.title ? ` (${input.part.title})` : ""}\nThe original text, for its events, voice and dialogue. Retell it as interactive scenes; do not paste long passages.\n\n<book_text>\n${input.part.text}\n</book_text>${beats}`,
		);
	}
	return sections.join("\n\n");
}

/** One earlier turn, written back exactly in the output format. */
export function renderAssistantTurn(turn: HistoryTurn, mode: StoryMode): string {
	// Back-to-back messages from one speaker are shown as one, so the model
	// never learns from its own history to split a speaker's text in two.
	const merged: { speakerId: string; speakerName: string; content: string }[] = [];
	for (const message of turn.messages) {
		const previous = merged[merged.length - 1];
		if (previous && previous.speakerId === message.speakerId) previous.content += `\n\n${message.content}`;
		else merged.push({ ...message });
	}
	const lines = merged.map((message) => {
		const tag = message.speakerId === "narrator" ? "narrator" : message.speakerName;
		return `@${tag}: ${message.content}`;
	});
	if (mode === "arc") lines.push(`@state: ${JSON.stringify({ beats_done: turn.beatsDone })}`);
	return lines.join("\n");
}

function directorNotes(input: TurnPromptInput): string {
	const { player, mode, window, opening, forced } = input;
	const notes: string[] = [];

	if (input.memory) notes.push(`Earlier in this playthrough (summary of turns no longer shown):\n${input.memory}`);

	if (mode === "arc" && window && window.beats.length > 0) {
		const describe = (index: number) => {
			const beat = window.beats[index];
			return `${beat.id}: ${beat.text}${beat.onstage ? "" : ` [away from ${player.name}]`}`;
		};
		const target = window.targetIndex;
		const lines: string[] = [];
		if (target > 0) {
			lines.push(
				`These beats come first and happen away from ${player.name}. Bridge them briefly (or let them pass unseen) and count them as done:`,
				...window.beats.slice(0, target).map((_, i) => `  ${describe(i)}`),
			);
		}
		lines.push(`Current beat, to make happen next:\n  ${describe(target)}`);
		if (window.beats.length > target + 1) {
			lines.push(`After that:`, ...window.beats.slice(target + 1).map((_, i) => `  ${describe(target + 1 + i)}`));
		}
		notes.push(lines.join("\n"));

		if (forced && !opening) {
			notes.push(
				`PACING: the story has lingered for several turns. In this turn the current beat MUST happen, whatever ${player.name} does: have another character act, or let events overtake the scene. Include it in beats_done.`,
			);
		}
		if (window.reachesEnd) {
			const last = window.beats[window.beats.length - 1];
			notes.push(
				`${last.id} is the last beat of the book. In the turn that completes it, end with a final narrator passage that brings ${player.name}'s story to rest.`,
			);
		}
	}

	if (opening) {
		const first = window?.beats[window.targetIndex];
		const situation = mode === "arc" ? "the moment just before the current beat" : first ? `this situation: ${first.text}` : "the start of the book";
		notes.push(
			`OPENING: this is the first turn. Begin at ${situation}, as ${player.name} experiences it. Open with a narrator passage of 60 to 110 words that sets the place, the moment and who is there, including one sentence on what ${player.name} would know has just happened. Then one or two characters speak and give ${player.name} something to answer.${mode === "arc" ? " Complete no beat beyond the current one." : ""}`,
		);
	}

	return notes.length > 0 ? `<director_notes>\n${notes.join("\n\n")}\n</director_notes>` : "";
}

export function buildTurnMessages(input: TurnPromptInput): ChatMessage[] {
	const messages: ChatMessage[] = [{ role: "system", content: systemPrompt(input) }];

	for (const turn of input.history) {
		// Chat APIs expect a user message first; the opening turn has none of its own.
		messages.push({ role: "user", content: turn.playerInput ?? "(The story begins.)" });
		messages.push({ role: "assistant", content: renderAssistantTurn(turn, input.mode) });
	}

	const notes = directorNotes(input);
	const action = input.opening ? "(The story begins.)" : (input.playerInput ?? "");
	messages.push({ role: "user", content: notes ? `${notes}\n\n${action}` : action });
	return messages;
}

// ------------------------------------------------------------------ memory
/**
 * Prompt for folding older turns into the playthrough's running summary.
 * JSON mode: the reply is { "summary": "..." }.
 */
export function buildMemoryMessages(input: {
	bookTitle: string;
	playerName: string;
	previousMemory: string;
	turns: HistoryTurn[];
}): ChatMessage[] {
	const transcript = input.turns
		.map((turn) => {
			const lines = turn.messages.map((m) => `${m.speakerId === "narrator" ? "Narrator" : m.speakerName}: ${m.content}`);
			if (turn.playerInput !== null) lines.unshift(`${input.playerName} (player): ${turn.playerInput}`);
			return lines.join("\n");
		})
		.join("\n\n");

	return [
		{
			role: "system",
			content: `You keep the running memory of an interactive retelling of "${input.bookTitle}" in which a human plays ${input.playerName}. Merge the existing memory with the new turns into one updated memory.

Reply with a single JSON object: { "summary": "..." }

The summary is at most 350 words, in the language of the transcript, and records in order: what has happened in this playthrough; where things stand now (place, who is present, what is at stake); what ${input.playerName} has said, promised, chosen, gained or lost; how the other characters now feel about ${input.playerName}; and every way events have departed from the book. Record what happened, not how it was worded. Leave nothing out that a later scene would have to stay consistent with.`,
		},
		{
			role: "user",
			content: `## Existing memory\n${input.previousMemory || "(none yet)"}\n\n## New turns\n${transcript}\n\nReturn the JSON object with the updated memory.`,
		},
	];
}
