/**
 * Sign-in routes.
 *
 * Google: OAuth 2.0 authorization-code flow with `state`, `nonce` and PKCE.
 * The transient values ride in a short-lived HttpOnly cookie; the ID token is
 * received straight from Google's token endpoint over TLS, so its claims are
 * checked (issuer, audience, expiry, nonce) without fetching signing keys.
 */
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AuthConfig } from "../../shared/types";
import type { AppEnv } from "../env";
import { ApiFault, badRequest, readJson } from "../lib/http";
import { readingSettings } from "../lib/reading-time";
import { base64UrlDecode, now, randomToken, sha256Base64Url } from "../lib/util";
import { createSession, destroySession, isAdminEmail, isAllowedEmail, openSignIn, requireUser, upsertUser } from "./session";

const OAUTH_COOKIE = "bp_oauth";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

interface OAuthState {
	state: string;
	nonce: string;
	verifier: string;
	redirect: string;
}

interface IdTokenClaims {
	iss?: string;
	aud?: string;
	exp?: number;
	nonce?: string;
	sub?: string;
	email?: string;
	email_verified?: boolean | string;
	name?: string;
	picture?: string;
}

/** Only same-site paths are accepted as post-login destinations. */
const safeRedirect = (value: string | undefined): string =>
	value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : "/";

const isLocalhost = (url: string): boolean => {
	const host = new URL(url).hostname;
	return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
};

const callbackUrl = (requestUrl: string): string => `${new URL(requestUrl).origin}/api/auth/google/callback`;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const authRoutes = new Hono<AppEnv>();

authRoutes.get("/auth/config", (c) => {
	const config: AuthConfig = {
		appName: c.env.APP_NAME,
		google: !!(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET),
		devLogin: c.env.DEV_LOGIN === "1" && isLocalhost(c.req.url),
		openSignIn: openSignIn(c.env),
		reading: readingSettings(c.env),
	};
	return c.json(config);
});

authRoutes.get("/me", requireUser, (c) => c.json({ user: c.var.user }));

authRoutes.post("/auth/logout", async (c) => {
	await destroySession(c);
	return c.json({ ok: true });
});

authRoutes.get("/auth/google/start", async (c) => {
	if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) return c.redirect("/login?error=oauth_failed");

	const pending: OAuthState = {
		state: randomToken(24),
		nonce: randomToken(24),
		verifier: randomToken(48),
		redirect: safeRedirect(c.req.query("redirect")),
	};
	setCookie(c, OAUTH_COOKIE, btoa(JSON.stringify(pending)), {
		httpOnly: true,
		secure: new URL(c.req.url).protocol === "https:",
		sameSite: "Lax",
		path: "/api/auth",
		maxAge: 600,
	});

	const url = new URL(GOOGLE_AUTH_URL);
	url.search = new URLSearchParams({
		client_id: c.env.GOOGLE_CLIENT_ID,
		redirect_uri: callbackUrl(c.req.url),
		response_type: "code",
		scope: "openid email profile",
		state: pending.state,
		nonce: pending.nonce,
		code_challenge: await sha256Base64Url(pending.verifier),
		code_challenge_method: "S256",
		prompt: "select_account",
	}).toString();
	return c.redirect(url.toString());
});

authRoutes.get("/auth/google/callback", async (c) => {
	const cookie = getCookie(c, OAUTH_COOKIE);
	deleteCookie(c, OAUTH_COOKIE, { path: "/api/auth" });

	try {
		if (!cookie || !c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) throw new Error("Sign-in was not started here.");
		const pending = JSON.parse(atob(cookie)) as OAuthState;
		const code = c.req.query("code");
		if (!code || c.req.query("state") !== pending.state) throw new Error("State mismatch.");

		const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				code,
				client_id: c.env.GOOGLE_CLIENT_ID,
				client_secret: c.env.GOOGLE_CLIENT_SECRET,
				redirect_uri: callbackUrl(c.req.url),
				grant_type: "authorization_code",
				code_verifier: pending.verifier,
			}),
		});
		if (!tokenResponse.ok) throw new Error(`Token exchange failed (${tokenResponse.status}).`);
		const { id_token: idToken } = (await tokenResponse.json()) as { id_token?: string };
		if (!idToken) throw new Error("No ID token returned.");

		const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(idToken.split(".")[1] ?? ""))) as IdTokenClaims;
		const verified = claims.email_verified === true || claims.email_verified === "true";
		if (
			!GOOGLE_ISSUERS.includes(claims.iss ?? "") ||
			claims.aud !== c.env.GOOGLE_CLIENT_ID ||
			(claims.exp ?? 0) * 1000 < now() ||
			claims.nonce !== pending.nonce ||
			!claims.sub ||
			!claims.email ||
			!verified
		) {
			throw new Error("ID token claims were not acceptable.");
		}

		if (!(await isAllowedEmail(c.env, claims.email))) return c.redirect("/login?error=not_allowed");

		const user = await upsertUser(c.env, {
			googleSub: claims.sub,
			email: claims.email,
			name: claims.name || claims.email.split("@")[0],
			avatarUrl: claims.picture ?? null,
		});
		await createSession(c, user.id);
		return c.redirect(pending.redirect);
	} catch (error) {
		console.error("Google sign-in failed:", error instanceof Error ? error.message : error);
		return c.redirect("/login?error=oauth_failed");
	}
});

/**
 * Development sign-in: lets a developer act as any email without Google.
 * Requires DEV_LOGIN=1 and a localhost request, so it cannot work on a deployed site.
 */
authRoutes.post("/auth/dev-login", async (c) => {
	if (c.env.DEV_LOGIN !== "1" || !isLocalhost(c.req.url)) throw new ApiFault(404, "Not found.");
	const body = await readJson<{ email?: string; name?: string }>(c.req.raw);
	const email = (body.email ?? "").trim().toLowerCase();
	if (!EMAIL.test(email)) throw badRequest("Enter a valid email address.");

	if (!isAdminEmail(c.env, email)) {
		await c.env.DB.prepare(`INSERT OR IGNORE INTO allowed_emails (email, added_by, created_at) VALUES (?, 'dev-login', ?)`)
			.bind(email, now())
			.run();
	}
	const user = await upsertUser(c.env, {
		googleSub: null,
		email,
		name: body.name?.trim() || email.split("@")[0],
		avatarUrl: null,
	});
	await createSession(c, user.id);
	return c.json({ user });
});
