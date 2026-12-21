import { describe, expect, it } from "vitest";
import { formatReadingTime, formatSessionTime, safeRedirect, signInPath } from "./format";

describe("reading durations", () => {
	it("keeps seconds on the session clock and shows whole hours and minutes on the board", () => {
		expect(formatSessionTime(5)).toBe("00:05");
		expect(formatSessionTime(3672)).toBe("1:01:12");
		expect([0, 30, 60, 3599, 3600, 90_120].map(formatReadingTime))
			.toEqual(["0m", "<1m", "1m", "59m", "1h 00m", "25h 02m"]);
	});
});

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
