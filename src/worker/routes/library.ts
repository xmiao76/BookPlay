/** Library and persona routes: what every signed-in user can read. */
import { Hono } from "hono";
import type { BookDetail, Persona } from "../../shared/types";
import { requireUser } from "../auth/session";
import { getReadyBook, listReadyBooks, loadCast, toBookSummary, toCharacterCard } from "../db/queries";
import type { AppEnv } from "../env";
import { badRequest, notFound, readJson } from "../lib/http";
import { newId, now } from "../lib/util";

export const libraryRoutes = new Hono<AppEnv>();
libraryRoutes.use("*", requireUser);

libraryRoutes.get("/books", async (c) => c.json({ books: await listReadyBooks(c.env, c.var.user.id) }));

libraryRoutes.get("/books/:id", async (c) => {
	const row = await getReadyBook(c.env, c.req.param("id"), c.var.user.id);
	if (!row) throw notFound("That book is not in the library.");
	const cast = await loadCast(c.env, row.id);
	const book: BookDetail = { ...toBookSummary(row), characters: cast.map(toCharacterCard) };
	return c.json({ book });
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
