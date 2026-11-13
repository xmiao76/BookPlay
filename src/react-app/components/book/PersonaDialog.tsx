import { useState, type FormEvent } from "react";
import type { Persona } from "../../../shared/types";
import { api, toApiError } from "../../lib/api";
import { Avatar } from "../Avatar";
import { Button, IconButton } from "../Button";
import { Dialog } from "../Dialog";
import { TextAreaField, TextField } from "../Field";
import { CheckIcon, TrashIcon } from "../icons";
import { Notice } from "../Notice";
import { Spinner } from "../Spinner";

interface PersonaDialogProps {
	/** Null while the list is loading. */
	personas: Persona[] | null;
	loadError: string | null;
	selectedId: string | null;
	onPick: (persona: Persona) => void;
	onCreated: (persona: Persona) => void;
	onDeleted: (id: string) => void;
	onClose: () => void;
}

/** Pick one of your personas, write a new one, or delete one you no longer want. */
export function PersonaDialog({
	personas,
	loadError,
	selectedId,
	onPick,
	onCreated,
	onDeleted,
	onClose,
}: PersonaDialogProps) {
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);
	/** The persona whose delete button was pressed and is awaiting a second press. */
	const [confirmingId, setConfirmingId] = useState<string | null>(null);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [deleteError, setDeleteError] = useState<string | null>(null);

	async function create(event: FormEvent) {
		event.preventDefault();
		const trimmedName = name.trim();
		const trimmedDescription = description.trim();
		if (trimmedName === "" || trimmedDescription === "") return;
		setCreating(true);
		setCreateError(null);
		try {
			const { persona } = await api.createPersona({
				name: trimmedName,
				description: trimmedDescription,
			});
			onCreated(persona);
		} catch (err) {
			setCreateError(toApiError(err).message);
			setCreating(false);
		}
	}

	async function remove(id: string) {
		setDeletingId(id);
		setDeleteError(null);
		try {
			await api.deletePersona(id);
			onDeleted(id);
		} catch (err) {
			setDeleteError(toApiError(err).message);
		} finally {
			setDeletingId(null);
			setConfirmingId(null);
		}
	}

	return (
		<Dialog title="Play as a persona" onClose={onClose}>
			<section aria-labelledby="persona-list-heading">
				<h3 id="persona-list-heading" className="font-sans text-sm font-semibold text-ink">
					Your personas
				</h3>

				{loadError ? (
					<Notice tone="error" className="mt-3">
						{loadError}
					</Notice>
				) : personas === null ? (
					<p className="mt-3 flex items-center gap-2 font-sans text-sm text-ink-faint">
						<Spinner /> Loading…
					</p>
				) : personas.length === 0 ? (
					<p className="mt-2 font-serif text-[15px] text-ink-soft">
						You haven't written one yet. A persona is a character of your own to bring into any
						book.
					</p>
				) : (
					<ul className="mt-3 flex flex-col gap-2">
						{personas.map((persona) => {
							const selected = persona.id === selectedId;
							const confirming = confirmingId === persona.id;
							return (
								<li
									key={persona.id}
									className={`flex items-center gap-1 rounded-xl border pr-1.5 ${selected ? "border-forest bg-forest-tint" : "border-line-strong bg-card"}`}
								>
									<button
										type="button"
										aria-pressed={selected}
										onClick={() => onPick(persona)}
										className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-3 text-left"
									>
										<Avatar name={persona.name} />
										<span className="min-w-0 flex-1">
											<span className="block truncate font-sans text-sm font-semibold text-ink">
												{persona.name}
											</span>
											<span className="line-clamp-2 font-serif text-[13px] text-ink-soft">
												{persona.description}
											</span>
										</span>
										{selected ? <CheckIcon className="size-4 shrink-0 text-forest" /> : null}
									</button>
									{confirming ? (
										<span className="flex shrink-0 items-center gap-1">
											<Button
												size="sm"
												variant="danger"
												busy={deletingId === persona.id}
												onClick={() => remove(persona.id)}
											>
												Delete
											</Button>
											<Button
												size="sm"
												variant="ghost"
												disabled={deletingId === persona.id}
												onClick={() => setConfirmingId(null)}
											>
												Keep
											</Button>
										</span>
									) : (
										<IconButton
											label={`Delete persona ${persona.name}`}
											onClick={() => setConfirmingId(persona.id)}
										>
											<TrashIcon className="size-[18px]" />
										</IconButton>
									)}
								</li>
							);
						})}
					</ul>
				)}
				{deleteError ? (
					<Notice tone="error" className="mt-3">
						{deleteError}
					</Notice>
				) : null}
			</section>

			<form onSubmit={create} className="mt-6 border-t border-line pt-5">
				<h3 className="font-sans text-sm font-semibold text-ink">New persona</h3>
				<div className="mt-3 flex flex-col gap-4">
					<TextField
						label="Name"
						value={name}
						onChange={(event) => setName(event.target.value)}
						maxLength={60}
						required
						autoComplete="off"
						data-autofocus={personas !== null && personas.length === 0 ? true : undefined}
					/>
					<TextAreaField
						label="Description"
						hint="A sentence or two: who they are, how they speak, what they want."
						value={description}
						onChange={(event) => setDescription(event.target.value)}
						rows={3}
						maxLength={600}
						required
					/>
					{createError ? <Notice tone="error">{createError}</Notice> : null}
					<div className="flex justify-end">
						<Button
							type="submit"
							variant="primary"
							busy={creating}
							disabled={name.trim() === "" || description.trim() === ""}
						>
							Create and play
						</Button>
					</div>
				</div>
			</form>
		</Dialog>
	);
}
