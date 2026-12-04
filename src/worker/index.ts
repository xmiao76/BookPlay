/**
 * Worker entry point: the JSON API under /api, plus the two classes Cloudflare
 * instantiates by name (the book-processing Workflow and the per-playthrough
 * Durable Object). The React app itself is served as static assets.
 */
import { Hono } from "hono";
import { authRoutes } from "./auth/routes";
import type { AppEnv } from "./env";
import { ApiFault } from "./lib/http";
import { adminRoutes } from "./routes/admin";
import { leaderboardRoutes } from "./routes/leaderboard";
import { libraryRoutes } from "./routes/library";
import { playthroughRoutes } from "./routes/playthroughs";

export { IngestBookWorkflow } from "./ingest/workflow";
export { PlaythroughDO } from "./story/playthrough-do";

const api = new Hono<AppEnv>();

// Auth first: it has the only routes that work without a session.
api.route("/", authRoutes);
api.route("/admin", adminRoutes);
// The public routes (library, leaderboard) must stay above playthroughRoutes:
// its use("*", requireUser) covers every /api path, and would answer a visitor
// with 401 before a route registered after it was reached.
api.route("/", libraryRoutes);
api.route("/", leaderboardRoutes);
api.route("/", playthroughRoutes);

const app = new Hono<AppEnv>();
app.route("/api", api);

app.notFound((c) => c.json({ error: "Not found." }, 404));

app.onError((error, c) => {
	if (error instanceof ApiFault) return c.json({ error: error.message }, error.status);
	console.error("Unhandled error:", error);
	return c.json({ error: "Something went wrong on our side. Please try again." }, 500);
});

export default app;
