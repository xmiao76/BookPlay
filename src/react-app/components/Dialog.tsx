import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { IconButton } from "./Button";
import { CloseIcon } from "./icons";

interface DialogProps {
	title: string;
	/** Called for Esc, the close button and a click on the backdrop. */
	onClose: () => void;
	children: ReactNode;
	/** Action row pinned under the scrolling body. */
	footer?: ReactNode;
	size?: "sm" | "md";
}

/**
 * Modal built on the native <dialog>, so the focus trap, Esc handling and the
 * inert page behind it come from the browser. Render it to open it; unmount it
 * to close. Focus starts on the element marked `data-autofocus`, if any, and
 * returns to whatever opened the dialog.
 */
export function Dialog({ title, onClose, children, footer, size = "md" }: DialogProps) {
	const ref = useRef<HTMLDialogElement>(null);
	const titleId = useId();

	// A layout effect, so that on unmount the dialog is closed while it is still
	// in the document; that is what lets the browser hand focus back to the opener.
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		if (!el.open) el.showModal();
		el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
		return () => {
			if (el.open) el.close();
		};
	}, []);

	return (
		<dialog
			ref={ref}
			aria-labelledby={titleId}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
			// The browser can still close a dialog on its own (a second Esc); keep state in step.
			onClose={(event) => {
				if (!event.currentTarget.open) onClose();
			}}
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
			className={`m-auto w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-line bg-card p-0 text-ink shadow-dialog backdrop:bg-ink/45 ${size === "sm" ? "max-w-md" : "max-w-xl"}`}
		>
			<div className="flex max-h-[calc(100dvh-2rem)] flex-col">
				<header className="flex items-center justify-between gap-4 border-b border-line py-3 pr-3 pl-5">
					<h2 id={titleId} className="font-serif text-xl">
						{title}
					</h2>
					<IconButton label="Close dialog" onClick={onClose}>
						<CloseIcon />
					</IconButton>
				</header>
				<div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
				{footer ? (
					<footer className="flex flex-wrap justify-end gap-2 border-t border-line bg-paper/60 px-5 py-3">
						{footer}
					</footer>
				) : null}
			</div>
		</dialog>
	);
}
