import { describe, expect, it } from "vitest";
import { LEADERBOARD_SIZE, maskEmail, rankReaders, type CompletedReader } from "./leaderboard";

const reader = (userId: string, books: number, reachedAt: number, email = `${userId}@example.com`): CompletedReader => ({
	userId,
	email,
	books,
	readingSeconds: 0,
	reachedAt,
});

describe("maskEmail", () => {
	it("keeps two letters of the name and the whole domain", () => {
		expect(maskEmail("joan.smith@gmail.com")).toBe("jo•••@gmail.com");
		expect(maskEmail("abc@outlook.com")).toBe("ab•••@outlook.com");
	});

	it("keeps only one letter of a very short name", () => {
		expect(maskEmail("al@x.org")).toBe("a•••@x.org");
		expect(maskEmail("a@x.org")).toBe("a•••@x.org");
	});

	it("hides everything when the address has no name part", () => {
		expect(maskEmail("not-an-email")).toBe("•••");
		expect(maskEmail("@example.com")).toBe("•••");
		expect(maskEmail("")).toBe("•••");
	});
});

describe("rankReaders", () => {
	it("ranks by books finished, with tied readers sharing a rank", () => {
		const board = rankReaders(
			[reader("one", 1, 10), reader("three", 3, 50), reader("twoLate", 2, 40), reader("twoEarly", 2, 20)],
			null,
		);
		expect(board.map((entry) => [entry.rank, entry.booksCompleted])).toEqual([
			[1, 3],
			[2, 2],
			[2, 2],
			[4, 1],
		]);
		// Within a tie, whoever got there first is listed first.
		expect(board[1].email).toBe("tw•••@example.com");
		expect(board.map((entry) => entry.email)).toEqual([
			"th•••@example.com",
			"tw•••@example.com",
			"tw•••@example.com",
			"on•••@example.com",
		]);
	});

	it("puts the earlier finisher first within a tie", () => {
		const board = rankReaders([reader("late", 2, 40, "late@x.com"), reader("early", 2, 20, "early@x.com")], "early");
		expect(board.map((entry) => entry.email)).toEqual(["early@x.com", "la•••@x.com"]);
	});

	it("shows the full email only on the viewer's own row", () => {
		const board = rankReaders([reader("me", 1, 5, "me.myself@gmail.com"), reader("other", 2, 1, "someone@gmail.com")], "me");
		expect(board).toEqual([
			{ rank: 1, email: "so•••@gmail.com", booksCompleted: 2, readingSeconds: 0, isYou: false },
			{ rank: 2, email: "me.myself@gmail.com", booksCompleted: 1, readingSeconds: 0, isYou: true },
		]);
	});

	it("masks every row for a visitor", () => {
		const board = rankReaders([reader("me", 1, 5, "me.myself@gmail.com")], null);
		expect(board).toEqual([{ rank: 1, email: "me•••@gmail.com", booksCompleted: 1, readingSeconds: 0, isYou: false }]);
	});

	it("adds total time without changing a tie or disclosing the internal id", () => {
		const board = rankReaders([reader("first", 2, 10), { ...reader("second", 2, 20), readingSeconds: 73_681 }], null);
		expect(board).toEqual([
			{ rank: 1, email: "fi•••@example.com", booksCompleted: 2, readingSeconds: 0, isYou: false },
			{ rank: 1, email: "se•••@example.com", booksCompleted: 2, readingSeconds: 73_681, isYou: false },
		]);
	});

	it("keeps only the top of the board", () => {
		const many = Array.from({ length: LEADERBOARD_SIZE + 20 }, (_, i) => reader(`r${i}`, i + 1, i));
		const board = rankReaders(many, null);
		expect(board).toHaveLength(LEADERBOARD_SIZE);
		expect(board[0].booksCompleted).toBe(LEADERBOARD_SIZE + 20);
		expect(board[LEADERBOARD_SIZE - 1].rank).toBe(LEADERBOARD_SIZE);
	});

	it("returns an empty board when no one has finished a book", () => {
		expect(rankReaders([], "me")).toEqual([]);
	});
});
