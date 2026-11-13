import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { ArrowUpIcon, ItalicIcon } from "../icons";

interface ComposerProps {
	value: string;
	onChange: (text: string) => void;
	onSend: () => void;
	/** A turn is being written (or the story cannot take input yet). */
	disabled: boolean;
}

/**
 * Where the player types their turn. Enter sends, Shift+Enter adds a line, and
 * Ctrl/Cmd+I wraps the selection in *asterisks* to mark it as an action.
 */
export function Composer({ value, onChange, onSend, disabled }: ComposerProps) {
	const ref = useRef<HTMLTextAreaElement>(null);
	// Disabling the textarea drops focus; remember to give it back afterwards.
	const refocusRef = useRef(false);

	// Grow with the text (CSS caps the height and scrolls beyond it).
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight}px`;
	}, [value]);

	useEffect(() => {
		if (!disabled && refocusRef.current) {
			refocusRef.current = false;
			ref.current?.focus();
		}
	}, [disabled]);

	const canSend = !disabled && value.trim() !== "";

	function submit() {
		if (!canSend) return;
		refocusRef.current = document.activeElement === ref.current;
		onSend();
	}

	/** Wraps the selection in asterisks, or inserts `**` with the caret between them. */
	function markAction() {
		const el = ref.current;
		if (!el || disabled) return;
		const start = el.selectionStart;
		const end = el.selectionEnd;
		el.setRangeText(`*${el.value.slice(start, end)}*`, start, end, "preserve");
		el.focus();
		el.setSelectionRange(start + 1, end + 1);
		onChange(el.value);
	}

	function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
		if (event.nativeEvent.isComposing) return;
		const modifier = event.ctrlKey || event.metaKey;
		if (modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "i") {
			event.preventDefault();
			markAction();
			return;
		}
		if (event.key === "Enter" && !event.shiftKey && !modifier && !event.altKey) {
			event.preventDefault();
			submit();
		}
	}

	return (
		<div className="border-t border-line bg-paper px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
			<form
				className="mx-auto w-full max-w-3xl"
				onSubmit={(event) => {
					event.preventDefault();
					submit();
				}}
			>
				<div
					className={`flex items-end gap-1 rounded-2xl border bg-card py-1.5 pr-1.5 pl-4 shadow-soft transition-colors has-[textarea:focus-visible]:border-forest has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-forest ${disabled ? "border-line opacity-70" : "border-line-strong"}`}
				>
					<textarea
						ref={ref}
						rows={1}
						value={value}
						disabled={disabled}
						onChange={(event) => onChange(event.target.value)}
						onKeyDown={onKeyDown}
						placeholder="Say or do something…"
						aria-label="Your turn"
						aria-keyshortcuts="Control+I Meta+I"
						enterKeyHint="send"
						className="max-h-48 min-h-9 flex-1 resize-none self-center overflow-y-auto bg-transparent py-1.5 font-serif text-[1.05rem] leading-relaxed text-ink outline-none placeholder:text-ink-faint/80 placeholder:italic disabled:cursor-not-allowed"
					/>
					<button
						type="button"
						aria-label="Mark as action (Ctrl+I)"
						title="Mark as action (Ctrl+I)"
						disabled={disabled}
						// Keep the text selection: don't let the press move focus off the textarea.
						onMouseDown={(event) => event.preventDefault()}
						onClick={markAction}
						className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-ink-faint transition-colors hover:bg-ink/5 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
					>
						<ItalicIcon />
					</button>
					<button
						type="submit"
						aria-label="Send"
						title="Send"
						disabled={!canSend}
						className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-forest text-paper transition-colors hover:bg-forest-deep disabled:cursor-not-allowed disabled:bg-ink/15 disabled:text-ink-faint"
					>
						<ArrowUpIcon />
					</button>
				</div>
				<p className="mt-1.5 px-1 font-sans text-[11px] text-ink-faint max-sm:hidden">
					Enter to send · Shift+Enter for a new line · Ctrl/⌘+I marks an{" "}
					<em className="font-serif">*action*</em>
				</p>
			</form>
		</div>
	);
}
