import { useId, useState, type FormEvent } from "react";
import type { AdminBook } from "../../../shared/types";
import { api, toApiError } from "../../lib/api";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { TextAreaField, TextField } from "../Field";
import { Notice } from "../Notice";

interface EditBookDialogProps {
	book: AdminBook;
	onSaved: (book: AdminBook) => void;
	onClose: () => void;
}

/** Edit the details readers see: title, author, description and year. */
export function EditBookDialog({ book, onSaved, onClose }: EditBookDialogProps) {
	const formId = useId();
	const [title, setTitle] = useState(book.title);
	const [author, setAuthor] = useState(book.author ?? "");
	const [description, setDescription] = useState(book.description ?? "");
	const [year, setYear] = useState(book.publishedYear ?? "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function save(event: FormEvent) {
		event.preventDefault();
		if (title.trim() === "") return;
		setSaving(true);
		setError(null);
		try {
			const { book: saved } = await api.adminUpdateBook(book.id, {
				title: title.trim(),
				author: author.trim() || null,
				description: description.trim() || null,
				publishedYear: year.trim() || null,
			});
			onSaved(saved);
		} catch (err) {
			setError(toApiError(err).message);
			setSaving(false);
		}
	}

	return (
		<Dialog
			title="Edit book"
			onClose={saving ? () => undefined : onClose}
			footer={
				<>
					<Button onClick={onClose} disabled={saving}>
						Cancel
					</Button>
					<Button
						type="submit"
						form={formId}
						variant="primary"
						busy={saving}
						disabled={title.trim() === ""}
					>
						Save changes
					</Button>
				</>
			}
		>
			<form id={formId} onSubmit={save} className="flex flex-col gap-4">
				<TextField
					label="Title"
					value={title}
					onChange={(event) => setTitle(event.target.value)}
					required
					data-autofocus
				/>
				<div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
					<TextField
						label="Author"
						optional
						value={author}
						onChange={(event) => setAuthor(event.target.value)}
					/>
					<TextField
						label="First published"
						optional
						value={year}
						onChange={(event) => setYear(event.target.value)}
						inputMode="numeric"
						placeholder="1865"
					/>
				</div>
				<TextAreaField
					label="Description"
					optional
					value={description}
					onChange={(event) => setDescription(event.target.value)}
					rows={5}
				/>
				{error ? <Notice tone="error">{error}</Notice> : null}
			</form>
		</Dialog>
	);
}
