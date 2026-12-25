import type { WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import type { Bindings } from "../env";
import { type ChatMessage, LlmError, logUsage, OutputLimitError, type TextModel } from "../llm";
import { parseJson } from "../lib/util";
import { STEP } from "./analysis";
import { buildCast, type PartCharacterNote } from "./cast";
import { castPrompt, profilesPrompt, selectionPrompt, type RawCastEntry } from "./prompts";
import { matchProfiles, rankCandidates, type Profile, type Role, type Selection, selectRoles, shortlist } from "./roster";

// At most 14 steps with two calls each: direct, selection and four groups
// with two halves each. This leaves room for the story and cover retries.
const CAST_STEP = { ...STEP, retries: { ...STEP.retries, limit: 1 } };
const GROUP_SIZE = 5;
const SINGLE_CAST_CHARS = 120_000;

/** A cutoff means try a smaller task. Never parse or save a partial response. */
async function request<T>(env: Bindings, bookId: string, model: TextModel, messages: ChatMessage[], maxTokens: number) {
	const entry = { kind: "ingest-cast", bookId, model: model.model };
	try {
		const { data, usage } = await model.json<{ characters?: T[] }>({ messages, maxTokens, temperature: 0.2 });
		await logUsage(env, { ...entry, usage });
		if (!Array.isArray(data.characters)) throw new Error("The cast reply did not contain a list.");
		return data.characters;
	} catch (error) {
		if (error instanceof OutputLimitError) {
			if (error.usage) await logUsage(env, { ...entry, usage: error.usage });
			return null;
		}
		if (error instanceof LlmError && !error.retryable) throw new NonRetryableError(error.message);
		throw error;
	}
}

/** A completed group is a durable step, so a later error never replays its model call. */
export async function generateCast(step: WorkflowStep, env: Bindings, bookId: string, model: TextModel) {
	const direct = await step.do("cast", CAST_STEP, async () => {
		await env.DB.prepare("UPDATE books SET stage = 'Assembling the cast', progress = 78, updated_at = ? WHERE id = ?")
			.bind(Date.now(), bookId).run();
		const book = await env.DB.prepare(
			`SELECT title, author, (SELECT SUM(length(summary) + COALESCE(length(characters_json), 0))
			 FROM book_parts WHERE book_id = ?1) AS size FROM books WHERE id = ?1`,
		).bind(bookId).first<{ title: string; author: string | null; size: number }>();
		if (!book) throw new NonRetryableError("The book no longer exists.");
		if (book.size > SINGLE_CAST_CHARS) return null;
		const { results } = await env.DB.prepare(
			"SELECT title, summary, characters_json FROM book_parts WHERE book_id = ? ORDER BY idx",
		).bind(bookId).all<{ title: string | null; summary: string; characters_json: string | null }>();
		const parts = results.map((part) => ({
			title: part.title, summary: part.summary, characters: parseJson<PartCharacterNote[]>(part.characters_json, []),
		}));
		const reply = await request<RawCastEntry>(env, bookId, model, castPrompt({ ...book, parts }), 32_000);
		if (!reply) return null;
		const cast = buildCast(reply);
		if (!cast.length) throw new Error("The cast list came back empty.");
		return cast;
	});
	if (direct) return direct;

	const roles = await step.do("cast-select", CAST_STEP, async ({ attempt }) => {
		const { results } = await env.DB.prepare(
			"SELECT characters_json FROM book_parts WHERE book_id = ? ORDER BY idx",
		).bind(bookId).all<{ characters_json: string | null }>();
		const candidates = rankCandidates(results.map((part) => parseJson<PartCharacterNote[]>(part.characters_json, [])));
		if (!candidates.length) throw new NonRetryableError("The saved parts contain no character notes.");
		const pool = attempt === 1 ? candidates : candidates.slice(0, 50);
		const reply = await request<Selection>(env, bookId, model, selectionPrompt(shortlist(pool)), 2_000);
		if (!reply) throw new Error("Cast selection was cut off before the list was complete.");
		return selectRoles(pool, reply);
	});

	const write = (name: string, group: Role[], canSplit: boolean) =>
		step.do(name, CAST_STEP, async ({ attempt }) => {
			const input = attempt === 1 ? group : group.map((role) => ({
				...role,
				notes: role.notes.filter((_, i, all) => i % 3 === 0 || i === all.length - 1),
			}));
			const reply = await request<Profile>(env, bookId, model, profilesPrompt(input), 6_000);
			if (reply) {
				const matched = matchProfiles(group, reply);
				if (matched) return matched;
			}
			if (canSplit) return null;
			throw new Error("The model returned incomplete character profiles.");
		});

	const profiles: RawCastEntry[] = [];
	for (let i = 0; i < roles.length; i += GROUP_SIZE) {
		const group = roles.slice(i, i + GROUP_SIZE);
		const name = `cast-profiles-${i / GROUP_SIZE + 1}`;
		const batch = await write(name, group, group.length > 1);
		if (batch) {
			profiles.push(...batch);
			continue;
		}
		const middle = Math.ceil(group.length / 2);
		for (const [index, half] of [group.slice(0, middle), group.slice(middle)].entries()) {
			const smaller = await write(`${name}-half-${index + 1}`, half, false);
			if (!smaller) throw new Error("The smaller cast group is incomplete.");
			profiles.push(...smaller);
		}
	}
	return buildCast(profiles);
}
