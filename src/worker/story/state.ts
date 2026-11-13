/**
 * Plot tracking for "Book arc" playthroughs. Pure functions, no I/O.
 *
 * The story is the ordered list of every part's beats. A playthrough keeps a
 * pointer to the next beat that still has to happen. Each turn the model is
 * shown a small window of upcoming beats and reports which of them happened;
 * the pointer then moves forward, never back. If nothing happens for a few
 * turns, the next turn is "forced" and the beat is counted regardless, so the
 * plot can never stall for good.
 */
import type { Beat, StoryPointer } from "./types";

/** Turns without progress after which the next turn must advance the plot. */
export const STALL_LIMIT = 2;

export interface PartBeats {
	idx: number;
	beats: Beat[];
}

export interface WindowBeat extends Beat {
	partIdx: number;
	beatIdx: number;
	/** The player's character is in the scene. Always true for custom personas. */
	onstage: boolean;
}

export interface BeatWindow {
	beats: WindowBeat[];
	/** The window includes the last beat of the book. */
	reachesEnd: boolean;
	/** Index in `beats` of the beat the turn must reach when forced: the first one the player is present for. */
	targetIndex: number;
}

/**
 * Moves a pointer to the first real beat at or after it, skipping parts that
 * have no beats (prefaces and the like). Returns null when the story is over.
 * `counts[i]` is the number of beats in part i.
 */
export function normalizePointer(pointer: StoryPointer, counts: number[]): StoryPointer | null {
	let { partIdx, beatIdx } = pointer;
	while (partIdx < counts.length) {
		if (beatIdx < counts[partIdx]) return { partIdx, beatIdx };
		partIdx += 1;
		beatIdx = 0;
	}
	return null;
}

/** Beats that have happened before the pointer, across the whole book. */
export function beatsBefore(pointer: StoryPointer | null, counts: number[]): number {
	if (!pointer) return counts.reduce((sum, n) => sum + n, 0);
	let total = 0;
	for (let i = 0; i < pointer.partIdx && i < counts.length; i++) total += counts[i];
	return total + pointer.beatIdx;
}

/**
 * The upcoming beats to show the model. At least `size` beats, extended (up to
 * `max`) until it holds two beats the player's character is present for, so a
 * stretch of the book that happens elsewhere can be bridged in one turn.
 *
 * `parts` must contain the pointer's part and the parts after it, in order.
 * `playerSlug` is null when the player is always present (a custom persona).
 */
export function buildWindow(
	pointer: StoryPointer,
	parts: PartBeats[],
	playerSlug: string | null,
	options: { size?: number; max?: number; lastPartIdx: number },
): BeatWindow {
	const size = options.size ?? 3;
	const max = options.max ?? 10;
	const beats: WindowBeat[] = [];
	let onstageCount = 0;
	let exhausted = true;

	outer: for (const part of parts) {
		if (part.idx < pointer.partIdx) continue;
		const from = part.idx === pointer.partIdx ? pointer.beatIdx : 0;
		for (let beatIdx = from; beatIdx < part.beats.length; beatIdx++) {
			if (beats.length >= max || (beats.length >= size && onstageCount >= 2)) {
				exhausted = false;
				break outer;
			}
			const beat = part.beats[beatIdx];
			const onstage = playerSlug === null || beat.characters.includes(playerSlug);
			if (onstage) onstageCount += 1;
			beats.push({ ...beat, partIdx: part.idx, beatIdx, onstage });
		}
	}

	const lastLoadedPart = parts.length > 0 ? parts[parts.length - 1].idx : pointer.partIdx;
	const reachesEnd = exhausted && lastLoadedPart >= options.lastPartIdx;
	const firstOnstage = beats.findIndex((beat) => beat.onstage);
	return { beats, reachesEnd, targetIndex: firstOnstage === -1 ? Math.max(0, beats.length - 1) : firstOnstage };
}

export interface TurnOutcome {
	/** Where the story stands after the turn; null when the last beat is done. */
	pointer: StoryPointer | null;
	stallTurns: number;
	/** How many beats were completed this turn. */
	advanced: number;
	/** Ids of the beats counted as done this turn. */
	beatsDone: string[];
}

/**
 * Applies the model's report to the pointer.
 *
 * Beats complete in order: reporting a later beat as done counts every window
 * beat before it too. Ids outside the window are ignored. On a forced turn the
 * target beat is counted even if the model did not report it.
 */
export function applyTurn(input: {
	window: BeatWindow;
	reportedDone: string[];
	forced: boolean;
	stallTurns: number;
	counts: number[];
}): TurnOutcome {
	const { window, reportedDone, forced, stallTurns, counts } = input;
	const reported = new Set(reportedDone);

	let doneCount = 0;
	window.beats.forEach((beat, i) => {
		if (reported.has(beat.id)) doneCount = i + 1;
	});
	if (forced && window.beats.length > 0) doneCount = Math.max(doneCount, window.targetIndex + 1);

	if (doneCount === 0) {
		const current = window.beats[0];
		return {
			pointer: current ? { partIdx: current.partIdx, beatIdx: current.beatIdx } : null,
			stallTurns: stallTurns + 1,
			advanced: 0,
			beatsDone: [],
		};
	}

	const last = window.beats[doneCount - 1];
	return {
		pointer: normalizePointer({ partIdx: last.partIdx, beatIdx: last.beatIdx + 1 }, counts),
		stallTurns: 0,
		advanced: doneCount,
		beatsDone: window.beats.slice(0, doneCount).map((beat) => beat.id),
	};
}
