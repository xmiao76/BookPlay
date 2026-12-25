import { Hono, type Context, type Next } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv, Bindings } from "../env";
import { ApiFault } from "../lib/http";
import { playthroughRoutes } from "./playthroughs";

vi.mock("../auth/session", () => ({
	requireUser(c: Context, next: Next) {
		c.set("user", { id: "reader" });
		return next();
	},
}));

const app = new Hono<AppEnv>();
app.route("/api", playthroughRoutes);
app.onError((error, c) => {
	if (error instanceof ApiFault) return c.json({ error: error.message }, error.status);
	throw error;
});

describe("reading-time API", () => {
	it("returns the server clock on both a rejected report and its successful retry", async () => {
		const run = vi.fn();
		const bind = vi.fn(() => ({ first: () => ({}), run }));
		const env = { DB: { prepare: () => ({ bind }) } } as unknown as Bindings;
		const post = (to: number) => app.request("/api/playthroughs/story/reading-time", {
			method: "POST",
			body: JSON.stringify({ from: to - 30_000, to, idleAt: 0 }),
		}, env);
		const before = Date.now();
		const rejected = await post(before + 60_000);
		expect(rejected.status).toBe(400);
		expect(run).not.toHaveBeenCalled();
		const serverTime = Number(rejected.headers.get("X-BookPlay-Time"));
		expect(serverTime).toBeGreaterThanOrEqual(before);
		expect(serverTime).toBeLessThanOrEqual(Date.now());
		const saved = await post(serverTime);
		expect(saved.status).toBe(204);
		expect(Number(saved.headers.get("X-BookPlay-Time"))).toBeGreaterThanOrEqual(serverTime);
		expect(run).toHaveBeenCalledOnce();
	});
});
