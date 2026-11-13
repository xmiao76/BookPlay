import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { countWords, normalizeBook } from "./normalize";
import { isHeadingLine, splitIntoParts } from "./split";

const sample = (name: string) => readFileSync(resolve(__dirname, "../../../samples", name), "utf8");

describe("normalizeBook", () => {
	const oz = normalizeBook(sample("The Wonderful Wizard of Oz.txt"));
	const time = normalizeBook(sample("The Time Machine.txt"));
	const alice = normalizeBook(sample("alice_in_wonderland.txt"));

	it("reads title and author from a Project Gutenberg header", () => {
		expect(oz.title).toBe("The Wonderful Wizard of Oz");
		expect(oz.author).toBe("L. Frank Baum");
		expect(time.title).toBe("The Time Machine");
		expect(time.author).toBe("H. G. Wells");
		expect(oz.language).toBe("en");
	});

	it("leaves title and author empty for plain text without a header", () => {
		expect(alice.title).toBeNull();
		expect(alice.author).toBeNull();
	});

	it("strips the Gutenberg licence, illustrations and table of contents", () => {
		const text = oz.paragraphs.map((p) => p.text).join("\n");
		expect(text).not.toMatch(/Project Gutenberg/i);
		expect(text).not.toMatch(/\[Illustration/);
		// The contents list named every chapter once; only the real heading remains.
		expect(text.match(/The Council with the Munchkins/g)).toHaveLength(1);
		expect(time.paragraphs.map((p) => p.text).join("\n")).not.toMatch(/Project Gutenberg/i);
	});

	it("joins hard-wrapped lines into flowing paragraphs", () => {
		const opening = oz.paragraphs.find((p) => p.text.startsWith("Dorothy lived in the midst"));
		expect(opening).toBeDefined();
		expect(opening!.text).not.toContain("\n");
		expect(opening!.text).toContain("with Uncle Henry, who was a farmer");
	});

	it("keeps the full story text", () => {
		expect(oz.wordCount).toBeGreaterThan(38000);
		expect(oz.wordCount).toBeLessThan(41500);
		expect(alice.wordCount).toBeGreaterThan(25000);
		expect(time.wordCount).toBeGreaterThan(31000);
	});

	it("detects Chinese text and counts it by characters", () => {
		const zh = normalizeBook("第一章 风雪\n\n话说天下大势，分久必合，合久必分。周末七国分争，并入于秦。\n\n及秦灭之后，楚、汉分争，又并入于汉。");
		expect(zh.language).toBe("zh");
		expect(countWords("天下大势分久必合")).toBe(5);
	});
});

describe("isHeadingLine", () => {
	it("recognises chapter-style headings", () => {
		for (const line of ["Chapter I", "CHAPTER XII", "Chapter 7. The Journey", "I.", "XIV.", "12", "Epilogue", "BOOK TWO", "第三章 夜", "Part One"]) {
			expect(isHeadingLine(line), line).toBe(true);
		}
	});

	it("does not mistake prose for headings", () => {
		for (const line of ["I am going home.", "Dorothy lived in the midst of the great Kansas prairies", "Part of the reason was the wind.", ""]) {
			expect(isHeadingLine(line), line).toBe(false);
		}
	});
});

describe("splitIntoParts", () => {
	const cases = [
		{ file: "The Wonderful Wizard of Oz.txt", minParts: 12, maxParts: 17, first: /Dorothy lived in the midst/ },
		{ file: "The Time Machine.txt", minParts: 10, maxParts: 14, first: /The Time Traveller/ },
		{ file: "alice_in_wonderland.txt", minParts: 8, maxParts: 12, first: /Alice was beginning to get very tired/ },
	];

	for (const { file, minParts, maxParts, first } of cases) {
		it(`splits ${file} into even, chapter-aligned parts`, () => {
			const book = normalizeBook(sample(file));
			const parts = splitIntoParts(book.paragraphs);

			expect(parts.length).toBeGreaterThanOrEqual(minParts);
			expect(parts.length).toBeLessThanOrEqual(maxParts);
			expect(parts.map((p) => p.idx)).toEqual(parts.map((_, i) => i));

			for (const part of parts) {
				expect(part.wordCount, `part ${part.idx} size`).toBeLessThanOrEqual(4400);
				expect(part.wordCount, `part ${part.idx} size`).toBeGreaterThan(600);
			}

			// Nothing is lost: the parts add up to (nearly) the whole book. Only a
			// short title page may be dropped.
			const total = parts.reduce((sum, p) => sum + p.wordCount, 0);
			expect(total).toBeGreaterThan(book.wordCount - 400);
			expect(total).toBeLessThanOrEqual(book.wordCount);

			expect(parts.some((p) => first.test(p.text))).toBe(true);
			expect(parts[0].title).toBeTruthy();
		});
	}

	it("splits text that has no chapter headings", () => {
		const paragraphs = Array.from({ length: 120 }, (_, i) => {
			const text = `Paragraph ${i} ` + "word ".repeat(99).trim() + ".";
			return { text, lines: [text] };
		});
		const parts = splitIntoParts(paragraphs);
		expect(parts.length).toBeGreaterThanOrEqual(4);
		// "Paragraph N" (2 words) + 99 x "word" = 101 words per paragraph.
		expect(parts.reduce((sum, p) => sum + p.wordCount, 0)).toBe(120 * 101);
	});
});
