/**
 * The public leaderboard: readers ranked by how many different books they have
 * finished (Book arc stories that reached their last beat).
 *
 * The board is public, so every address is partly hidden before it leaves the
 * server. Only the signed-in reader's own row carries their full email.
 */
import type { LeaderboardEntry } from "../../shared/types";

/** How many readers the board shows. */
export const LEADERBOARD_SIZE = 100;

/** One reader with at least one finished book, as the database returns them. */
export interface CompletedReader {
	userId: string;
	email: string;
	/** Different books finished. */
	books: number;
	readingSeconds: number;
	/** When the reader finished the book that brought them to this count (epoch ms). */
	reachedAt: number;
}

const HIDDEN = "•••";

/** "joan.smith@gmail.com" → "jo•••@gmail.com"; short names keep one letter: "al@x.org" → "a•••@x.org". */
export function maskEmail(email: string): string {
	const at = email.lastIndexOf("@");
	if (at <= 0) return HIDDEN;
	const name = Array.from(email.slice(0, at));
	const keep = name.length <= 2 ? 1 : 2;
	return `${name.slice(0, keep).join("")}${HIDDEN}${email.slice(at)}`;
}

/**
 * Orders readers by books finished (most first); a tie goes to whoever got
 * there first. Tied readers share a rank, so 3, 2, 2, 1 books rank 1, 2, 2, 4.
 */
export function rankReaders(readers: CompletedReader[], viewerId: string | null): LeaderboardEntry[] {
	const sorted = [...readers].sort(
		(a, b) => b.books - a.books || a.reachedAt - b.reachedAt || a.userId.localeCompare(b.userId),
	);
	const entries: LeaderboardEntry[] = [];
	let rank = 0;
	sorted.slice(0, LEADERBOARD_SIZE).forEach((reader, i) => {
		if (i === 0 || reader.books !== sorted[i - 1].books) rank = i + 1;
		const isYou = viewerId !== null && reader.userId === viewerId;
		entries.push({
			rank,
			email: isYou ? reader.email : maskEmail(reader.email),
			booksCompleted: reader.books,
			readingSeconds: reader.readingSeconds,
			isYou,
		});
	});
	return entries;
}
