import { describe, expect, it } from "vitest";
import { isAllowedEmail, openSignIn } from "./session";

/** A stand-in for D1 that answers the allowlist lookup from a fixed list. */
function allowlist(emails: string[]): D1Database {
	return {
		prepare: () => ({
			bind: (email: string) => ({
				first: async () => (emails.includes(email) ? { ok: 1 } : null),
			}),
		}),
	} as unknown as D1Database;
}

const env = (overrides: { SIGN_IN?: string; ADMIN_EMAILS?: string; allowed?: string[] } = {}) => ({
	SIGN_IN: overrides.SIGN_IN,
	ADMIN_EMAILS: overrides.ADMIN_EMAILS ?? "admin@example.com",
	DB: allowlist(overrides.allowed ?? ["reader@example.com"]),
});

describe("openSignIn", () => {
	it("is on only when SIGN_IN says open", () => {
		expect(openSignIn({ SIGN_IN: "open" })).toBe(true);
		expect(openSignIn({ SIGN_IN: " Open " })).toBe(true);
		expect(openSignIn({ SIGN_IN: "approved" })).toBe(false);
		expect(openSignIn({ SIGN_IN: "" })).toBe(false);
		expect(openSignIn({ SIGN_IN: "yes" })).toBe(false);
		// A missing setting must never open the site.
		expect(openSignIn({})).toBe(false);
	});
});

describe("isAllowedEmail", () => {
	it("lets any Google account in when sign-in is open", async () => {
		expect(await isAllowedEmail(env({ SIGN_IN: "open" }), "stranger@example.com")).toBe(true);
	});

	it("allows only admins and the allowlist when sign-in is approved-only", async () => {
		const approved = env({ SIGN_IN: "approved" });
		expect(await isAllowedEmail(approved, "Admin@Example.com")).toBe(true);
		expect(await isAllowedEmail(approved, "READER@example.com")).toBe(true);
		expect(await isAllowedEmail(approved, "stranger@example.com")).toBe(false);
	});

	it("treats a missing setting as approved-only", async () => {
		expect(await isAllowedEmail(env(), "stranger@example.com")).toBe(false);
		expect(await isAllowedEmail(env(), "reader@example.com")).toBe(true);
	});
});
