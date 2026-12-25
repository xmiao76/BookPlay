import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createReadingTimer } from "../../react-app/lib/readingTimer";
import { listCompletedReaders } from "../db/queries";
import type { Bindings } from "../env";
import { ApiFault } from "./http";
import { readingSettings, readingWindows, recordReadingTime } from "./reading-time";

const settings = readingSettings({});
const midnight = Date.UTC(2026, 11, 22);

describe("reading settings and reports", () => {
	it("accepts numeric strings and falls back on out-of-range values", () => {
		expect(settings).toEqual({ idleTimeoutSeconds: 120, syncIntervalSeconds: 30 });
		expect(readingSettings({ READING_IDLE_TIMEOUT_SECONDS: "180", READING_SYNC_INTERVAL_SECONDS: 60 }))
			.toEqual({ idleTimeoutSeconds: 180, syncIntervalSeconds: 60 });
		expect(readingSettings({ READING_IDLE_TIMEOUT_SECONDS: -1, READING_SYNC_INTERVAL_SECONDS: 10000 })).toEqual(settings);
	});

	it("rejects reversed, excessive, stale, future and malformed reports", () => {
		for (const [start, end, idleAt] of [[1, 0, 0], [-60_001, 0, 0], [-400_000, -399_000, 0], [0, 10_001, 0],
			[-1.5, 0, 0], [0, 0, midnight + 120_001], [0, 0, -1], [NaN, 0, 0]]) {
			expect(() => readingWindows({ from: midnight + start, to: midnight + end, idleAt }, settings, midnight)).toThrow();
		}
	});

	it("accepts small clock differences but clips future credit before splitting UTC days", () => {
		expect(readingWindows({ from: midnight - 30_000, to: midnight + 1, idleAt: 0 }, settings, midnight - 1))
			.toEqual([{ from: midnight - 30_000, to: midnight - 1, activeUntil: 0 }]);
		expect(readingWindows({ from: midnight + 5000, to: midnight + 5000, idleAt: midnight + 125_000 }, settings, midnight))
			.toEqual([{ from: midnight, to: midnight, activeUntil: midnight + 40_000 }]);
	});

	it("allows a delayed interval only with a fresh send time and a bounded original duration and age", () => {
		const to = midnight - 3_600_000;
		const valid = { from: to - 30_000, to, idleAt: 0, sentAt: midnight };
		expect(readingWindows(valid, settings, midnight)).toEqual([{ from: to - 30_000, to, activeUntil: 0 }]);
		for (const changed of [{ sentAt: to - 1 }, { sentAt: midnight + 10_001 }, { sentAt: null }, { from: to - 60_001 },
			{ from: midnight - 86_401_000, to: midnight - 86_400_001 }]) {
			expect(() => readingWindows({ ...valid, ...changed } as typeof valid, settings, midnight)).toThrow();
		}
	});
});

// Use real SQLite for the migration, conflict handling and leaderboard query.
describe("daily reading totals", () => {
	let db: DatabaseSync;
	let env: Bindings;
	beforeEach(() => {
		db = new DatabaseSync(":memory:");
		for (const name of ["0001_init", "0002_reading_time_daily"]) {
			db.exec(readFileSync(`migrations/${name}.sql`, "utf8"));
		}
		db.exec("INSERT INTO users (id, email, name, created_at) VALUES ('u', 'reader@example.com', 'Reader', 0)");
		const DB = {
			prepare(sql: string) {
				const stmt = db.prepare(sql);
				return {
					bind: (...args: unknown[]) => ({
						run: () => stmt.run(Object.fromEntries(args.map((v, i) => [i + 1, v]))),
					}),
					all: () => ({ results: stmt.all() }),
				};
			},
			batch: (stmts: { run(): void }[]) => stmts.forEach((stmt) => stmt.run()),
		};
		env = { DB } as unknown as Bindings;
	});
	afterEach(() => { db.close(); vi.useRealTimers(); });

	const save = (a: number, b: number, active = false) => {
		const from = midnight + a * 1000;
		const to = midnight + b * 1000;
		return recordReadingTime(env, "u", { from, to, idleAt: active ? to + 120_000 : 0 }, Math.max(to, midnight));
	};
	const rows = () => db.prepare("SELECT reading_date, active_ms, active_until FROM reading_time_daily ORDER BY reading_date").all();

	it.each([1, 30_000, -360_000])("credits a full hour when the initial timer clock is off by %i ms", async (skew) => {
		vi.useFakeTimers({ now: midnight + 600_000 });
		const errors: number[] = [];
		const display = vi.fn();
		const timer = createReadingTimer(settings, Date.now() + skew, display, async (report) => {
			const serverTime = Date.now();
			try {
				await recordReadingTime(env, "u", report, serverTime);
				return { status: 204, serverTime };
			} catch (e) {
				if (!(e instanceof ApiFault)) throw e;
				errors.push(e.status);
				return { status: e.status, serverTime };
			}
		});
		for (let minute = 0; minute < 60; minute++) {
			timer.activity();
			await vi.advanceTimersByTimeAsync(60_000);
		}
		timer.pause();
		await vi.advanceTimersByTimeAsync(1);
		expect(errors).toEqual(skew === 1 ? [] : [400]);
		expect(display).toHaveBeenLastCalledWith({ phase: "away", seconds: 3600 });
		expect(rows()).toEqual([{ reading_date: "2026-12-22", active_ms: 3_600_000, active_until: 0 }]);
	});

	it("deduplicates overlapping devices, retries and late reports, preserving gaps", async () => {
		await save(0, 30, true);
		await save(10, 40, true);
		await save(10, 40, true);
		await save(5, 20);
		expect(rows()[0]).toMatchObject({ active_ms: 40_000, active_until: midnight + 80_000 });
		await save(55, 63);
		await save(10, 40, true);
		expect(rows()).toEqual([{ reading_date: "2026-12-22", active_ms: 48_000, active_until: 0 }]);
	});

	it("allows a closing report to arrive after the next session starts", async () => {
		await save(35, 35, true);
		await save(0, 30);
		expect(rows()[0]).toMatchObject({ active_ms: 30_000, active_until: midnight + 75_000 });
	});

	it("splits at UTC midnight and adds the days once regardless of book count", async () => {
		db.exec(`
			INSERT INTO books (id,title,source_key,created_at,updated_at) VALUES ('a','A','a',0,0), ('b','B','b',0,0);
			INSERT INTO playthroughs (id,user_id,book_id,player_name,mode,status,created_at,last_message_at)
			VALUES ('1','u','a','A','arc','completed',0,1), ('2','u','a','A','arc','completed',0,2),
			       ('3','u','b','B','arc','completed',0,3);`);
		expect((await listCompletedReaders(env))[0]).toMatchObject({ books: 2, readingSeconds: 0 });
		await save(-12, 18, true);
		await save(-12, 18, true);
		await save(18, 21);
		expect(rows()).toEqual([
			{ reading_date: "2026-12-21", active_ms: 12_000, active_until: 0 },
			{ reading_date: "2026-12-22", active_ms: 21_000, active_until: 0 },
		]);
		expect((await listCompletedReaders(env))[0]).toMatchObject({ books: 2, readingSeconds: 33 });
		db.exec("DELETE FROM users WHERE id='u'");
		expect(rows()).toEqual([]);
	});
});
