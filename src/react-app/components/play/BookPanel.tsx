import type { BookSummary } from "../../../shared/types";
import { bookByline } from "../../lib/format";
import { BookCover } from "../BookCover";
import { IconButton } from "../Button";
import { PanelIcon } from "../icons";

/** Desktop-only side panel describing the book being played. */
export function BookPanel({ book, onClose }: { book: BookSummary; onClose: () => void }) {
	const byline = bookByline(book.author, book.publishedYear);
	return (
		<aside
			aria-label="About this book"
			className="flex w-80 shrink-0 flex-col overflow-y-auto border-r border-line bg-paper-deep/50 max-lg:hidden"
		>
			<div className="flex justify-end px-3 pt-2.5">
				<IconButton label="Hide book details" onClick={onClose}>
					<PanelIcon />
				</IconButton>
			</div>
			<div className="px-7 pb-10">
				<BookCover title={book.title} author={book.author} imageUrl={book.coverUrl} size="lg" decorative className="mx-auto" />
				<h2 className="mt-7 font-serif text-2xl leading-tight">{book.title}</h2>
				{byline ? <p className="mt-1.5 font-sans text-xs text-ink-faint">{byline}</p> : null}
				{book.description ? (
					<p className="mt-4 font-serif text-[15px] leading-relaxed whitespace-pre-line text-ink-soft text-pretty">
						{book.description}
					</p>
				) : null}
			</div>
		</aside>
	);
}
