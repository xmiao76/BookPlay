import type { ReadingReport, ReadingSettings } from "../../shared/types";

export interface ReadingStatus {
	phase: "reading" | "idle" | "away";
	seconds: number;
}

/** A session is a series of uninterrupted foreground intervals. Use elapsed
 * time, never a count of timer callbacks (browsers can delay those). */
export function createReadingTimer(
	settings: ReadingSettings,
	serverTime: number,
	display: (status: ReadingStatus) => void,
	send: (report: ReadingReport) => Promise<boolean>,
) {
	const idleMs = settings.idleTimeoutSeconds * 1000;
	const syncMs = settings.syncIntervalSeconds * 1000;
	const offset = serverTime - Date.now();
	const now = () => Date.now() + offset;
	let accumulated = 0;
	let started: number | null = null;
	let idleAt = 0;
	let nextSync = 0;
	let savedThrough = 0;
	let timer: ReturnType<typeof setTimeout>;

	async function report(to: number, deadline: number) {
		if (started === null) return;
		// Repeat unacknowledged time on the next sync, bounded to two intervals.
		// The server deduplicates overlapping reports across all devices.
		const from = Math.max(started, savedThrough, to - 2 * syncMs);
		try {
			if (await send({ from, to, idleAt: deadline })) savedThrough = Math.max(savedThrough, to);
		} catch {
			// A disconnected reader can keep playing. The next sync covers a missed report.
		}
	}

	function sync(time: number) {
		// If activity extends the last reported deadline, renew by then, even
		// when the configured sync interval is longer than the idle timeout.
		nextSync = Math.min(time + syncMs, idleAt);
		void report(time, idleAt);
	}

	function pause(phase: "idle" | "away" = "away") {
		clearTimeout(timer);
		if (started !== null) {
			const end = Math.max(started, Math.min(now(), idleAt));
			void report(end, 0);
			accumulated += end - started;
			started = null;
		}
		display({ phase, seconds: Math.floor(accumulated / 1000) });
	}

	function tick() {
		if (started === null) return;
		const time = now();
		if (time >= idleAt) return pause("idle");
		if (time >= nextSync) sync(time);
		const elapsed = accumulated + time - started;
		display({ phase: "reading", seconds: Math.floor(elapsed / 1000) });
		timer = setTimeout(tick, Math.min(1000 - (elapsed % 1000), idleAt - time, nextSync - time));
	}

	function activity() {
		const time = now();
		// An input may arrive before the first timer callback after sleep.
		if (started !== null && time >= idleAt) pause("idle");
		idleAt = time + idleMs;
		if (started !== null) return;
		started = time;
		sync(time);
		tick();
	}

	return { activity, pause };
}
