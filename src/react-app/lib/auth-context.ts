import { createContext, useContext } from "react";
import type { AuthConfig, Me } from "../../shared/types";

export interface AuthContextValue {
	/** "loading" until both /api/me and /api/auth/config have answered. */
	status: "loading" | "ready" | "error";
	/** Null when nobody is signed in. */
	user: Me | null;
	config: AuthConfig | null;
	/** Why the session could not be loaded (status === "error"). */
	error: string | null;
	/** Set after a successful sign-in, or to null after signing out. */
	setUser: (user: Me | null) => void;
	/** Ask the server again who is signed in. */
	reload: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
	const value = useContext(AuthContext);
	if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
	return value;
}
