export function Spinner({ className }: { className?: string }) {
	return (
		<span
			aria-hidden="true"
			className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${className ?? "size-4"}`}
		/>
	);
}

/** Centred placeholder for a page or panel that is still loading. */
export function PageLoading({
	label = "Loading…",
	fullScreen = false,
}: {
	label?: string;
	fullScreen?: boolean;
}) {
	return (
		<div
			role="status"
			className={`flex flex-col items-center justify-center gap-3 text-ink-faint ${fullScreen ? "min-h-dvh" : "py-20"}`}
		>
			<Spinner className="size-5" />
			<p className="font-serif text-sm italic">{label}</p>
		</div>
	);
}
