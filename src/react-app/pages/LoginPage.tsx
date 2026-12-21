import { useState, type FormEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { BookCover } from "../components/BookCover";
import { Button } from "../components/Button";
import { TextField } from "../components/Field";
import { ArrowLeftIcon } from "../components/icons";
import { Notice } from "../components/Notice";
import { PageLoading } from "../components/Spinner";
import { Wordmark } from "../components/Wordmark";
import { api, toApiError } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { safeRedirect } from "../lib/format";
import { useDocumentTitle } from "../lib/useDocumentTitle";

/** Messages for the `?error=` codes the OAuth callback redirects back with. */
const SIGN_IN_ERRORS: Record<string, string> = {
	not_allowed:
		"This Google account hasn't been approved yet. Ask an administrator to add your email, then try again.",
	oauth_failed: "Google sign-in didn't complete. Please try again.",
};

/** Purely decorative: three generated covers fanned above the name. */
function CoverFan() {
	return (
		<div aria-hidden="true" className="flex items-end justify-center">
			<BookCover
				title="The Time Machine"
				author="H. G. Wells"
				size="sm"
				decorative
				className="w-16 translate-x-3 -rotate-6"
			/>
			<BookCover
				title="Alice's Adventures in Wonderland"
				author="Lewis Carroll"
				size="sm"
				decorative
				className="z-10 w-20"
			/>
			<BookCover
				title="The Wonderful Wizard of Oz"
				author="L. Frank Baum"
				size="sm"
				decorative
				className="w-16 -translate-x-3 rotate-6"
			/>
		</div>
	);
}

/** Localhost-only shortcut: sign in as any email without Google. */
function DevLoginForm() {
	const { setUser } = useAuth();
	const [email, setEmail] = useState("");
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (email.trim() === "") return;
		setBusy(true);
		setError(null);
		try {
			const { user } = await api.devLogin({
				email: email.trim(),
				name: name.trim() || undefined,
			});
			// The page redirects as soon as a user is set.
			setUser(user);
		} catch (err) {
			setError(toApiError(err).message);
			setBusy(false);
		}
	}

	return (
		<form
			onSubmit={submit}
			className="flex flex-col gap-3 rounded-xl border border-dashed border-line-strong p-4 text-left"
		>
			<h2 className="font-sans text-xs font-semibold tracking-wider text-ink-faint uppercase">
				Development sign-in
			</h2>
			<TextField
				label="Email"
				type="email"
				value={email}
				onChange={(event) => setEmail(event.target.value)}
				autoComplete="email"
				required
			/>
			<TextField
				label="Name"
				optional
				value={name}
				onChange={(event) => setName(event.target.value)}
				autoComplete="name"
			/>
			{error ? <Notice tone="error">{error}</Notice> : null}
			<Button type="submit" busy={busy}>
				Sign in
			</Button>
		</form>
	);
}

export function LoginPage() {
	const { status, user, config, error, reload } = useAuth();
	const [params] = useSearchParams();
	const redirect = safeRedirect(params.get("redirect"));
	const errorCode = params.get("error");
	useDocumentTitle("Sign in");

	if (status === "loading") return <PageLoading fullScreen label="Opening the reading room…" />;
	if (user) return <Navigate to={redirect} replace />;

	const signInError = errorCode
		? (SIGN_IN_ERRORS[errorCode] ?? "Sign-in didn't work. Please try again.")
		: null;

	return (
		<main className="flex min-h-dvh items-center justify-center px-4 py-12">
			<div className="w-full max-w-sm text-center">
				<CoverFan />
				<h1 className="mt-8">
					<Wordmark asLink={false} large />
				</h1>
				<p className="mx-auto mt-3 max-w-xs font-serif text-lg text-ink-soft italic text-pretty">
					{redirect.startsWith("/books/") || redirect.startsWith("/play/")
						? "Sign in to start your story."
						: "Step inside a book and play the story, one scene at a time."}
				</p>

				<div className="mt-9 flex flex-col gap-4">
					{signInError ? <Notice tone="error">{signInError}</Notice> : null}

					{status === "error" || !config ? (
						<Notice
							tone="error"
							action={
								<Button size="sm" onClick={reload}>
									Try again
								</Button>
							}
						>
							{error ?? "We couldn't reach the server."}
						</Notice>
					) : (
						<>
							{config.google ? (
								// A real navigation: the server redirects on to Google.
								<a
									href={`/api/auth/google/start?redirect=${encodeURIComponent(redirect)}`}
									className="inline-flex h-12 items-center justify-center rounded-lg bg-forest px-6 font-sans text-base font-medium text-paper shadow-sm transition-colors hover:bg-forest-deep"
								>
									Continue with Google
								</a>
							) : null}
							{config.devLogin ? <DevLoginForm /> : null}
							{!config.google && !config.devLogin ? (
								<Notice>Sign-in hasn't been set up on this deployment yet.</Notice>
							) : null}
						</>
					)}
				</div>

				<p className="mt-10 font-sans text-xs text-ink-faint text-pretty">
					{config?.openSignIn
						? "Sign in with your Google account to start reading. Your place in every story is saved."
						: "Access is by invitation."}{" "}
					An AI narrator writes the stories. We track active reading time in both modes.
					After you finish a book, your total reading time, books completed and partly hidden email
					(like jo•••@gmail.com) appear on the public leaderboard.
				</p>
				<Link
					to="/"
					className="mt-5 inline-flex items-center gap-1.5 rounded-md font-sans text-sm text-ink-faint hover:text-ink"
				>
					<ArrowLeftIcon className="size-4" />
					Back to the library
				</Link>
			</div>
		</main>
	);
}
