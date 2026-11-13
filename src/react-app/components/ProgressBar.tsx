import { clamp01, formatPercent } from "../lib/format";

interface ProgressBarProps {
	/** 0..1 */
	value: number;
	/** Accessible name, e.g. "Story progress". */
	label: string;
	/** Print the percentage beside the bar. */
	showValue?: boolean;
	tone?: "forest" | "gold" | "rust";
	className?: string;
}

const FILL = { forest: "bg-forest", gold: "bg-gold", rust: "bg-rust" };

export function ProgressBar({
	value,
	label,
	showValue = false,
	tone = "forest",
	className,
}: ProgressBarProps) {
	const fraction = clamp01(value);
	return (
		<div className={`flex items-center gap-2 ${className ?? ""}`}>
			<div
				role="progressbar"
				aria-label={label}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(fraction * 100)}
				className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-ink/10"
			>
				<div
					className={`h-full rounded-full transition-[width] duration-500 ${FILL[tone]}`}
					style={{ width: `${fraction * 100}%` }}
				/>
			</div>
			{showValue ? (
				<span className="shrink-0 font-sans text-xs tabular-nums text-ink-faint">
					{formatPercent(fraction)}
				</span>
			) : null}
		</div>
	);
}
