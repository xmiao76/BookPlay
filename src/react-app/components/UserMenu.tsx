import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { api, toApiError } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { signInPath } from "../lib/format";
import { Avatar } from "./Avatar";
import { ButtonLink } from "./Button";
import { ChevronDownIcon } from "./icons";

const ITEM =
	"block w-full rounded-md px-3 py-2 text-left font-sans text-sm text-ink hover:bg-ink/5 disabled:opacity-50";

/** Header control: Sign in for visitors; for readers, who is signed in, the Admin link for admins, and Sign out. */
export function UserMenu() {
	const { user, setUser } = useAuth();
	const navigate = useNavigate();
	const location = useLocation();
	const [open, setOpen] = useState(false);
	const [signingOut, setSigningOut] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const buttonRef = useRef<HTMLButtonElement>(null);
	const panelId = useId();

	// While open: close on a press outside or on Escape.
	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			setOpen(false);
			buttonRef.current?.focus();
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);

	if (!user) {
		// Visitors browse freely; signing in brings them back to the same page.
		return (
			<ButtonLink to={signInPath(`${location.pathname}${location.search}`)} size="sm" variant="primary">
				Sign in
			</ButtonLink>
		);
	}

	async function signOut() {
		setSigningOut(true);
		setError(null);
		try {
			await api.logout();
		} catch (err) {
			setError(toApiError(err).message);
			setSigningOut(false);
			return;
		}
		// Back to the library, which anyone may browse.
		navigate("/", { replace: true });
		setUser(null);
	}

	return (
		<div ref={rootRef} className="relative">
			<button
				ref={buttonRef}
				type="button"
				aria-expanded={open}
				aria-controls={panelId}
				onClick={() => setOpen((value) => !value)}
				className="flex items-center gap-2 rounded-full py-1 pr-2 pl-1 font-sans text-sm text-ink-soft hover:bg-ink/5 hover:text-ink"
			>
				<Avatar name={user.name || user.email} src={user.avatarUrl} size="sm" />
				{/* Hidden visually on phones, but still the button's accessible name. */}
				<span className="max-w-40 truncate max-sm:sr-only">{user.name || user.email}</span>
				<ChevronDownIcon className="size-4" />
			</button>

			{open ? (
				<div
					id={panelId}
					className="absolute right-0 z-40 mt-2 w-60 animate-rise rounded-xl border border-line bg-card p-1.5 shadow-soft"
				>
					<div className="border-b border-line px-3 pt-1.5 pb-2.5">
						<p className="truncate font-sans text-sm font-semibold text-ink">
							{user.name || user.email}
						</p>
						<p className="truncate font-sans text-xs text-ink-faint">{user.email}</p>
					</div>
					<div className="pt-1.5">
						{user.role === "admin" ? (
							<Link to="/admin" className={ITEM} onClick={() => setOpen(false)}>
								Admin
							</Link>
						) : null}
						<button type="button" className={ITEM} disabled={signingOut} onClick={signOut}>
							{signingOut ? "Signing out…" : "Sign out"}
						</button>
						{error ? (
							<p role="alert" className="px-3 py-1.5 font-sans text-xs text-rust">
								{error}
							</p>
						) : null}
					</div>
				</div>
			) : null}
		</div>
	);
}
