import type { WorkflowStep } from "cloudflare:workers";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../env";
import { type ChatOptions, LlmError, OutputLimitError, type TextModel } from "../llm";
import { type PartCharacterNote } from "./cast";
import { generateCast } from "./cast-workflow";
import { matchProfiles, rankCandidates, selectRoles, shortlist, type Role } from "./roster";

vi.mock("cloudflare:workflows", () => ({ NonRetryableError: class NonRetryableError extends Error {} }));

const note = (name: string, aliases: string[] = [], importance = "major"): PartCharacterNote =>
	({ name, aliases, importance, description: "An observation about " + name });

describe("cast evidence", () => {
	it("ranks across the whole book and bounds the shortlist, aliases and chronological samples", () => {
		const parts = Array.from({ length: 201 }, (_, i) => [
			...Array.from({ length: 4 }, (_, n) => note(`Extra ${i}.${n}`, [], "minor")),
			note("Lead", ["L" + i]), note("lead"), ...(i > 180 ? [note("Late arrival")] : []),
		]);
		const ranked = rankCandidates(parts);
		const list = shortlist(ranked);
		expect(list).toHaveLength(100);
		expect(list[0]).toMatchObject({ name: "Lead", parts: 201 });
		expect(list[1].name).toBe("Late arrival");
		expect(list[0].aliases).toHaveLength(5);
		const cast = selectRoles(ranked, list);
		expect(cast).toHaveLength(20);
		expect(cast[0].notes).toHaveLength(12);
		expect(cast[0].notes[0].part).toBe(1);
		expect(cast[0].notes.at(-1)?.part).toBe(201);
	});

	it("merges confirmed identities, rejects invented IDs and removes ambiguous shared aliases", () => {
		const ranked = rankCandidates([[note("Jane", ["Captain", "Janey"]), note("Mai", ["Captain"])], [note("J. Smith")]]);
		const roles = selectRoles(ranked, [{ id: 900 }, { id: 1, also: [3] }, { id: 3 }, { id: 2 }]);
		expect(roles.map((role) => role.name)).toEqual(["Jane", "Mai"]);
		expect(roles[0].aliases).toEqual(["J. Smith", "Janey"]);
		expect(roles[1].aliases).toEqual([]);
		expect(roles[0].notes).toHaveLength(2);
		expect(() => selectRoles(ranked, [{ id: 99 }])).toThrow(/selection/);
		const profiles = [{ id: 2, name: "invented", summary: "second" }, { id: 1, summary: "first" }];
		expect(matchProfiles(roles, profiles)?.map((p) => [p.name, p.summary])).toEqual([["Jane", "first"], ["Mai", "second"]]);
		expect(matchProfiles(roles, profiles.slice(1))).toBeNull();
	});
});

const usage = { promptTokens: 100, completionTokens: 20, cachedTokens: 0 };
const cutoff = new OutputLimitError("example.com", "mock", usage);
const success = (characters: unknown[]) => ({ data: { characters }, usage });

describe("cast workflow", () => {
	let db: DatabaseSync;
	afterEach(() => db.close());

	function setup(large: boolean) {
		db = new DatabaseSync(":memory:");
		db.exec(readFileSync("migrations/0001_init.sql", "utf8"));
		db.exec("INSERT INTO books(id,title,source_key,created_at,updated_at) VALUES('book','Test','test',0,0)");
		const insert = db.prepare("INSERT INTO book_parts(book_id,idx,text,summary,characters_json) VALUES('book',?,'text',?,?)");
		for (let i = 0; i < (large ? 201 : 1); i++) {
			insert.run(i, "Summary ".repeat(100), JSON.stringify(Array.from({ length: 20 }, (_, n) => note("Name " + n))));
		}
		const env = { DB: { prepare(sql: string) {
			const query = db.prepare(sql);
			return { bind: (...args: (string | number | null)[]) => ({
				first: () => query.get(...args), all: () => ({ results: query.all(...args) }), run: () => query.run(...args),
			}) };
		} } } as unknown as Bindings;
		const step = { do: (_name: string, _config: unknown, fn: (ctx: {attempt: number}) => unknown) => fn({ attempt: 1 }) } as unknown as WorkflowStep;
		const json = vi.fn();
		const run = () => generateCast(step, env, "book", { model: "mock", json } as unknown as TextModel);
		return { run, json };
	}

	it("retains a single request for a small book", async () => {
		const { run, json } = setup(false);
		json.mockResolvedValueOnce(success([{ name: "Name 0" }]));
		expect(await run()).toHaveLength(1);
		expect(json).toHaveBeenCalledTimes(1);
	});

	it("changes tasks after a single cast cutoff, without doubling the request", async () => {
		const { run, json } = setup(false);
		json.mockRejectedValueOnce(cutoff).mockResolvedValueOnce(success([{ id: 2 }]))
			.mockResolvedValueOnce(success([{ id: 2, summary: "Lead" }]));
		expect((await run())[0].name).toBe("Name 1");
		expect(json.mock.calls.map(([opts]) => opts.maxTokens)).toEqual([32_000, 2_000, 6_000]);
	});

	it("skips the huge request and splits only a cut-off group, accounting for all calls", async () => {
		const { run, json } = setup(true);
		const batchSizes: number[] = [];
		json.mockResolvedValueOnce(success(Array.from({ length: 20 }, (_, i) => ({ id: i + 1 }))));
		json.mockImplementation(async (opts: ChatOptions) => {
			const roles: Role[] = JSON.parse(opts.messages[1].content).roles;
			batchSizes.push(roles.length);
			if (batchSizes.length === 2) throw cutoff;
			return success(roles.map((role) => ({ id: role.id, summary: role.name })).reverse());
		});
		const cast = await run();
		expect(cast).toHaveLength(20);
		expect(cast.every((member, n) => member.name === "Name " + n && member.profile.summary === member.name)).toBe(true);
		expect(batchSizes).toEqual([5, 5, 3, 2, 5, 5]);
		expect(json.mock.calls.every(([opts]) => opts.maxTokens <= 6000)).toBe(true);
		expect(db.prepare("SELECT count(*) AS n FROM usage_log WHERE kind='ingest-cast'").get()).toEqual({ n: 7 });
	});

	it("does not split or hide authentication failures", async () => {
		const { run, json } = setup(true);
		json.mockRejectedValueOnce(new LlmError("Access denied", 401));
		await expect(run()).rejects.toThrow(/Access denied/);
		expect(json).toHaveBeenCalledTimes(1);
	});
});
