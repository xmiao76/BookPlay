import { useState } from "react";
import { Link } from "react-router";
import type { AdminBook, BookStatus } from "../../../shared/types";
import { api, toApiError } from "../../lib/api";
import { BOOK_STATUS_LABEL, formatNumber } from "../../lib/format";
import { Badge, type BadgeTone } from "../Badge";
import { BookCover } from "../BookCover";
import { Button } from "../Button";
import { ConfirmDialog } from "../ConfirmDialog";
import { EmptyState, Notice } from "../Notice";
import { ProgressBar } from "../ProgressBar";
import { EditBookDialog } from "./EditBookDialog";

const STATUS_TONE: Record<BookStatus, BadgeTone> = {
	queued: "neutral",
	processing: "gold",
	ready: "forest",
	failed: "rust",
};

/** Six columns from `md` up; below that each row stacks into a card. */
const COLUMNS =
	"md:grid md:grid-cols-[minmax(0,2.2fr)_6.5rem_minmax(0,1.5fr)_3.5rem_5.5rem_15.5rem] md:items-center md:gap-4";

interface BooksTableProps {
	books: AdminBook[];
	onChanged: (book: AdminBook) => void;
	onDeleted: (id: string) => void;
}

interface BookRowProps {
	book: AdminBook;
	retrying: boolean;
	/** The request to start a new cover is on its way. */
	startingCover: boolean;
	onRetry: () => void;
	onNewCover: () => void;
	onEdit: () => void;
	onDelete: () => void;
}

function BookRow({ book, retrying, startingCover, onRetry, onNewCover, onEdit, onDelete }: BookRowProps) {
	const working = book.status === "queued" || book.status === "processing";
	// A ready book has a stage only while its cover is being redrawn.
	const drawingCover = book.status === "ready" && book.stage !== null;
	const stage =
		book.stage ?? (book.status === "ready" ? "Complete" : working ? "Waiting to start" : "Stopped");

	return (
		<div role="row" className={`px-4 py-4 ${COLUMNS}`}>
			<div role="cell" className="flex min-w-0 items-center gap-3">
				{book.status === "ready" ? (
					<BookCover title={book.title} author={book.author} imageUrl={book.coverUrl} size="sm" decorative className="w-9" />
				) : null}
				<div className="min-w-0">
					{book.status === "ready" ? (
						<Link
							to={`/books/${book.id}`}
							className="font-serif text-[1.05rem] leading-snug text-ink underline decoration-line-strong underline-offset-4 hover:decoration-forest"
						>
							{book.title}
						</Link>
					) : (
						<span className="font-serif text-[1.05rem] leading-snug text-ink">{book.title}</span>
					)}
					<p className="truncate font-sans text-xs text-ink-faint">
						{book.author ?? "Unknown author"} · {formatNumber(book.wordCount)} words
					</p>
				</div>
			</div>

			<div role="cell" className="max-md:mt-2">
				<Badge tone={STATUS_TONE[book.status]}>{BOOK_STATUS_LABEL[book.status]}</Badge>
			</div>

			<div role="cell" className="min-w-0 max-md:mt-3">
				<p className="truncate font-sans text-xs text-ink-soft">{stage}</p>
				<ProgressBar
					value={book.progress / 100}
					label={`Processing progress for ${book.title}`}
					showValue
					tone={book.status === "failed" ? "rust" : drawingCover ? "gold" : book.status === "ready" ? "forest" : "gold"}
					className="mt-1"
				/>
			</div>

			<div role="cell" className="font-sans text-sm tabular-nums text-ink-soft max-md:mt-3 md:text-right">
				<span className="text-ink-faint md:hidden">Parts: </span>
				{formatNumber(book.partCount)}
			</div>

			<div role="cell" className="font-sans text-sm tabular-nums text-ink-soft md:text-right">
				<span className="text-ink-faint md:hidden">Characters: </span>
				{formatNumber(book.characterCount)}
			</div>

			<div role="cell" className="flex flex-wrap gap-1.5 max-md:mt-3 md:justify-end">
				{book.status === "failed" ? (
					<Button size="sm" busy={retrying} onClick={onRetry}>
						Retry
					</Button>
				) : null}
				{book.status === "ready" ? (
					<Button size="sm" variant="ghost" busy={startingCover || drawingCover} onClick={onNewCover}>
						New cover
					</Button>
				) : null}
				<Button size="sm" variant="ghost" onClick={onEdit}>
					Edit
				</Button>
				<Button size="sm" variant="quietDanger" onClick={onDelete}>
					Delete
				</Button>
			</div>

			{book.status === "failed" && book.error ? (
				<div role="cell" className="mt-3 md:col-span-6 md:mt-0">
					<p className="rounded-md bg-rust-tint px-3 py-2 font-sans text-xs text-rust [overflow-wrap:anywhere]">
						{book.error}
					</p>
				</div>
			) : null}
			{/* On a ready book this is only a note, such as a cover that could not be drawn. */}
			{book.status === "ready" && book.error && !drawingCover ? (
				<div role="cell" className="mt-3 md:col-span-6 md:mt-0">
					<p className="rounded-md bg-paper-deep px-3 py-2 font-sans text-xs text-ink-soft [overflow-wrap:anywhere]">
						{book.error}
					</p>
				</div>
			) : null}
		</div>
	);
}

