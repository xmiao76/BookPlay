import { Link, useParams, useSearchParams } from "react-router";
import { AppShell } from "../components/AppShell";
import { PlaySetup } from "../components/book/PlaySetup";
import { PlaythroughList } from "../components/book/PlaythroughList";
import { BookCover } from "../components/BookCover";
import { Button, ButtonLink } from "../components/Button";
import { ArrowLeftIcon } from "../components/icons";
import { EmptyState, Notice } from "../components/Notice";
import { PageLoading } from "../components/Spinner";
import { TabPanel, Tabs, type TabItem } from "../components/Tabs";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { bookByline, signInPath } from "../lib/format";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { useLoad } from "../lib/useLoad";

type BookTab = "play" | "playthroughs";

/** What a visitor sees on the "Your playthroughs" tab. */
function SignInForPlaythroughs({ bookId }: { bookId: string }) {
	return (
		<EmptyState
			title="Sign in to see your stories"
			action={
				<ButtonLink to={signInPath(`/books/${bookId}?tab=playthroughs`)} variant="primary">
					Sign in with Google
				</ButtonLink>
			}
		>
			Every story you start is kept here, so you can pick it up where you left off.
		</EmptyState>
	);
}

/** Anyone may look at a book; starting or continuing a story needs an account. */
export function BookPage() {
	const { id = "" } = useParams();
	const { user } = useAuth();
	const [params, setParams] = useSearchParams();
	const detail = useLoad(`book:${id}`, (signal) => api.getBook(id, signal));
	// Playthroughs belong to an account: a visitor has none, and nothing is fetched.
	const runs = useLoad(`playthroughs:${id}:${user?.id ?? "guest"}`, (signal) =>
		user ? api.listPlaythroughs(id, signal) : Promise.resolve({ playthroughs: [] }),
	);
	const book = detail.data?.book ?? null;
	useDocumentTitle(book?.title ?? null);

	// The tab lives in the URL so "Close book" on the play screen and the
	// browser's back button return to the same view.
	const tab: BookTab = params.get("tab") === "playthroughs" ? "playthroughs" : "play";
	const setTab = (next: BookTab) =>
		setParams(next === "play" ? {} : { tab: next }, { replace: true });

	const tabs: TabItem<BookTab>[] = [
		{ id: "play", label: "Play" },
		{ id: "playthroughs", label: "Your playthroughs", count: user ? runs.data?.playthroughs.length : undefined },
	];

	return (
		<AppShell>
			<Link
				to="/"
				className="inline-flex items-center gap-1.5 rounded-md font-sans text-sm text-ink-faint hover:text-ink"
			>
				<ArrowLeftIcon className="size-4" />
				Library
			</Link>

			{detail.loading ? (
				<PageLoading label="Taking the book down from the shelf…" />
			) : detail.error || !book ? (
				<Notice
					tone="error"
					className="mt-6"
					title={detail.error?.status === 404 ? "Book not found" : undefined}
					action={
						detail.error?.status === 404 ? (
							<ButtonLink to="/" size="sm">
								Back to the library
							</ButtonLink>
						) : (
							<Button size="sm" onClick={detail.reload}>
								Try again
							</Button>
						)
					}
				>
					{detail.error?.status === 404
						? "It may have been removed from the library."
						: (detail.error?.message ?? "The book couldn't be loaded.")}
				</Notice>
			) : (
				<div className="mt-6 grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
					<div className="lg:sticky lg:top-24 lg:self-start">
						<BookCover
							title={book.title}
							author={book.author}
							imageUrl={book.coverUrl}
							size="lg"
							decorative
							className="max-lg:w-40"
						/>
						<h1 className="mt-7 font-serif text-3xl leading-tight tracking-tight sm:text-4xl">
							{book.title}
						</h1>
						{bookByline(book.author, book.publishedYear) ? (
							<p className="mt-2 font-sans text-sm text-ink-faint">
								{bookByline(book.author, book.publishedYear)}
							</p>
						) : null}
						{book.description ? (
							<p className="mt-4 font-serif text-[1.02rem] leading-relaxed whitespace-pre-line text-ink-soft text-pretty">
								{book.description}
							</p>
						) : null}
					</div>

					<div className="min-w-0">
						<Tabs
							label="Book sections"
							idBase="book"
							tabs={tabs}
							value={tab}
							onChange={setTab}
						/>
						<TabPanel idBase="book" id={tab} className="pt-7">
							{tab === "play" ? (
								<PlaySetup book={book} />
							) : user ? (
								<PlaythroughList runs={runs} onStartNew={() => setTab("play")} />
							) : (
								<SignInForPlaythroughs bookId={book.id} />
							)}
						</TabPanel>
					</div>
				</div>
			)}
		</AppShell>
	);
}
