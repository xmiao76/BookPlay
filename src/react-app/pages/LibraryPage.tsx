import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import type { BookSummary } from "../../shared/types";
import { AppShell } from "../components/AppShell";
import { BookCover } from "../components/BookCover";
import { Button, ButtonLink } from "../components/Button";
import { SearchIcon, TrophyIcon } from "../components/icons";
import { EmptyState, Notice } from "../components/Notice";
import { PageLoading } from "../components/Spinner";
import { TabPanel, Tabs, type TabItem } from "../components/Tabs";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { signInPath } from "../lib/format";
import { useLoad } from "../lib/useLoad";

type Filter = "all" | "progress";

function matches(book: BookSummary, query: string): boolean {
	if (query === "") return true;
	return `${book.title} ${book.author ?? ""}`.toLowerCase().includes(query);
}

/**
 * A book on the shelf. Under "In progress" it opens straight on the reader's
 * playthroughs, so continuing is one more click; elsewhere it opens on Play.
 */
function BookTile({ book, resume }: { book: BookSummary; resume: boolean }) {
	const to = resume ? `/books/${book.id}?tab=playthroughs` : `/books/${book.id}`;
	return (
		<li>
			<Link to={to} className="group block rounded-lg outline-offset-4">
				<div className="relative transition-transform duration-200 group-hover:-translate-y-1">
					<BookCover title={book.title} author={book.author} imageUrl={book.coverUrl} size="fluid" decorative />
					{book.inProgress ? (
						// A ribbon marks books you have an unfinished playthrough of.
						<span
							aria-hidden="true"
							className="absolute -top-1 right-3 h-8 w-4 bg-gold shadow-sm [clip-path:polygon(0_0,100%_0,100%_100%,50%_78%,0_100%)]"
						/>
					) : null}
				</div>
				<h2 className="mt-3 font-serif text-[1.02rem] leading-snug text-ink group-hover:underline group-hover:decoration-line-strong group-hover:underline-offset-4">
					{book.title}
				</h2>
				{book.author ? (
					<p className="mt-0.5 font-sans text-xs text-ink-faint">{book.author}</p>
				) : null}
				{book.inProgress ? (
					<p className="mt-1 font-sans text-[11px] font-medium text-gold-deep">In progress</p>
				) : null}
			</Link>
		</li>
	);
}

/** The book grid: a tab panel under the filter for readers, a plain section for visitors. */
function Shelf({ filtered, filter, children }: { filtered: boolean; filter: Filter; children: ReactNode }) {
	if (!filtered) return <div className="mt-8">{children}</div>;
	return (
		<TabPanel idBase="library" id={filter} className="mt-8">
			{children}
		</TabPanel>
	);
}

export function LibraryPage() {
	const { user } = useAuth();
	// Keyed by who is signed in: the "in progress" marks are per reader.
	const library = useLoad(`books:${user?.id ?? "guest"}`, (signal) => api.listBooks(signal));
	// The filter lives in the URL so the browser's back button returns to the
	// same shelf instead of resetting to "All books". Visitors have nothing in progress.
	const [params, setParams] = useSearchParams();
	const filter: Filter = user && params.get("show") === "progress" ? "progress" : "all";
	const setFilter = (next: Filter) =>
		setParams(next === "all" ? {} : { show: next }, { replace: true });
	const [search, setSearch] = useState("");
	useDocumentTitle("Library");

	const books = library.data?.books ?? [];
	const inProgress = books.filter((book) => book.inProgress);
	const query = search.trim().toLowerCase();
	const shown = (filter === "progress" ? inProgress : books).filter((book) => matches(book, query));

	const tabs: TabItem<Filter>[] = [
		{ id: "all", label: "All books", count: books.length },
		{ id: "progress", label: "In progress", count: inProgress.length },
	];

	return (
		<AppShell>
			<div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
				<div className="max-w-2xl">
					<h1 className="font-serif text-4xl tracking-tight sm:text-5xl">Library</h1>
					<p className="mt-2 font-serif text-lg text-ink-soft italic">
						Pick a book, choose who you'll be, and step inside.
					</p>
					{user ? null : (
						<p className="mt-3 font-sans text-sm text-ink-soft">
							Browse as long as you like.{" "}
							<Link
								to={signInPath("/")}
								className="font-medium text-forest underline decoration-forest/40 underline-offset-4 hover:decoration-forest"
							>
								Sign in with Google
							</Link>{" "}
							when you're ready to play, and your place in every story is kept.
						</p>
					)}
				</div>
				<ButtonLink to="/leaderboard" size="sm" className="self-start sm:mt-3">
					<TrophyIcon className="size-4" />
					Leaderboard
				</ButtonLink>
			</div>

			{library.loading ? (
				<PageLoading label="Fetching the shelves…" />
			) : library.error ? (
				<Notice
					tone="error"
					className="mt-8"
					action={
						<Button size="sm" onClick={library.reload}>
							Try again
						</Button>
					}
				>
					{library.error.message}
				</Notice>
			) : books.length === 0 ? (
				<div className="mt-10">
					<EmptyState
						title="The shelves are empty"
						action={
							user?.role === "admin" ? (
								<ButtonLink to="/admin" variant="primary">
									Add the first book
								</ButtonLink>
							) : undefined
						}
					>
						{user?.role === "admin"
							? "No books have been added yet. Upload one from the admin page and it will appear here once it's processed."
							: "No books have been added yet. Check back soon."}
					</EmptyState>
				</div>
			) : (
				<>
					<div className="mt-8 flex flex-wrap items-center justify-between gap-3">
						{user ? (
							<Tabs
								label="Filter books"
								idBase="library"
								variant="pill"
								tabs={tabs}
								value={filter}
								onChange={setFilter}
							/>
						) : null}
						<div className="relative w-full sm:w-72">
							<SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" />
							<input
								type="search"
								value={search}
								onChange={(event) => setSearch(event.target.value)}
								placeholder="Search by title or author"
								aria-label="Search books by title or author"
								className="block h-10 w-full rounded-lg border border-line-strong bg-card pr-3 pl-9 font-sans text-base text-ink placeholder:text-ink-faint/75 sm:text-sm"
							/>
						</div>
					</div>

					<Shelf filtered={!!user} filter={filter}>
						{shown.length === 0 ? (
							query !== "" ? (
								<EmptyState
									title="Nothing matches"
									action={<Button onClick={() => setSearch("")}>Clear search</Button>}
								>
									No {filter === "progress" ? "book in progress" : "book"} has "{search.trim()}" in
									its title or author.
								</EmptyState>
							) : (
								<EmptyState
									title="Nothing in progress"
									action={<Button onClick={() => setFilter("all")}>Browse all books</Button>}
								>
									Books you've started and not yet finished will gather here.
								</EmptyState>
							)
						) : (
							<ul className="grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3 sm:gap-x-7 md:grid-cols-4 lg:grid-cols-5">
								{shown.map((book) => (
									<BookTile key={book.id} book={book} resume={filter === "progress"} />
								))}
							</ul>
						)}
					</Shelf>
				</>
			)}
		</AppShell>
	);
}
