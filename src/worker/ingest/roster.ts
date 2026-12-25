import { truncate } from "../lib/util";
import { asText, type PartCharacterNote } from "./cast";
import type { RawCastEntry } from "./prompts";

interface Appearance {
	part: number;
	description: string;
}

interface Candidate {
	id: number;
	name: string;
	aliases: string[];
	score: number;
	appearances: Appearance[];
}

export interface Role {
	id: number;
	name: string;
	aliases: string[];
	notes: Appearance[];
}

export interface Selection {
	id?: unknown;
	also?: unknown;
}

export type Profile = RawCastEntry & { id?: unknown };

const key = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

/** Sample from the whole arc, always retaining the first and last observations. */
function sample(notes: Appearance[], count: number, chars: number): Appearance[] {
	const size = Math.min(notes.length, count);
	return Array.from({ length: size }, (_, i) => {
		const note = notes[Math.round(i * (notes.length - 1) / Math.max(size - 1, 1))];
		return { part: note.part, description: truncate(note.description, chars) };
	});
}

/** Count each spelling once per part. Let the model resolve identities across spellings. */
export function rankCandidates(parts: PartCharacterNote[][]): Candidate[] {
	const names = new Map<string, Candidate>();
	parts.forEach((notes, idx) => {
		for (const note of notes) {
			const name = truncate(note.name, 100);
			const k = key(name);
			if (!k) continue;
			let candidate = names.get(k);
			if (!candidate) {
				candidate = { id: 0, name, aliases: [], score: 0, appearances: [] };
				names.set(k, candidate);
			}
			for (const alias of note.aliases) {
				if (candidate.aliases.length >= 12) break;
				if (alias.length <= 100 && key(alias) !== k && !candidate.aliases.includes(alias)) candidate.aliases.push(alias);
			}
			if (candidate.appearances.at(-1)?.part === idx + 1) continue;
			candidate.appearances.push({ part: idx + 1, description: note.description });
			candidate.score += note.importance === "major" ? 5 : note.importance === "supporting" ? 2 : 1;
		}
	});
	return [...names.values()].sort((a, b) => b.score - a.score).slice(0, 100).map((entry, i) => ({ ...entry, id: i + 1 }));
}

export function shortlist(candidates: Candidate[]) {
	return candidates.map(({ id, name, aliases, appearances }) => ({
		id, name, aliases: aliases.slice(0, 5), parts: appearances.length, examples: sample(appearances, 2, 180),
	}));
}

/** Resolve only IDs from the shortlist. Never use a shared title to join two people. */
export function selectRoles(candidates: Candidate[], selections: Selection[]): Role[] {
	const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
	const used = new Set<number>();
	const roles: Role[] = [];
	for (const selection of selections) {
		const primary = byId.get(Number(selection?.id));
		if (!primary || used.has(primary.id)) continue;
		used.add(primary.id);
		const group = [primary];
		if (Array.isArray(selection.also)) {
			for (const id of selection.also) {
				const other = byId.get(Number(id));
				if (!other || used.has(other.id)) continue;
				used.add(other.id);
				group.push(other);
			}
		}
		const appearances = group.flatMap((entry) => entry.appearances).sort((a, b) => a.part - b.part);
		const aliases = [...group.slice(1).map((entry) => entry.name), ...group.flatMap((entry) => entry.aliases)];
		roles.push({ id: primary.id, name: primary.name, aliases, notes: sample(appearances, 12, 420) });
		if (roles.length === 20) break;
	}
	if (!roles.length) throw new Error("The cast selection did not identify any saved characters.");
	const names = new Set(roles.map((role) => key(role.name)));
	const owners = new Map<string, Set<number>>();
	for (const role of roles) {
		for (const alias of role.aliases) {
			const ids = owners.get(key(alias)) ?? new Set<number>();
			ids.add(role.id);
			owners.set(key(alias), ids);
		}
	}
	for (const role of roles) {
		role.aliases = [...new Set(role.aliases)].filter((a) => !names.has(key(a)) && owners.get(key(a))?.size === 1).slice(0, 24);
	}
	return roles;
}

/** Keep the selected order and names even if a provider reorders the profiles. */
export function matchProfiles(roles: Role[], profiles: Profile[]) {
	const byId = new Map(profiles.map((profile) => [Number(profile?.id), profile]));
	const matched = [];
	for (const { id, name, aliases } of roles) {
		const profile = byId.get(id);
		if (!profile || !asText(profile.summary)) return null;
		matched.push({
			name, aliases, category: asText(profile.category), summary: asText(profile.summary),
			appearance: asText(profile.appearance), personality: asText(profile.personality),
			abilities: asText(profile.abilities), background: asText(profile.background),
			role: asText(profile.role), arc: asText(profile.arc), goals: asText(profile.goals),
			relationships: asText(profile.relationships), speech_style: asText(profile.speech_style),
		});
	}
	return matched;
}
