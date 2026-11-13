/**
 * Pure helpers that turn the model's raw output into linked story data:
 * a canonical cast, beats whose characters point at cast slugs, and each
 * character's first appearance.
 */
import type { CharacterCategory } from "../../shared/types";
import { slugify } from "../lib/util";
import type { Beat, CharacterProfile } from "../story/types";
import type { RawBeat, RawCastEntry, RawPartCharacter } from "./prompts";

export interface CastDraft {
	slug: string;
	name: string;
	aliases: string[];
	category: CharacterCategory;
	profile: CharacterProfile;
}

export interface PartCharacterNote {
	name: string;
	aliases: string[];
	importance: string;
	description: string;
}

const CATEGORIES: CharacterCategory[] = ["Protagonist", "Major Supporting", "Antagonist", "Minor"];

export const asText = (value: unknown, fallback = ""): string =>
	typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : fallback;

export const asTextList = (value: unknown): string[] =>
	Array.isArray(value) ? value.map((item) => asText(item)).filter(Boolean) : [];

export function cleanPartCharacters(raw: RawPartCharacter[] | undefined): PartCharacterNote[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.map((entry) => ({
			name: asText(entry?.name),
			aliases: asTextList(entry?.aliases),
			importance: asText(entry?.importance, "minor").toLowerCase(),
			description: asText(entry?.description),
		}))
		.filter((entry) => entry.name);
}

/** Validates the cast list from the model and gives every member a unique slug. */
export function buildCast(raw: RawCastEntry[] | undefined, limit = 20): CastDraft[] {
	if (!Array.isArray(raw)) return [];
	const cast: CastDraft[] = [];
	const usedSlugs = new Set<string>();
	for (const entry of raw) {
		const name = asText(entry?.name);
		if (!name) continue;
		let slug = slugify(name);
		for (let n = 2; usedSlugs.has(slug); n++) slug = `${slugify(name)}-${n}`;
		usedSlugs.add(slug);

		const categoryText = asText(entry?.category);
		const category = CATEGORIES.find((c) => c.toLowerCase() === categoryText.toLowerCase()) ?? "Minor";
		const aliases = [...new Set(asTextList(entry?.aliases))].filter((alias) => alias.toLowerCase() !== name.toLowerCase());
		const field = (value: unknown) => asText(value, "Not described.") || "Not described.";

		cast.push({
			slug,
			name,
			aliases,
			category,
			profile: {
				summary: asText(entry?.summary),
				appearance: field(entry?.appearance),
				personality: field(entry?.personality),
				abilities: field(entry?.abilities),
				background: field(entry?.background),
				role: field(entry?.role),
				arc: field(entry?.arc),
				goals: field(entry?.goals),
				relationships: field(entry?.relationships),
				speechStyle: field(entry?.speech_style),
			},
		});
		if (cast.length >= limit) break;
	}
	return cast;
}

/** "The Wicked Witch of the West" -> "wicked witch of the west" */
function normalizeName(name: string): string {
	return name
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/['’`]s\b/g, "")
		.replace(/[^a-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu, " ")
		.replace(/^(the|a|an) /, "")
		.trim();
}

const STOP_WORDS = new Set(["the", "a", "an", "of", "and", "mr", "mrs", "miss", "ms", "dr", "sir", "lady", "lord", "old", "little", "great"]);

function tokens(name: string): string[] {
	return normalizeName(name)
		.split(" ")
		.filter((token) => token && !STOP_WORDS.has(token));
}

export class NameIndex {
	private exact = new Map<string, string>();
	private tokenSets: { slug: string; tokens: Set<string> }[] = [];

	constructor(cast: { slug: string; name: string; aliases: string[] }[]) {
		for (const member of cast) {
			this.exact.set(member.slug, member.slug);
			for (const name of [member.name, ...member.aliases]) {
				const key = normalizeName(name);
				if (key && !this.exact.has(key)) this.exact.set(key, member.slug);
				const set = new Set(tokens(name));
				if (set.size > 0) this.tokenSets.push({ slug: member.slug, tokens: set });
			}
		}
	}

	/**
	 * Finds the cast member a name refers to. Exact name/alias matches win;
	 * otherwise a partial name ("Dorothy" for "Dorothy Gale") matches when it
	 * points at exactly one cast member.
	 */
	resolve(name: string): string | null {
		const key = normalizeName(name);
		if (!key) return null;
		const exact = this.exact.get(key) ?? this.exact.get(name);
		if (exact) return exact;

		const wanted = tokens(name);
		if (wanted.length === 0) return null;
		const candidates = new Set<string>();
		for (const entry of this.tokenSets) {
			const mentionInsideName = wanted.every((token) => entry.tokens.has(token));
			const nameInsideMention = [...entry.tokens].every((token) => wanted.includes(token));
			if (mentionInsideName || nameInsideMention) candidates.add(entry.slug);
		}
		return candidates.size === 1 ? [...candidates][0] : null;
	}
}

/** Gives a part's raw beats their ids and resolves the characters in them to cast slugs. */
export function linkBeats(partIdx: number, raw: RawBeat[] | undefined, index: NameIndex): Beat[] {
	if (!Array.isArray(raw)) return [];
	const beats: Beat[] = [];
	for (const entry of raw) {
		const text = asText(entry?.text);
		if (!text) continue;
		const characters = [
			...new Set(asTextList(entry?.characters).map((name) => index.resolve(name) ?? slugify(name))),
		];
		beats.push({
			id: `p${partIdx}.b${beats.length}`,
			text,
			characters,
			location: asText(entry?.location) || null,
		});
	}
	return beats;
}

/**
 * Where a character first takes part in the story: the first beat that lists
 * them, else the first part whose notes mention them, else the very start.
 */
export function firstAppearance(
	slug: string,
	beatsByPart: Beat[][],
	notesByPart: string[][],
): { partIdx: number; beatIdx: number } {
	for (let partIdx = 0; partIdx < beatsByPart.length; partIdx++) {
		const beatIdx = beatsByPart[partIdx].findIndex((beat) => beat.characters.includes(slug));
		if (beatIdx !== -1) return { partIdx, beatIdx };
	}
	for (let partIdx = 0; partIdx < notesByPart.length; partIdx++) {
		if (notesByPart[partIdx].includes(slug) && beatsByPart[partIdx].length > 0) return { partIdx, beatIdx: 0 };
	}
	const firstWithBeats = beatsByPart.findIndex((beats) => beats.length > 0);
	return { partIdx: Math.max(0, firstWithBeats), beatIdx: 0 };
}
