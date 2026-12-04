/** Sessions, who may sign in, and the middleware that guards the API. */
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { Me } from "../../shared/types";
import type { AppEnv, Bindings } from "../env";
import { ApiFault } from "../lib/http";
import { newId, now, parseEmailList, randomToken, sha256Hex } from "../lib/util";

const SESSION_COOKIE = "bp_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const isAdminEmail = (env: Pick<Bindings, "ADMIN_EMAILS">, email: string): boolean =>
	parseEmailList(env.ADMIN_EMAILS).includes(email.toLowerCase());

/**
 * SIGN_IN "open": any Google account may sign in. Anything else, including an
 * unset value, means approved emails only, so a missing setting never opens the site.
 */
export const openSignIn = (env: Pick<Bindings, "SIGN_IN">): boolean => env.SIGN_IN?.trim().toLowerCase() === "open";

/** With open sign-in everyone is allowed; otherwise admins and the allowlist. */
export async function isAllowedEmail(env: Pick<Bindings, "ADMIN_EMAILS" | "SIGN_IN" | "DB">, email: string): Promise<boolean> {
	const normalized = email.toLowerCase();
	if (openSignIn(env) || isAdminEmail(env, normalized)) return true;
	const row = await env.DB.prepare(`SELECT 1 AS ok FROM allowed_emails WHERE email = ?`).bind(normalized).first();
	return !!row;
}

/** Finds the account for a sign-in (by Google id, then by email) or creates it. */
export async function upsertUser(
	env: Bindings,
	profile: { googleSub: string | null; email: string; name: string; avatarUrl: string | null },
): Promise<Me> {
	const email = profile.email.toLowerCase();
	const role = isAdminEmail(env, email) ? "admin" : "user";
	const timestamp = now();

	const existing = await env.DB.prepare(`SELECT id FROM users WHERE (?1 IS NOT NULL AND google_sub = ?1) OR email = ?2 LIMIT 1`)
		.bind(profile.googleSub, email)
		.first<{ id: string }>();

	const id = existing?.id ?? newId();
	if (existing) {
		await env.DB.prepare(
			`UPDATE users SET google_sub = COALESCE(?, google_sub), email = ?, name = ?, avatar_url = COALESCE(?, avatar_url), role = ?, last_login_at = ? WHERE id = ?`,
		)
			.bind(profile.googleSub, email, profile.name, profile.avatarUrl, role, timestamp, id)
			.run();
	} else {
		await env.DB.prepare(
			`INSERT INTO users (id, google_sub, email, name, avatar_url, role, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		)
			.bind(id, profile.googleSub, email, profile.name, profile.avatarUrl, role, timestamp, timestamp)
			.run();
	}
	return { id, email, name: profile.name, avatarUrl: profile.avatarUrl, role };
}

const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:";

/** Starts a session: the cookie holds a random token, the database only its hash. */
export async function createSession(c: Context<AppEnv>, userId: string): Promise<void> {
	const token = randomToken(32);
	const timestamp = now();
	await c.env.DB.prepare(`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`)
		.bind(await sha256Hex(token), userId, timestamp + SESSION_TTL_MS, timestamp)
		.run();
	setCookie(c, SESSION_COOKIE, token, {
		httpOnly: true,
		secure: isHttps(c),
		sameSite: "Lax",
		path: "/",
		maxAge: SESSION_TTL_MS / 1000,
	});
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
	const token = getCookie(c, SESSION_COOKIE);
	if (token) await c.env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(await sha256Hex(token)).run();
	deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

async function loadUser(c: Context<AppEnv>): Promise<Me | null> {
	const token = getCookie(c, SESSION_COOKIE);
	if (!token) return null;
	const row = await c.env.DB.prepare(
		`SELECT u.id, u.email, u.name, u.avatar_url, (a.email IS NOT NULL) AS allowed
		 FROM sessions s
		 JOIN users u ON u.id = s.user_id
		 LEFT JOIN allowed_emails a ON a.email = u.email
		 WHERE s.id = ? AND s.expires_at > ?`,
	)
		.bind(await sha256Hex(token), now())
		.first<{ id: string; email: string; name: string; avatar_url: string | null; allowed: number }>();
	if (!row) return null;

	// Role and access follow the current configuration, not what was true at sign-in.
	const admin = isAdminEmail(c.env, row.email);
	if (!admin && !row.allowed && !openSignIn(c.env)) return null;
	return { id: row.id, email: row.email, name: row.name, avatarUrl: row.avatar_url, role: admin ? "admin" : "user" };
}

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
	const user = await loadUser(c);
	if (!user) throw new ApiFault(401, "Please sign in.");
	c.set("user", user);
	await next();
});

/** For pages anyone may see: notes who is signed in, if anyone, without requiring it. */
export const optionalUser = createMiddleware<AppEnv>(async (c, next) => {
	c.set("viewer", await loadUser(c));
	await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
	const user = await loadUser(c);
	if (!user) throw new ApiFault(401, "Please sign in.");
	if (user.role !== "admin") throw new ApiFault(403, "Only admins can do that.");
	c.set("user", user);
	await next();
});
