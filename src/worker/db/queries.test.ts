import { describe, expect, it } from "vitest";
import { type BookRow, coverUrl, STALE_STAGE_MS, toAdminBook, toBookSummary } from "./queries";

const NOW = 1_800_000_000_000;

const row = (overrides: Partial<BookRow> = {}): BookRow => ({
	id: "book-1",
	title: "The Time Machine",
	author: "H. G. Wells",
	description: null,
	published_year: "1895",
	language: "en",
	status: "ready",
	stage: null,
	progress: 100,
	error: null,
	attempt: 0,
	word_count: 32000,
	part_count: 12,
	plot_summary: null,
	style_notes: null,
	cover_key: null,
	source_key: "books/book-1/source.txt",
	created_at: NOW - 86_400_000,
	updated_at: NOW,
	...overrides,
});

describe("coverUrl", () => {
	it("is null without a cover", () => {
		expect(coverUrl("book-1", null)).toBeNull();
		expect(toBookSummary(row()).coverUrl).toBeNull();
	});

	it("carries the file name, so a new cover gets a new address", () => {
		const first = toBookSummary(row({ cover_key: "books/book-1/cover-1700000000000.svg" })).coverUrl;
		const second = toBookSummary(row({ cover_key: "books/book-1/cover-1700000099999.png" })).coverUrl;
		expect(first).toBe("/api/books/book-1/cover?v=cover-1700000000000.svg");
		expect(second).toBe("/api/books/book-1/cover?v=cover-1700000099999.png");
	});

	it("escapes what goes into the address", () => {
		expect(coverUrl("a/b c", "books/x/cover 1&2.svg")).toBe("/api/books/a%2Fb%20c/cover?v=cover%201%262.svg");
	});
});

describe("toAdminBook", () => {
	it("shows a ready book as busy while its cover is being drawn", () => {
		const drawing = row({ stage: "Drawing the cover", updated_at: NOW - 60_000 });
		expect(toAdminBook(drawing, NOW).stage).toBe("Drawing the cover");
	});

	it("stops showing a cover run that died as busy", () => {
		const abandoned = row({ stage: "Drawing the cover", updated_at: NOW - STALE_STAGE_MS - 1 });
		expect(toAdminBook(abandoned, NOW).stage).toBeNull();
	});

	it("never hides the stage of a book that is still being processed", () => {
		const slow = row({ status: "processing", stage: "Reading the book (3 of 12 parts)", progress: 20, updated_at: NOW - STALE_STAGE_MS * 3 });
		expect(toAdminBook(slow, NOW).stage).toBe("Reading the book (3 of 12 parts)");
	});

	it("passes a cover note through on a ready book", () => {
		expect(toAdminBook(row({ error: "The cover could not be drawn: The drawing has only 2 shapes." }), NOW)).toMatchObject({
			status: "ready",
			error: "The cover could not be drawn: The drawing has only 2 shapes.",
		});
	});
});
