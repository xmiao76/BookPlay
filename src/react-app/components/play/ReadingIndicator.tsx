import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth-context";
import { formatSessionTime } from "../../lib/format";
import type { SyncStatus } from "../../lib/readingSync";
import { createReadingTimer, type ReadingStatus } from "../../lib/readingTimer";

interface Props {
	id: string;
	serverTime: number;
	replyId?: string;
}

// Listen for gestures, not scroll events: the story scrolls itself while streaming.
const INPUTS = ["pointermove", "pointerdown", "wheel", "touchmove", "keydown", "input", "click"];
const foreground = () => document.visibilityState === "visible" && document.hasFocus();

/** Isolate the one-second clock from the conversation and its scroll effects. */
export function ReadingIndicator({ id, serverTime, replyId }: Props) {
	const settings = useAuth().config?.reading;
	const [status, setStatus] = useState<ReadingStatus>({ phase: "away", seconds: 0 });
	const [sync, setSync] = useState<SyncStatus>("saved");
	const onReply = useRef<() => void>(undefined);

	useEffect(() => {
		if (!settings) return;
		const clock = createReadingTimer(settings, serverTime, setStatus, (report) => api.reportReading(id, report), {
			id, onStatus: setSync,
		});
		const pause = () => clock.pause();
		const activity = () => {
			if (foreground()) clock.activity();
		};
		const visibility = () => foreground() ? clock.activity() : pause();
		const controller = new AbortController();
		const { signal } = controller;
		for (const input of INPUTS) window.addEventListener(input, activity, { signal, passive: true, capture: true });
		window.addEventListener("blur", pause, { signal });
		window.addEventListener("pagehide", pause, { signal });
		window.addEventListener("focus", activity, { signal });
		window.addEventListener("pageshow", activity, { signal });
		window.addEventListener("online", clock.retry, { signal });
		document.addEventListener("visibilitychange", visibility, { signal });
		// Skip React's development-only mount/cleanup probe.
		queueMicrotask(() => {
			if (signal.aborted) return;
			onReply.current = activity;
			activity();
			void clock.retry();
		});
		return () => {
			controller.abort();
			onReply.current = undefined;
			clock.dispose();
		};
	}, [id, serverTime, settings]);

	// One completed AI reply counts as activity, independent of token count.
	useEffect(() => {
		if (replyId) onReply.current?.();
	}, [replyId]);

	const reading = status.phase === "reading";
	const title = reading
		? `Time in this session. Pauses after ${settings?.idleTimeoutSeconds} seconds without activity or when you leave the page.`
		: status.phase === "idle" ? "Paused for inactivity. Interact with the story to resume." : "Paused while the book is in the background.";

	return (
		<span className="inline-flex shrink-0 flex-col items-center font-sans text-xs whitespace-nowrap">
			<span className={`inline-flex items-center gap-1.5 ${reading ? "text-forest" : "text-ink-faint"}`} title={title}>
				<span aria-hidden="true" className={`size-2 rounded-full ${reading ? "bg-forest" : "border border-ink-faint"}`} />
				<span role="status">{reading ? "Reading" : "Paused"}</span>
				<span role="timer" aria-label="Session reading time" className="font-medium tabular-nums">
					{formatSessionTime(status.seconds)}
				</span>
			</span>
			<span role="status" className="font-medium text-amber-800">
				{sync === "retrying" && "Retrying save…"}
				{sync === "incomplete" && "Some time unsaved"}
			</span>
		</span>
	);
}
