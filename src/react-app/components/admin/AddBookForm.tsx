import { useId, useState, type FormEvent } from "react";
import { bookFileProblem, isEpub } from "../../../shared/bookUpload";
import type { AdminBook } from "../../../shared/types";
import { api, toApiError } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import { Button } from "../Button";
import { Segmented } from "../Choice";
import { TextAreaField, TextField } from "../Field";
import { Notice } from "../Notice";

type Source = "file" | "text";

const SOURCES: ReadonlyArray<{ value: Source; label: string }> = [
	{ value: "file", label: "Upload a file" },
	{ value: "text", label: "Paste text" },
];

/** Upload a book or paste its text for background processing. */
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

	const fileProblem = file && bookFileProblem(file);
	const epub = source === "file" && file && isEpub(file);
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
				onChange={(value) => {
					setSource(value);
					setError(null);
				}}
			/>

			{source === "file" ? (
				<div>
					<label htmlFor={fileId} className="mb-1.5 block font-sans text-sm font-medium text-ink">
						Book file
					</label>
					<input
						key={fileInputKey}
						id={fileId}
						type="file"
						accept=".txt,.epub,text/plain,application/epub+zip"
						aria-describedby={fileId + "-hint"}
						aria-invalid={!!fileProblem}
						onChange={(event) => {
							setFile(event.target.files?.[0] ?? null);
							setError(null);
							setAddedTitle(null);
						}}
						className="block w-full rounded-lg border border-dashed border-line-strong bg-card p-3 font-sans text-sm text-ink-soft file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-line-strong file:bg-paper file:px-3 file:py-1.5 file:font-sans file:text-sm file:font-medium file:text-ink"
					/>
					{fileProblem ? (
						<p id={fileId + "-hint"} role="alert" className="mt-1.5 font-sans text-xs text-rust">
							{fileProblem}
						</p>
					) : (
						<p id={fileId + "-hint"} className="mt-1.5 font-sans text-xs text-ink-faint">
							{file ? formatBytes(file.size) : "Plain text (.txt) up to 8 MB or DRM-free EPUB (.epub) up to 16 MB."}
							{epub && " · BookPlay extracts the text and creates a new cover."}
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
					hint={epub ? "Leave blank to use the EPUB title." : "Leave blank to detect it from the text."}
					value={title}
					onChange={(event) => setTitle(event.target.value)}
				/>
				<TextField
					label="Author"
					optional
					hint={epub ? "Leave blank to use the EPUB author." : undefined}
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
