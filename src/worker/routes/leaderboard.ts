/**
 * The public leaderboard. Anyone may view it; a signed-in reader also sees
 * their own row with their full email. Everyone else's address is partly
 * hidden here, before it leaves the server.
 */
import { Hono } from "hono";
import type { LeaderboardEntry } from "../../shared/types";
import { optionalUser } from "../auth/session";
import { listCompletedReaders } from "../db/queries";
import type { AppEnv } from "../env";
import { rankReaders } from "../lib/leaderboard";

export const leaderboardRoutes = new Hono<AppEnv>();
leaderboardRoutes.use("/leaderboard", optionalUser);

leaderboardRoutes.get("/leaderboard", async (c) => {
	const readers: LeaderboardEntry[] = rankReaders(await listCompletedReaders(c.env), c.var.viewer?.id ?? null);
	// The response depends on who is asking (their own row is unmasked), so no shared caching.
	c.header("cache-control", "private, no-store");
	return c.json({ readers });
});
