import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "forest" | "gold" | "rust";

const TONES: Record<BadgeTone, string> = {
	neutral: "border-line-strong bg-card text-ink-soft",
	forest: "border-forest/20 bg-forest-tint text-forest-deep",
	gold: "border-gold/40 bg-gold-tint text-gold-deep",
	rust: "border-rust/30 bg-rust-tint text-rust",
};

export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
	return (
		<span
			className={`inline-flex items-center rounded-full border px-2 py-0.5 font-sans text-[11px] font-medium leading-4 whitespace-nowrap ${TONES[tone]}`}
		>
			{children}
		</span>
	);
}
