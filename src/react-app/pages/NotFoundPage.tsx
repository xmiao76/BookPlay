import { ButtonLink } from "../components/Button";
import { BookMark } from "../components/Wordmark";
import { useDocumentTitle } from "../lib/useDocumentTitle";

export function NotFoundPage() {
	useDocumentTitle("Page not found");
	return (
		<main className="flex min-h-dvh flex-col items-center justify-center px-4 text-center">
			<BookMark className="size-10" />
			<h1 className="mt-5 font-serif text-3xl">This page is missing</h1>
			<p className="mt-2 max-w-sm font-serif text-lg text-ink-soft italic text-pretty">
				Perhaps it was torn out. The library is still where you left it.
			</p>
			<ButtonLink to="/" variant="primary" className="mt-7">
				Go to the library
			</ButtonLink>
		</main>
	);
}
