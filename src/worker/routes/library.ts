/**
 * Library and persona routes.
 *
 * The library is public, so that visitors can browse before signing in: the
 * book list, a book's page and its cover need no account. A signed-in reader
 * also gets their "in progress" marks. Personas belong to an account.
 */
import { Hono } from "hono";
import type { BookDetail, Persona } from "../../shared/types";
import { optionalUser, requireUser } from "../auth/session";
import { getReadyBook, listReadyBooks, loadCast, toBookSummary, toCharacterCard } from "../db/queries";
import type { AppEnv } from "../env";
import { badRequest, notFound, readJson } from "../lib/http";
import { newId, now } from "../lib/util";

export const libraryRoutes = new Hono<AppEnv>();
libraryRoutes.use("/books", optionalUser);
libraryRoutes.use("/books/*", optionalUser);
libraryRoutes.use("/personas", requireUser);
libraryRoutes.use("/personas/*", requireUser);

libraryRoutes.get("/books", async (c) => c.json({ books: await listReadyBooks(c.env, c.var.viewer?.id ?? null) }));

libraryRoutes.get("/books/:id", async (c) => {
	const row = await getReadyBook(c.env, c.req.param("id"), c.var.viewer?.id ?? null);
	if (!row) throw notFound("That book is not in the library.");
	const cast = await loadCast(c.env, row.id);
	const book: BookDetail = { ...toBookSummary(row), characters: cast.map(toCharacterCard) };
	return c.json({ book });
});

/** What a stored cover may be served as, by file extension. */
const COVER_TYPES: Record<string, string> = {
	svg: "image/svg+xml",
	png: "image/png",
	jpg: "image/jpeg",
	webp: "image/webp",
};

libraryRoutes.get("/books/:id/cover", async (c) => {
	const row = await c.env.DB.prepare(`SELECT cover_key FROM books WHERE id = ? AND status = 'ready'`)
		.bind(c.req.param("id"))
		.first<{ cover_key: string | null }>();
	const key = row?.cover_key ?? "";
	const contentType = COVER_TYPES[key.slice(key.lastIndexOf(".") + 1)];
	const object = contentType ? await c.env.BUCKET.get(key) : null;
	if (!object) throw notFound("This book has no cover picture.");

	return new Response(object.body, {
		headers: {
			"content-type": contentType,
			// The address changes whenever the cover does (see coverUrl), so a cached copy
			// never goes stale. Covers are public, like the library itself.
			"cache-control": "public, max-age=31536000, immutable",
			// Covers are shown through <img>, where a drawing cannot run or load anything.
			// These make the same true if someone opens the address directly.
			"content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
			"x-content-type-options": "nosniff",
		},
	});
});

// ---------------------------------------------------------------- personas
const MAX_PERSONAS = 20;

libraryRoutes.get("/personas", async (c) => {
	const { results } = await c.env.DB.prepare(`SELECT id, name, description FROM personas WHERE user_id = ? ORDER BY created_at`)
		.bind(c.var.user.id)
		.all<Persona>();
	return c.json({ personas: results });
});

libraryRoutes.post("/personas", async (c) => {
	const body = await readJson<{ name?: string; description?: string }>(c.req.raw);
	const name = (body.name ?? "").trim();
	const description = (body.description ?? "").trim();
	if (!name) throw badRequest("Give the persona a name.");
	if (name.length > 60) throw badRequest("Persona names can be up to 60 characters.");
	if (description.length > 1000) throw badRequest("Persona descriptions can be up to 1,000 characters.");

	const count = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM personas WHERE user_id = ?`).bind(c.var.user.id).first<{ n: number }>();
	if ((count?.n ?? 0) >= MAX_PERSONAS) throw badRequest(`You can keep up to ${MAX_PERSONAS} personas. Delete one first.`);

	const persona: Persona = { id: newId(), name, description };
	await c.env.DB.prepare(`INSERT INTO personas (id, user_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)`)
		.bind(persona.id, c.var.user.id, name, description, now())
		.run();
	return c.json({ persona });
});

libraryRoutes.delete("/personas/:id", async (c) => {
	await c.env.DB.prepare(`DELETE FROM personas WHERE id = ? AND user_id = ?`).bind(c.req.param("id"), c.var.user.id).run();
	return c.json({ ok: true });
});
