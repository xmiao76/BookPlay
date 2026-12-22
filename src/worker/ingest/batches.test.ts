import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../env";
import { pendingBatch, startIngest } from "./batches";

describe("resumable book ingestion", () => {
	let db: DatabaseSync;
	let d1: D1Database;

	beforeEach(() => {
		db = new DatabaseSync(":memory:");
		db.exec(readFileSync("migrations/0001_init.sql", "utf8"));
		db.exec("INSERT INTO books(id,title,source_key,created_at,updated_at) VALUES ('book','Test','test',0,0)");
		d1 = {
			prepare(sql: string) {
				const query = db.prepare(sql);
				return { bind: (id: string, limit: number) => ({ all: () => ({ results: query.all(id, limit) }) }) };
			},
		} as unknown as D1Database;
	});
	afterEach(() => db.close());

	it("resumes a 72-part book at 50 saved parts and handles out-of-order results", async () => {
		const add = db.prepare("INSERT INTO book_parts(book_id,idx,text,summary) VALUES ('book',?,'text',?)");
		for (let i = 0; i < 72; i++) add.run(i, i < 50 ? "saved" : null);
		const save = db.prepare("UPDATE book_parts SET summary = 'done' WHERE idx = ?");
		const batches = [];
		for (;;) {
			const batch = await pendingBatch(d1, "book");
			batches.push(batch.indices);
			batch.indices.forEach((idx) => save.run(idx));
			if (!batch.more) break;
		}
		expect(batches.map((batch) => batch.length)).toEqual([8, 8, 6]);
		expect(batches.flat()).toEqual(Array.from({ length: 22 }, (_, i) => i + 50));
		expect(await pendingBatch(d1, "book")).toEqual({ indices: [], more: false });
		db.exec("UPDATE book_parts SET summary = NULL WHERE idx IN (2, 7, 10, 11, 17, 31, 41, 70)");
		expect(await pendingBatch(d1, "book")).toEqual({ indices: [2, 7, 10, 11, 17, 31, 41, 70], more: false });
	});

	it("reuses an existing successor on replay and surfaces a real queue failure", async () => {
		const create = vi.fn().mockRejectedValue(new Error("create failed"));
		const get = vi.fn().mockResolvedValueOnce({ status: async () => ({ status: "running" }) })
			.mockRejectedValueOnce(new Error("missing"));
		const env = { INGEST: { create, get } } as unknown as Bindings;
		await startIngest(env, "book", 3);
		expect(create).toHaveBeenCalledWith({ id: "book-3", params: { bookId: "book", attempt: 3 } });
		expect(get).toHaveBeenCalledWith("book-3");
		await expect(startIngest(env, "book", 4)).rejects.toThrow("create failed");
	});
});
