/** Story data produced by book processing and consumed by the play engine. */
import type { CharacterCategory } from "../../shared/types";

/** One story event. `id` is "p<part>.b<n>"; `characters` are cast slugs present in the scene. */
export interface Beat {
	id: string;
	text: string;
	characters: string[];
	location: string | null;
}

export interface CharacterProfile {
	summary: string;
	appearance: string;
	personality: string;
	abilities: string;
	background: string;
	role: string;
	arc: string;
	goals: string;
	relationships: string;
	speechStyle: string;
}

export interface CastMember {
	id: string;
	slug: string;
	name: string;
	aliases: string[];
	category: CharacterCategory;
	profile: CharacterProfile;
	/** Where this character first takes part in the story. */
	firstPartIdx: number;
	firstBeatIdx: number;
}

/** Position of the next beat that still has to happen. */
export interface StoryPointer {
	partIdx: number;
	beatIdx: number;
}
