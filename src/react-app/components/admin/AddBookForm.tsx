import { useId, useState, type FormEvent } from "react";
import type { AdminBook } from "../../../shared/types";
import { api, toApiError } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import { Button } from "../Button";
import { Segmented } from "../Choice";
import { TextAreaField, TextField } from "../Field";
import { Notice } from "../Notice";

type Source = "file" | "text";

const SOURCES: ReadonlyArray<{ value: Source; label: string }> = [
	{ value: "file", label: "Upload a .txt file" },
	{ value: "text", label: "Paste text" },
];

function isPlainText(file: File): boolean {
	return file.type === "text/plain" || file.name.toLowerCase().endsWith(".txt");
}

/** Upload a .txt file or paste a book's text; the server queues it for processing. */
export function AddBookForm({ onAdded }: { onAdded: (book: AdminBook) => void }) {
	const fileId = useId();
	const [source, setSource] = useState<Source>("file");
	const [file, setFile] = useState<File | null>(null);
	/** Remounts the file input to clear it after a successful upload. */
	const [fileInputKey, setFileInputKey] = useState(0);
	const [text, setText] = useState("");
	const [title, setTitle] = useState("");
	const [author, setAuthor] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [addedTitle, setAddedTitle] = useState<string | null>(null);

	const fileProblem = file && !isPlainText(file) ? "Only plain-text (.txt) files can be added." : null;
	const hasContent = source === "file" ? file !== null && !fileProblem : text.trim() !== "";

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (!hasContent) return;

		const form = new FormData();
		if (source === "file" && file) form.append("file", file, file.name);
		else form.append("text", text);
		if (title.trim()) form.append("title", title.trim());
		if (author.trim()) form.append("author", author.trim());

		setBusy(true);
		setError(null);
		setAddedTitle(null);
		try {
			const { book } = await api.adminCreateBook(form);
			onAdded(book);
			setAddedTitle(book.title);
			setFile(null);
			setFileInputKey((n) => n + 1);
			setText("");
			setTitle("");
			setAuthor("");
		} catch (err) {
			setError(toApiError(err).message);
		} finally {
			setBusy(false);
		}
	}

	return (
		<form onSubmit={submit} className="flex max-w-2xl flex-col gap-5">
			<Segmented
				legend="Where the text comes from"
				name="book-source"
				options={SOURCES}
				value={source}
				onChange={setSource}
			/>

			{source === "file" ? (
				<div>
					<label htmlFor={fileId} className="mb-1.5 block font-sans text-sm font-medium text-ink">
						Text file
					</label>
					<input
						key={fileInputKey}
						id={fileId}
						type="file"
						accept=".txt,text/plain"
						onChange={(event) => setFile(event.target.files?.[0] ?? null)}
						className="block w-full rounded-lg border border-dashed border-line-strong bg-card p-3 font-sans text-sm text-ink-soft file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-line-strong file:bg-paper file:px-3 file:py-1.5 file:font-sans file:text-sm file:font-medium file:text-ink"
					/>
					{fileProblem ? (
						<p role="alert" className="mt-1.5 font-sans text-xs text-rust">
							{fileProblem}
						</p>
					) : (
						<p className="mt-1.5 font-sans text-xs text-ink-faint">
							{file ? `${file.name} · ${formatBytes(file.size)}` : "Plain text, UTF-8."}
						</p>
					)}
				</div>
			) : (
				<TextAreaField
					label="Book text"
					value={text}
					onChange={(event) => setText(event.target.value)}
					rows={8}
					placeholder="Paste the full text of the book here…"
					spellCheck={false}
				/>
			)}

			<div className="grid gap-4 sm:grid-cols-2">
				<TextField
					label="Title"
					optional
					hint="Leave blank to detect it from the text."
					value={title}
					onChange={(event) => setTitle(event.target.value)}
				/>
				<TextField
					label="Author"
					optional
					value={author}
					onChange={(event) => setAuthor(event.target.value)}
				/>
			</div>

			{error ? <Notice tone="error">{error}</Notice> : null}
			{addedTitle ? (
				<Notice tone="success">
					"{addedTitle}" is queued. Processing runs in the background; follow it in the table
					below.
				</Notice>
			) : null}

			<div>
				<Button type="submit" variant="primary" busy={busy} disabled={!hasContent}>
					Add book
				</Button>
			</div>
		</form>
	);
}
