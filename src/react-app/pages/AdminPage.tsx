import { useEffect } from "react";
import { Link } from "react-router";
import type { AdminBook } from "../../shared/types";
import { AccessSection } from "../components/admin/AccessSection";
import { AddBookForm } from "../components/admin/AddBookForm";
import { AdminSection } from "../components/admin/AdminSection";
import { BooksTable } from "../components/admin/BooksTable";
import { ModelsSection } from "../components/admin/ModelsSection";
import { UsageSection } from "../components/admin/UsageSection";
import { AppShell } from "../components/AppShell";
import { Button } from "../components/Button";
import { ArrowLeftIcon } from "../components/icons";
import { Notice } from "../components/Notice";
import { PageLoading } from "../components/Spinner";
import { api } from "../lib/api";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { useLoad } from "../lib/useLoad";

/** How often the books table refreshes while something is being processed. */
const POLL_MS = 3000;

/** Being processed, or (a ready book with a stage) having its cover redrawn. */
function isWorking(book: AdminBook): boolean {
	return book.status === "queued" || book.status === "processing" || (book.status === "ready" && book.stage !== null);
}

/** Admins only (the route is wrapped in <RequireAdmin>). */
export function AdminPage() {
	const library = useLoad("admin-books", (signal) => api.adminListBooks(signal));
	const { refresh, mutate } = library;
	useDocumentTitle("Admin");

	// Poll while any book is being processed or redrawn. Each refresh is scheduled
	// after the previous one settles, so slow responses never pile up.
	const working = library.data?.books.some(isWorking) ?? false;
	useEffect(() => {
		if (!working) return;
		let stopped = false;
		let timer = 0;
		const schedule = () => {
			timer = window.setTimeout(() => {
				void refresh().then(() => {
					if (!stopped) schedule();
				});
			}, POLL_MS);
		};
		schedule();
		return () => {
			stopped = true;
			window.clearTimeout(timer);
		};
	}, [working, refresh]);

	const upsert = (book: AdminBook) =>
		mutate((current) => ({
			books: current.books.some((b) => b.id === book.id)
				? current.books.map((b) => (b.id === book.id ? book : b))
				: [book, ...current.books],
		}));

	const remove = (id: string) =>
		mutate((current) => ({ books: current.books.filter((b) => b.id !== id) }));

	return (
		<AppShell>
			<Link
				to="/"
				className="inline-flex items-center gap-1.5 rounded-md font-sans text-sm text-ink-faint hover:text-ink"
			>
				<ArrowLeftIcon className="size-4" />
				Library
			</Link>
			<h1 className="mt-4 font-serif text-4xl tracking-tight">Admin</h1>
			<p className="mt-2 mb-9 font-serif text-lg text-ink-soft italic">
				Add books, watch them being prepared, and decide who may read.
			</p>

			<div className="flex flex-col gap-12">
				<AdminSection
					title="Add a book"
					description="Plain text only. Each book is split into parts and its characters are drawn out in the background, which can take a few minutes."
				>
					<AddBookForm onAdded={upsert} />
				</AdminSection>

				<AdminSection title="Books">
					{library.loading ? (
						<PageLoading label="Loading books…" />
					) : library.error || !library.data ? (
						<Notice
							tone="error"
							action={
								<Button size="sm" onClick={library.reload}>
									Try again
								</Button>
							}
						>
							{library.error?.message ?? "The books couldn't be loaded."}
						</Notice>
					) : (
						<BooksTable books={library.data.books} onChanged={upsert} onDeleted={remove} />
					)}
				</AdminSection>

				<AdminSection title="Access">
					<AccessSection />
				</AdminSection>

				<AdminSection
					title="Models"
					description="Which AI provider and model does each job. These come from the site's settings; change them there and redeploy."
				>
					<ModelsSection />
				</AdminSection>

				<AdminSection title="Usage" description="Model calls over the last 30 days.">
					<UsageSection />
				</AdminSection>
			</div>
		</AppShell>
	);
}
