import type { ReactNode } from "react";

type Tone = "info" | "error" | "success";

const TONES: Record<Tone, string> = {
	info: "border-line-strong bg-card text-ink-soft",
	error: "border-rust/30 bg-rust-tint text-rust",
	success: "border-forest/25 bg-forest-tint text-forest-deep",
};

interface NoticeProps {
	tone?: Tone;
	title?: string;
	children: ReactNode;
	/** A button or link shown beside the message. */
	action?: ReactNode;
	className?: string;
}

/** Inline message. Errors are announced immediately, everything else politely. */
export function Notice({ tone = "info", title, children, action, className }: NoticeProps) {
	return (
		<div
			role={tone === "error" ? "alert" : "status"}
			className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border px-4 py-3 font-sans text-sm ${TONES[tone]} ${className ?? ""}`}
		>
			<div className="min-w-0">
				{title ? <p className="font-semibold">{title}</p> : null}
				<div className="text-pretty">{children}</div>
			</div>
			{action ? <div className="shrink-0">{action}</div> : null}
		</div>
	);
}

interface EmptyStateProps {
	title: string;
	children?: ReactNode;
	action?: ReactNode;
}

/** A quiet centred block for "nothing here yet". */
export function EmptyState({ title, children, action }: EmptyStateProps) {
	return (
		<div className="rounded-xl border border-dashed border-line-strong px-6 py-12 text-center">
			<h3 className="font-serif text-xl text-ink">{title}</h3>
			{children ? (
				<p className="mx-auto mt-2 max-w-md font-serif text-[15px] text-ink-soft text-pretty">
					{children}
				</p>
			) : null}
			{action ? <div className="mt-5 flex justify-center">{action}</div> : null}
		</div>
	);
}
