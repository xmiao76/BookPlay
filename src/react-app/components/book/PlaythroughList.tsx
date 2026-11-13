import { useState } from "react";
import type { PlaythroughSummary } from "../../../shared/types";
import { api, toApiError } from "../../lib/api";
import {
	MODE_LABEL,
	PLAYTHROUGH_STATUS_LABEL,
	formatDateTime,
	pluralize,
} from "../../lib/format";
import type { Loaded } from "../../lib/useLoad";
import { Avatar } from "../Avatar";
import { Badge } from "../Badge";
import { Button, ButtonLink } from "../Button";
import { ConfirmDialog } from "../ConfirmDialog";
import { EmptyState, Notice } from "../Notice";
import { ProgressBar } from "../ProgressBar";
import { PageLoading } from "../Spinner";

interface PlaythroughListProps {
	runs: Loaded<{ playthroughs: PlaythroughSummary[] }>;
	/** Switch to the Play tab (offered from the empty state). */
	onStartNew: () => void;
}

function PlaythroughRow({
	run,
	onDelete,
}: {
	run: PlaythroughSummary;
	onDelete: () => void;
}) {
	const completed = run.status === "completed";
	return (
		<li className="rounded-xl border border-line bg-card p-4">
			<div className="flex flex-wrap items-start gap-x-4 gap-y-3">
				<Avatar name={run.playerName} />
				<div className="min-w-40 flex-1">
					<p className="font-serif text-lg leading-tight">Playing as {run.playerName}</p>
					<div className="mt-1.5 flex flex-wrap items-center gap-1.5">
						<Badge tone={run.mode === "arc" ? "forest" : "gold"}>{MODE_LABEL[run.mode]}</Badge>
						<Badge>{PLAYTHROUGH_STATUS_LABEL[run.status]}</Badge>
					</div>
					<p className="mt-2 font-sans text-xs text-ink-faint">
						Last played {formatDateTime(run.lastMessageAt)} · {pluralize(run.turnCount, "turn")}
					</p>
				</div>
				<div className="flex shrink-0 gap-2">
					<ButtonLink to={`/play/${run.id}`} variant={completed ? "secondary" : "primary"} size="sm">
						{completed ? "Reread" : "Continue"}
					</ButtonLink>
					<Button size="sm" variant="quietDanger" onClick={onDelete}>
						Delete
					</Button>
				</div>
			</div>
			{run.progress !== null ? (
				<ProgressBar value={run.progress} label="Story progress" showValue className="mt-3" />
			) : null}
		</li>
	);
}

/** The "Your playthroughs" tab: every run of this book, newest first. */
export function PlaythroughList({ runs, onStartNew }: PlaythroughListProps) {
	const [target, setTarget] = useState<PlaythroughSummary | null>(null);
	const [deleting, setDeleting] = useState(false);
	const [deleteError, setDeleteError] = useState<string | null>(null);

	async function confirmDelete() {
		if (!target) return;
		setDeleting(true);
		setDeleteError(null);
		try {
			await api.deletePlaythrough(target.id);
			runs.mutate((current) => ({
				playthroughs: current.playthroughs.filter((run) => run.id !== target.id),
			}));
			setTarget(null);
		} catch (err) {
			setDeleteError(toApiError(err).message);
		} finally {
			setDeleting(false);
		}
	}

	if (runs.loading) return <PageLoading label="Finding your playthroughs…" />;
	if (runs.error || !runs.data) {
		return (
			<Notice
				tone="error"
				action={
					<Button size="sm" onClick={runs.reload}>
						Try again
					</Button>
				}
			>
				{runs.error?.message ?? "Your playthroughs couldn't be loaded."}
			</Notice>
		);
	}

	const list = [...runs.data.playthroughs].sort((a, b) => b.lastMessageAt - a.lastMessageAt);
	if (list.length === 0) {
		return (
			<EmptyState
				title="No playthroughs yet"
				action={
					<Button variant="primary" onClick={onStartNew}>
						Start one
					</Button>
				}
			>
				Each time you begin this book it's kept here, so you can pick it up where you left off.
			</EmptyState>
		);
	}

	return (
		<>
			<ul className="flex flex-col gap-3">
				{list.map((run) => (
					<PlaythroughRow
						key={run.id}
						run={run}
						onDelete={() => {
							setDeleteError(null);
							setTarget(run);
						}}
					/>
				))}
			</ul>
			{target ? (
				<ConfirmDialog
					title="Delete this playthrough?"
					confirmLabel="Delete playthrough"
					busy={deleting}
					error={deleteError}
					onConfirm={confirmDelete}
					onCancel={() => setTarget(null)}
				>
					Your story as {target.playerName} will be removed for good. This can't be undone.
				</ConfirmDialog>
			) : null}
		</>
	);
}
