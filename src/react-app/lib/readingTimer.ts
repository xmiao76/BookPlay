import type { ReadingSettings } from "../../shared/types";
import { createReadingSync, type SendReading, type SyncStatus } from "./readingSync";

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
	send: SendReading,
	options?: { id: string; onStatus: (status: SyncStatus) => void },
) {
	const idleMs = settings.idleTimeoutSeconds * 1000;
	const syncMs = settings.syncIntervalSeconds * 1000;
	// A system clock correction must not change the length of a session.
	// Some platforms suspend performance.now() during sleep. In that case
	// let the idle deadline expire before accepting the next gesture.
	let lastTick = Math.floor(performance.now());
	let lastWall = Date.now();
	let time = serverTime;
	function now() {
		const tick = Math.floor(performance.now());
		const wall = Date.now();
		const elapsed = tick - lastTick;
		time += wall - lastWall - elapsed >= idleMs ? wall - lastWall : elapsed;
		lastTick = tick;
		lastWall = wall;
		return time;
	}
	const reports = createReadingSync(syncMs, now, send, options);
	let accumulated = 0;
	let started: number | null = null;
	let idleAt = 0;
	let nextSync = 0;
	let reportedThrough = 0;
	let timer: ReturnType<typeof setTimeout>;

	function report(to: number, deadline: number) {
		if (started === null) return;
		reports.enqueue(Math.max(started, reportedThrough), to, deadline);
		reportedThrough = to;
	}

	function sync(time: number) {
		// If activity extends the last reported deadline, renew by then, even
		// when the configured sync interval is longer than the idle timeout.
		nextSync = Math.min(time + syncMs, idleAt);
		report(time, idleAt);
	}

	function pause(phase: "idle" | "away" = "away") {
		clearTimeout(timer);
		if (started !== null) {
			const end = Math.max(started, Math.min(now(), idleAt));
			report(end, 0);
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

	function dispose() {
		pause();
		reports.dispose();
	}

	return { activity, pause, retry: reports.flush, dispose };
}
