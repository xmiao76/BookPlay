import { ButtonLink } from "../Button";

/** Closing card shown in place of the composer once the story is complete. */
export function EndCard({ bookId, bookTitle }: { bookId: string; bookTitle: string }) {
	return (
		<section
			aria-label="The End"
			className="mx-auto mt-4 w-full max-w-md animate-rise rounded-2xl border border-line bg-card px-6 py-9 text-center shadow-soft"
		>
			{/* A printer's flourish: rule, diamond, rule. */}
			<svg
				viewBox="0 0 120 12"
				aria-hidden="true"
				focusable="false"
				className="mx-auto h-3 w-28 text-gold"
			>
				<path d="M4 6h44M72 6h44" stroke="currentColor" strokeWidth="1" />
				<path d="M60 1.5 65 6l-5 4.5L55 6z" fill="currentColor" />
			</svg>
			<h2 className="mt-4 font-serif text-3xl italic">The End</h2>
			<p className="mx-auto mt-2 max-w-xs font-serif text-[15px] text-ink-soft text-pretty">
				You've reached the close of your telling of {bookTitle}.
			</p>
			<ButtonLink to={`/books/${bookId}?tab=playthroughs`} variant="primary" className="mt-6">
				Back to the book
			</ButtonLink>
		</section>
	);
}