/** Every book with its processing state, and the Retry / New cover / Edit / Delete actions. */
export function BooksTable({ books, onChanged, onDeleted }: BooksTableProps) {
	const [editing, setEditing] = useState<AdminBook | null>(null);
	const [deleteTarget, setDeleteTarget] = useState<AdminBook | null>(null);
	const [deleting, setDeleting] = useState(false);
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const [retryingId, setRetryingId] = useState<string | null>(null);
	const [retryError, setRetryError] = useState<string | null>(null);
	const [coverId, setCoverId] = useState<string | null>(null);

	/** Starts a new cover. The drawing runs in the background; the page polls until the book's stage clears. */
	async function newCover(book: AdminBook) {
		setCoverId(book.id);
		setRetryError(null);
		try {
			const { book: updated } = await api.adminNewCover(book.id);
			onChanged(updated);
		} catch (err) {
			setRetryError(`Couldn't start a new cover for "${book.title}": ${toApiError(err).message}`);
		} finally {
			setCoverId(null);
		}
	}

	async function retry(book: AdminBook) {
		setRetryingId(book.id);
		setRetryError(null);
		try {
			const { book: updated } = await api.adminRetryBook(book.id);
			onChanged(updated);
		} catch (err) {
			setRetryError(`Couldn't retry "${book.title}": ${toApiError(err).message}`);
		} finally {
			setRetryingId(null);
		}
	}

	async function confirmDelete() {
		if (!deleteTarget) return;
		setDeleting(true);
		setDeleteError(null);
		try {
			await api.adminDeleteBook(deleteTarget.id);
			onDeleted(deleteTarget.id);
			setDeleteTarget(null);
		} catch (err) {
			setDeleteError(toApiError(err).message);
		} finally {
			setDeleting(false);
		}
	}

	if (books.length === 0) {
		return <EmptyState title="No books yet">Add one above and it will appear here.</EmptyState>;
	}

	return (
		<>
			{retryError ? (
				<Notice tone="error" className="mb-3">
					{retryError}
				</Notice>
			) : null}

			<div role="table" aria-label="Books" className="rounded-xl border border-line bg-card">
				<div role="rowgroup" className="max-md:hidden">
					<div
						role="row"
						className={`border-b border-line px-4 py-2.5 font-sans text-[11px] font-semibold tracking-wider text-ink-faint uppercase ${COLUMNS}`}
					>
						<div role="columnheader">Title</div>
						<div role="columnheader">Status</div>
						<div role="columnheader">Stage</div>
						<div role="columnheader" className="text-right">
							Parts
						</div>
						<div role="columnheader" className="text-right">
							Characters
						</div>
						<div role="columnheader" className="text-right">
							Actions
						</div>
					</div>
				</div>
				<div role="rowgroup" className="divide-y divide-line">
					{books.map((book) => (
						<BookRow
							key={book.id}
							book={book}
							retrying={retryingId === book.id}
							startingCover={coverId === book.id}
							onRetry={() => retry(book)}
							onNewCover={() => newCover(book)}
							onEdit={() => setEditing(book)}
							onDelete={() => {
								setDeleteError(null);
								setDeleteTarget(book);
							}}
						/>
					))}
				</div>
			</div>

			{editing ? (
				<EditBookDialog
					book={editing}
					onSaved={(saved) => {
						onChanged(saved);
						setEditing(null);
					}}
					onClose={() => setEditing(null)}
				/>
			) : null}

			{deleteTarget ? (
				<ConfirmDialog
					title="Delete this book?"
					confirmLabel="Delete book"
					busy={deleting}
					error={deleteError}
					onConfirm={confirmDelete}
					onCancel={() => setDeleteTarget(null)}
				>
					"{deleteTarget.title}" will be removed from the library, along with its characters and
					everyone's playthroughs of it. This can't be undone.
				</ConfirmDialog>
			) : null}
		</>
	);
}
