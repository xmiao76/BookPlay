import { READING_RETRY_MS, type ReadingReport } from "../../shared/types";

export type SendReading = (report: ReadingReport) => Promise<{ status: number; serverTime?: number }>;
export type SyncStatus = "saved" | "retrying" | "incomplete";

function shift(report: ReadingReport, delta: number): ReadingReport {
	return { from: report.from + delta, to: report.to + delta, idleAt: report.idleAt ? report.idleAt + delta : 0 };
}

/** Keep only timestamps in this tab. A reload can safely replay even a lost
 * acknowledgement because D1 only credits time after the last saved endpoint. */
function restore(key: string): ReadingReport[] {
	try {
		const saved: ReadingReport[] = JSON.parse(sessionStorage.getItem(key) ?? "[]");
		return saved.filter((r) => r && [r.from, r.to, r.idleAt].every(Number.isSafeInteger) && r.from < r.to);
	} catch {
		return [];
	}
}

export function createReadingSync(
	syncMs: number,
	now: () => number,
	send: SendReading,
	options?: { id: string; onStatus: (status: SyncStatus) => void },
) {
	const key = options && `bookplay:reading:${options.id}`;
	let queue = key ? restore(key) : [];
	let offset = 0;
	let busy = false;
	let disposed = false;
	let incomplete = false;
	let retry: ReturnType<typeof setTimeout>;
	let retryDelay = syncMs + 1000;
	let snapshot: string | null = null;

	function persist() {
		if (!key) return;
		try {
			// The last keepalive response can outlive its component. Never
			// overwrite a different queue created by reopening this story.
			if (disposed && sessionStorage.getItem(key) !== snapshot) return;
			const unsaved = queue.filter((r) => r.from < r.to);
			snapshot = unsaved.length ? JSON.stringify(unsaved) : null;
			if (snapshot) sessionStorage.setItem(key, snapshot);
			else sessionStorage.removeItem(key);
		} catch {
			// In private browsing or when storage is full, keep the in-memory queue.
		}
	}

	// Flush in order. Sending a newer interval first can advance D1's watermark
	// past older unsaved time. Never turn a gap between visits into reading time.
	async function flush() {
		if (busy || disposed || !queue.length) return;
		clearTimeout(retry);
		busy = true;
		let corrected = false;
		try {
			while (queue.length) {
				const report = queue[0];
				const start = now() + offset;
				if (start - report.to > READING_RETRY_MS) {
					incomplete = true;
					queue.shift();
					continue;
				}
				const { status, serverTime } = await send(start > report.to ? { ...report, sentAt: start } : report);
				const end = now() + offset;
				// Ignore ordinary network delay. Adjust the mapping to server time,
				// never the running stopwatch or the lengths of queued intervals.
				if (serverTime !== undefined && (serverTime < start || serverTime > end + 1000)) {
					const delta = serverTime < start ? serverTime - start : serverTime - end;
					offset += delta;
					queue = queue.map((r) => shift(r, delta));
				}
				if (status === 400 && !corrected && serverTime !== undefined) {
					corrected = true;
					continue;
				}
				if (status === 400) {
					// A permanently invalid report must not block all subsequent saves.
					incomplete = true;
				} else if (status !== 204) {
					break;
				}
				queue.shift();
				corrected = false;
				persist();
			}
		} catch {
			// Includes an offline browser or a response timeout. Retry the same interval.
		} finally {
			busy = false;
			persist();
			if (!disposed) {
				options?.onStatus(queue.length ? "retrying" : incomplete ? "incomplete" : "saved");
				// The next normal report usually retries first. Back off when paused.
				if (queue.length) {
					retry = setTimeout(flush, retryDelay);
					retryDelay = Math.min(retryDelay * 2, 300_000);
				} else {
					retryDelay = syncMs + 1000;
				}
			}
		}
	}

	function enqueue(from: number, to: number, idleAt: number) {
		// A delayed browser callback can cover more than the Worker's per-report limit.
		do {
			const end = Math.min(to, from + 2 * syncMs);
			const report = shift({ from, to: end, idleAt: end === to ? idleAt : 0 }, offset);
			const last = queue.at(-1);
			if (last && (!busy || queue.length > 1) && last.idleAt && last.to === report.from && report.to - last.from <= 2 * syncMs) {
				queue[queue.length - 1] = { ...report, from: last.from };
			} else {
				queue.push(report);
			}
			from = end;
		} while (from < to);
		persist();
		void flush();
	}

	function dispose() {
		disposed = true;
		clearTimeout(retry);
	}

	return { enqueue, flush, dispose };
}
