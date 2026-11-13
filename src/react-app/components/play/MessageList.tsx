import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChatItem, TurnFailure } from "../../lib/playSession";
import { Button } from "../Button";
import { ArrowDownIcon } from "../icons";
import { Notice } from "../Notice";
import { MessageItem } from "./MessageItem";

/** Within this many pixels of the end counts as "reading the latest". */
const NEAR_BOTTOM_PX = 120;

interface MessageListProps {
	items: ChatItem[];
	/** Show the "writing…" indicator (a turn has started but no text has arrived). */
	writing: boolean;
	/** A turn is in flight: screen readers wait for it to finish before reading it out. */
	busy: boolean;
	failure: TurnFailure | null;
	onRetry: () => void;
	/** Bump to jump to the end regardless of scroll position (the player just sent). */
	pinSignal: number;
	/** Rendered after the last message (the closing card). */
	children?: ReactNode;
}

function WritingIndicator() {
	return (
		<div role="status" className="flex items-center gap-2.5 px-1 sm:px-6">
			<span aria-hidden="true" className="flex gap-1">
				<span className="size-1.5 animate-writing rounded-full bg-ink-faint" />
				<span className="size-1.5 animate-writing rounded-full bg-ink-faint [animation-delay:180ms]" />
				<span className="size-1.5 animate-writing rounded-full bg-ink-faint [animation-delay:360ms]" />
			</span>
			<span className="font-serif text-sm text-ink-faint italic">writing…</span>
		</div>
	);
}

/**
 * The scrolling conversation. It follows new text only while the reader is
 * already near the end; if they have scrolled up to reread, it stays put and
 * offers a "Latest" button instead.
 */
export function MessageList({
	items,
	writing,
	busy,
	failure,
	onRetry,
	pinSignal,
	children,
}: MessageListProps) {
	const scrollRef = useRef<HTMLDivElement>(null);
	const followRef = useRef(true);
	const [away, setAway] = useState(false);

	function onScroll() {
		const el = scrollRef.current;
		if (!el) return;
		const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
		followRef.current = near;
		setAway(!near);
	}

	function jumpToLatest() {
		const el = scrollRef.current;
		if (!el) return;
		followRef.current = true;
		el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
	}

	// The player's own message always brings the view back to the end.
	useLayoutEffect(() => {
		followRef.current = true;
	}, [pinSignal]);

	// Follow whatever was just added. Runs before paint, so there is no flicker.
	useLayoutEffect(() => {
		const el = scrollRef.current;
		if (el && followRef.current) el.scrollTop = el.scrollHeight;
	}, [items, writing, failure, children, pinSignal]);

	// The viewport itself changes height when the composer grows or the window resizes.
	useEffect(() => {
		const el = scrollRef.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			if (followRef.current) el.scrollTop = el.scrollHeight;
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, []);

	return (
		<div className="relative min-h-0 flex-1">
			<div ref={scrollRef} onScroll={onScroll} className="h-full overflow-y-auto overscroll-contain">
				<div
					role="log"
					aria-label="Story"
					aria-live="polite"
					aria-busy={busy || undefined}
					className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-8 pb-10 sm:px-6"
				>
					{items.map((item) => (
						<MessageItem
							key={item.key}
							kind={item.kind}
							speakerName={item.speakerName}
							content={item.content}
							unsent={item.unsent}
						/>
					))}
					{writing ? <WritingIndicator /> : null}
					{failure ? (
						<Notice
							tone="error"
							action={
								failure.retry ? (
									<Button size="sm" onClick={onRetry}>
										Try again
									</Button>
								) : undefined
							}
						>
							{failure.message}
						</Notice>
					) : null}
					{children}
				</div>
			</div>

			{away ? (
				<div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
					<button
						type="button"
						onClick={jumpToLatest}
						className="pointer-events-auto inline-flex h-8 animate-rise items-center gap-1.5 rounded-full border border-line-strong bg-card pr-3.5 pl-3 font-sans text-xs font-medium text-ink-soft shadow-soft hover:text-ink"
					>
						<ArrowDownIcon className="size-3.5" />
						Latest
					</button>
				</div>
			) : null}
		</div>
	);
}
