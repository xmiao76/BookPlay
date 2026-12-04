import { describe, expect, it } from "vitest";
import { safeRedirect, signInPath } from "./format";

describe("signInPath", () => {
	it("comes back to the page the visitor was on", () => {
		expect(signInPath("/books/abc")).toBe("/login?redirect=%2Fbooks%2Fabc");
		expect(signInPath("/books/abc?as=abc%3Adorothy&mode=sandbox")).toBe(
			`/login?redirect=${encodeURIComponent("/books/abc?as=abc%3Adorothy&mode=sandbox")}`,
		);
		expect(signInPath("/play/123")).toBe("/login?redirect=%2Fplay%2F123");
	});

	it("needs no return address for the library", () => {
		expect(signInPath("/")).toBe("/login");
	});

	it("never sends anyone off the site or back into the sign-in page", () => {
		expect(signInPath("https://evil.example/")).toBe("/login");
		expect(signInPath("//evil.example/")).toBe("/login");
		expect(signInPath("/login?redirect=/admin")).toBe("/login");
		expect(signInPath("/api/me")).toBe("/login");
	});
});

describe("safeRedirect", () => {
	it("keeps same-site paths and refuses everything else", () => {
		expect(safeRedirect("/admin")).toBe("/admin");
		expect(safeRedirect(null)).toBe("/");
		expect(safeRedirect("/\\evil.example")).toBe("/");
	});
});
