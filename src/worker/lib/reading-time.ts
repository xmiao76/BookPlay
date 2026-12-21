import type { ReadingReport, ReadingSettings } from "../../shared/types";
import type { Bindings } from "../env";
import { badRequest } from "./http";

const DAY_MS = 86_400_000;

function seconds(value: string | number | undefined, fallback: number, max: number): number {
	const n = Number(value);
	return Number.isInteger(n) && n > 0 && n <= max ? n : fallback;
}

export function readingSettings(env: Pick<Bindings, "READING_IDLE_TIMEOUT_SECONDS" | "READING_SYNC_INTERVAL_SECONDS">): ReadingSettings {
	return {
		idleTimeoutSeconds: seconds(env.READING_IDLE_TIMEOUT_SECONDS, 120, 3600),
		syncIntervalSeconds: seconds(env.READING_SYNC_INTERVAL_SECONDS, 30, 300),
	};
}

/** Validate before touching D1. The client can repeat the preceding sync window after a lost report. */
export function readingWindows(report: ReadingReport, settings: ReadingSettings, now: number) {
	const { from, to, idleAt } = report ?? {};
	const sync = settings.syncIntervalSeconds * 1000;
	if (
		![from, to, idleAt].every(Number.isSafeInteger) ||
		from > to || to - from > 2 * sync ||
		to > now || to < now - Math.max(300_000, 2 * sync) ||
		(idleAt !== 0 && (idleAt <= to || idleAt - to > settings.idleTimeoutSeconds * 1000))
	) {
		throw badRequest("Invalid reading interval.");
	}

	// A missed pause (e.g. browser killed) cannot leave a reader active forever.
	const activeUntil = Math.min(idleAt, to + sync + 10_000);
	const midnight = Math.floor(to / DAY_MS) * DAY_MS;
	const windows = [];
	if (from < midnight) {
		windows.push({ from, to: midnight, activeUntil: 0 });
	}
	windows.push({ from: Math.max(from, midnight), to, activeUntil });
	return windows;
}

// Each write claims only the part past the last credited instant, even for
// simultaneous devices. A zero-length "started" signal updates presence only,
// so it cannot consume the closing report still in flight from another tab.
const SAVE_READING_TIME = `
	INSERT INTO reading_time_daily
		(user_id, reading_date, active_ms, last_counted_at, status_at, active_until)
	VALUES (?1, ?2, ?4 - ?3, CASE WHEN ?4 > ?3 THEN ?4 ELSE 0 END, ?4, ?5)
	ON CONFLICT(user_id, reading_date) DO UPDATE SET
		active_ms = active_ms + MAX(0, excluded.last_counted_at - MAX(last_counted_at, ?3)),
		last_counted_at = MAX(last_counted_at, excluded.last_counted_at),
		active_until = CASE WHEN excluded.status_at >= status_at THEN excluded.active_until ELSE active_until END,
		status_at = MAX(status_at, excluded.status_at)`;

export async function recordReadingTime(env: Bindings, userId: string, report: ReadingReport, now: number) {
	const windows = readingWindows(report, readingSettings(env), now);
	const statements = windows.map(({ from, to, activeUntil }) => {
		const day = new Date(from).toISOString().slice(0, 10);
		return env.DB.prepare(SAVE_READING_TIME).bind(userId, day, from, to, activeUntil);
	});
	if (statements.length === 1) await statements[0].run();
	else await env.DB.batch(statements);
}
