import { Link } from "react-router";
import { useAuth } from "../lib/auth-context";
import { APP_NAME } from "../lib/format";

/** The mark: a small bound book with a ribbon and a "play" triangle on its cover. */
export function BookMark({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className ?? "size-6"}>
			<rect x="4" y="2.5" width="16" height="19" rx="2.5" className="fill-forest" />
			<path d="M7.5 2.5v19" className="stroke-paper/35" strokeWidth="1" />
			<path d="M11 8.6v6.8l5.4-3.4z" className="fill-paper" />
			<path d="M15.2 2.5h2.6v5.6l-1.3-1-1.3 1z" className="fill-gold" />
		</svg>
	);
}

/** Mark plus the app's name, linking home unless `asLink` is false. */
export function Wordmark({ asLink = true, large = false }: { asLink?: boolean; large?: boolean }) {
	const { config } = useAuth();
	const content = (
		<>
			<BookMark className={large ? "size-9" : "size-6"} />
			<span
				className={`font-serif font-semibold tracking-tight text-ink ${large ? "text-4xl" : "text-xl"}`}
			>
				{config?.appName || APP_NAME}
			</span>
		</>
	);
	const layout = `inline-flex items-center ${large ? "gap-3" : "gap-2"}`;
	return asLink ? (
		<Link to="/" className={`${layout} rounded-md`}>
			{content}
		</Link>
	) : (
		<span className={layout}>{content}</span>
	);
}
