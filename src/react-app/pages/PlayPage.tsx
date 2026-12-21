import { useMemo, useState } from "react";
import { useParams } from "react-router";
import { Button, ButtonLink } from "../components/Button";
import { Notice } from "../components/Notice";
import { BookPanel } from "../components/play/BookPanel";
import { ChatHeader } from "../components/play/ChatHeader";
import { Composer } from "../components/play/Composer";
import { EndCard } from "../components/play/EndCard";
import { MessageList } from "../components/play/MessageList";
import { PageLoading } from "../components/Spinner";
import { toChatItems } from "../lib/playSession";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { usePlaySession } from "../lib/usePlaySession";

/** The play screen for one playthrough. Remounts the room to start over cleanly. */
export function PlayPage() {
	const { id = "" } = useParams();
	const [attempt, setAttempt] = useState(0);
	return <PlayRoom key={`${id}:${attempt}`} id={id} onReload={() => setAttempt((n) => n + 1)} />;
}

function PlayRoom({ id, onReload }: { id: string; onReload: () => void }) {
	const { state, setDraft, send, retry } = usePlaySession(id);
	const [panelOpen, setPanelOpen] = useState(true);
	const [sendCount, setSendCount] = useState(0);
	useDocumentTitle(state.book?.title ?? null);

	const { messages, pendingUser, streamed, failure, generating } = state;
	const items = useMemo(
		() => toChatItems(messages, pendingUser, streamed, failure !== null),
		[messages, pendingUser, streamed, failure],
	);

	if (state.phase === "loading") return <PageLoading fullScreen label="Opening the book…" />;

	const { playthrough, book } = state;
	if (state.phase === "failed" || !playthrough || !book) {
		const missing = state.loadError?.status === 404 || state.loadError?.status === 403;
		return (
			<main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4">
				<Notice
					tone="error"
					title={missing ? "Playthrough not found" : "This story couldn't be opened"}
					action={
						missing ? (
							<ButtonLink to="/" size="sm">
								Back to the library
							</ButtonLink>
						) : (
							<Button size="sm" onClick={onReload}>
								Try again
							</Button>
						)
					}
				>
					{missing
						? "It may have been deleted, or it belongs to someone else."
						: (state.loadError?.message ?? "Please try again.")}
				</Notice>
			</main>
		);
	}

	const completed = playthrough.status === "completed";
	// Nothing can be typed until the opening scene exists.
	const inputLocked = generating || messages.length === 0;

	function handleSend() {
		setSendCount((n) => n + 1);
		send();
	}

	return (
		<div className="flex h-dvh overflow-hidden bg-paper">
			{panelOpen ? <BookPanel book={book} onClose={() => setPanelOpen(false)} /> : null}
			<main className="flex min-w-0 flex-1 flex-col">
				<ChatHeader
					playthrough={playthrough}
					serverTime={state.serverTime}
					replyId={messages.at(-1)?.id}
					showPanelToggle={!panelOpen}
					onOpenPanel={() => setPanelOpen(true)}
				/>
				<MessageList
					items={items}
					writing={generating && streamed.length === 0}
					busy={generating}
					failure={failure}
					onRetry={retry}
					pinSignal={sendCount}
				>
					{completed && !generating ? (
						<EndCard bookId={playthrough.bookId} bookTitle={book.title} />
					) : null}
				</MessageList>
				{completed ? null : (
					<Composer value={state.draft} onChange={setDraft} onSend={handleSend} disabled={inputLocked} />
				)}
			</main>
		</div>
	);
}
