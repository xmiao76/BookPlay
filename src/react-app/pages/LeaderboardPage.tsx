import { Link } from "react-router";
import type { LeaderboardEntry } from "../../shared/types";
import { AppShell } from "../components/AppShell";
import { Badge } from "../components/Badge";
import { Button, ButtonLink } from "../components/Button";
import { ArrowLeftIcon } from "../components/icons";
import { EmptyState, Notice } from "../components/Notice";
import { PageLoading } from "../components/Spinner";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { formatNumber, formatReadingTime, signInPath } from "../lib/format";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { useLoad } from "../lib/useLoad";

const LINK = "font-medium text-forest underline decoration-forest/40 underline-offset-4 hover:decoration-forest";

/** The top three get a gold seal; everyone else a plain number. Tied readers show the same rank. */
function Rank({ rank }: { rank: number }) {
	const seal = rank <= 3;
	return (
		<span
			className={`inline-flex size-7 items-center justify-center rounded-full tabular-nums ${
				seal ? "bg-gold-tint font-semibold text-gold-deep ring-1 ring-gold/40" : "text-ink-faint"
			}`}
		>
			{rank}
		</span>
	);
}

/** On a narrow screen an address breaks before the "@" rather than mid-word. */
function Email({ address }: { address: string }) {
	const at = address.lastIndexOf("@");
	if (at <= 0) return <>{address}</>;
	return (
		<>
			{address.slice(0, at)}
			<wbr />
			{address.slice(at)}
		</>
	);
}

const CELL = "px-2 py-2.5 sm:px-4";

function Board({ readers }: { readers: LeaderboardEntry[] }) {
	return (
		<div className="overflow-x-auto rounded-xl border border-line bg-card">
			<table className="w-full border-collapse font-sans text-[13px] sm:text-sm">
				<caption className="sr-only">Readers ranked by the number of books they have finished</caption>
				<thead>
					<tr className="border-b border-line text-[11px] font-semibold tracking-wider text-ink-faint uppercase">
						<th scope="col" className={`${CELL} w-12 text-left font-semibold sm:w-16`}>
							Rank
						</th>
						<th scope="col" className={`${CELL} text-left font-semibold`}>
							Reader
						</th>
						<th scope="col" className={`${CELL} text-right font-semibold`}>
							<span className="sm:hidden">Books</span>
							<span className="max-sm:hidden">Books completed</span>
						</th>
						<th scope="col" className={`${CELL} text-right font-semibold`}>
							Reading time
						</th>
					</tr>
				</thead>
				<tbody className="divide-y divide-line text-ink-soft">
					{readers.map((reader, i) => (
						// Rows carry no ids (none are sent), and the list never reorders while shown.
						<tr key={i} className={reader.isYou ? "bg-forest-tint/60" : undefined}>
							<td className={CELL}>
								<Rank rank={reader.rank} />
							</td>
							<th scope="row" className={`${CELL} text-left font-medium text-ink`}>
								{/* Wraps rather than truncates, so your own full address is never cut short. */}
								<span className="flex flex-wrap items-center gap-x-2 gap-y-1">
									<span className="min-w-0 [overflow-wrap:anywhere]">
										<Email address={reader.email} />
									</span>
									{reader.isYou ? <Badge tone="forest">You</Badge> : null}
								</span>
							</th>
							<td className={`${CELL} text-right tabular-nums`}>{formatNumber(reader.booksCompleted)}</td>
							<td className={`${CELL} text-right whitespace-nowrap tabular-nums`}>
								{formatReadingTime(reader.readingSeconds)}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

export function LeaderboardPage() {
	const { user } = useAuth();
	// Keyed by who is signed in: their own row comes back unmasked and marked.
	const board = useLoad(`leaderboard:${user?.id ?? "guest"}`, (signal) => api.leaderboard(signal));
	useDocumentTitle("Leaderboard");

	const readers = board.data?.readers ?? [];
	const onBoard = readers.some((reader) => reader.isYou);

	return (
		<AppShell>
			<Link
				to="/"
				className="inline-flex items-center gap-1.5 rounded-md font-sans text-sm text-ink-faint hover:text-ink"
			>
				<ArrowLeftIcon className="size-4" />
				Back to the library
			</Link>

			<div className="mt-5 max-w-2xl">
				<h1 className="font-serif text-4xl tracking-tight sm:text-5xl">Leaderboard</h1>
				<p className="mt-2 font-serif text-lg text-ink-soft italic">
					Readers who have followed a story all the way to its end.
				</p>
				<p className="mt-3 font-sans text-sm text-ink-soft text-pretty">
					Rank comes from the number of different books finished in Book arc mode. Reading time
					estimates active time in both modes since tracking began, including unfinished stories.
					{" "}Emails are partly hidden.{user ? " Only you see your full address." : ""}
				</p>
				{/* An empty board has its own invitation below. */}
				{readers.length > 0 && !onBoard ? (
					<p className="mt-3 font-sans text-sm text-ink-soft">
						{user ? (
							<>
								Finish a book in Book arc mode to join the board.{" "}
								<Link to="/" className={LINK}>
									Pick a book
								</Link>
							</>
						) : (
							<>
								<Link to={signInPath("/leaderboard")} className={LINK}>
									Sign in with Google
								</Link>{" "}
								and play a book to its end to join them.
							</>
						)}
					</p>
				) : null}
			</div>

			<div className="mt-8 max-w-2xl">
				{board.loading ? (
					<PageLoading label="Tallying finished books…" />
				) : board.error ? (
					<Notice
						tone="error"
						action={
							<Button size="sm" onClick={board.reload}>
								Try again
							</Button>
						}
					>
						{board.error.message}
					</Notice>
				) : readers.length === 0 ? (
					<EmptyState
						title="No one has finished a book yet"
						action={
							<ButtonLink to="/" variant="primary">
								Browse the library
							</ButtonLink>
						}
					>
						Be the first: pick a book, choose Book arc, and play it to the last page.
					</EmptyState>
				) : (
					<Board readers={readers} />
				)}
			</div>
		</AppShell>
	);
}
