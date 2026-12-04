import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import type { AuthConfig, Me } from "../../shared/types";
import { AppShell } from "../components/AppShell";
import { Button, ButtonLink } from "../components/Button";
import { Notice } from "../components/Notice";
import { PageLoading } from "../components/Spinner";
import { ApiRequestError, api, setUnauthorizedHandler, toApiError } from "./api";
import { AuthContext, useAuth, type AuthContextValue } from "./auth-context";
import { signInPath } from "./format";

interface Session {
	status: "loading" | "ready" | "error";
	user: Me | null;
	config: AuthConfig | null;
	error: string | null;
}

const LOADING: Session = { status: "loading", user: null, config: null, error: null };

/** Who is signed in (null on 401) and how this deployment lets people sign in. */
async function loadSession(signal: AbortSignal): Promise<{ user: Me | null; config: AuthConfig }> {
	const [config, user] = await Promise.all([
		api.authConfig(signal),
		api.me(signal).then(
			(result) => result.user,
			(err: unknown) => {
				if (err instanceof ApiRequestError && err.status === 401) return null;
				throw err;
			},
		),
	]);
	return { config, user };
}

/** Loads /api/me and /api/auth/config once and shares the result with the app. */
export function AuthProvider({ children }: { children: ReactNode }) {
	const [session, setSession] = useState<Session>(LOADING);
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		const controller = new AbortController();
		loadSession(controller.signal).then(
			({ user, config }) => {
				if (!controller.signal.aborted) {
					setSession({ status: "ready", user, config, error: null });
				}
			},
			(err: unknown) => {
				if (!controller.signal.aborted) {
					setSession({ ...LOADING, status: "error", error: toApiError(err).message });
				}
			},
		);
		return () => controller.abort();
	}, [attempt]);

	// A 401 from any later call means the session ended: drop the user, so public
	// pages show their signed-out version and <RequireAuth> sends them to sign in.
	useEffect(() => {
		setUnauthorizedHandler(() => {
			setSession((current) => (current.user ? { ...current, user: null } : current));
		});
		return () => setUnauthorizedHandler(null);
	}, []);

	const setUser = useCallback((user: Me | null) => {
		setSession((current) => ({ ...current, user }));
	}, []);

	const reload = useCallback(() => {
		setSession(LOADING);
		setAttempt((n) => n + 1);
	}, []);

	const value = useMemo<AuthContextValue>(
		() => ({ ...session, setUser, reload }),
		[session, setUser, reload],
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Shown when the session itself could not be loaded (server down, offline). */
function SessionError({ message, onRetry }: { message: string | null; onRetry: () => void }) {
	return (
		<div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4">
			<Notice
				tone="error"
				title="We couldn't open the reading room"
				action={
					<Button size="sm" onClick={onRetry}>
						Try again
					</Button>
				}
			>
				{message ?? "Please try again in a moment."}
			</Notice>
		</div>
	);
}

/**
 * Renders the nested routes once it is known whether anyone is signed in, so a
 * public page never flashes its signed-out version for a signed-in reader.
 */
export function SessionReady() {
	const { status, error, reload } = useAuth();
	if (status === "loading") return <PageLoading fullScreen label="Opening the reading room…" />;
	if (status === "error") return <SessionError message={error} onRetry={reload} />;
	return <Outlet />;
}

/** Route guard for pages that need an account: sends a signed-out visitor to sign in, then back. */
export function RequireAuth() {
	const { user } = useAuth();
	const location = useLocation();
	if (!user) return <Navigate to={signInPath(`${location.pathname}${location.search}`)} replace />;
	return <Outlet />;
}

/** Route guard for admin screens. Use inside <RequireAuth>. */
export function RequireAdmin() {
	const { user } = useAuth();
	if (user?.role === "admin") return <Outlet />;
	return (
		<AppShell>
			<div className="mx-auto max-w-lg pt-10">
				<Notice
					tone="error"
					title="Not allowed"
					action={
						<ButtonLink to="/" size="sm">
							Back to the library
						</ButtonLink>
					}
				>
					This page is for administrators only.
				</Notice>
			</div>
		</AppShell>
	);
}
