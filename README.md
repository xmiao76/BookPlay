# BookPlay

Turn a plain-text book into a story you can play. A signed-in reader picks a book, picks a character (or brings their own persona), and plays the story turn by turn: an AI narrator sets each scene and the book's characters answer in their own voices.

- **Book arc** follows the book's plot. The engine tracks story beats, nudges the story on when it stalls, and answers detours in-world.
- **Go off script** keeps the world and cast but lets the player lead.
- Admins add books by uploading a `.txt` file; a background job turns it into parts, story beats and a cast.

## Stack

| Piece | What |
|---|---|
| Web app | React + Vite + Tailwind, served as Cloudflare Worker static assets |
| API | Hono on the same Worker (`/api/*`) |
| Database | Cloudflare D1 (`migrations/`) |
| Files | Cloudflare R2 (uploaded book text) |
| Book processing | Cloudflare Workflow `IngestBookWorkflow` |
| Play turns | Durable Object `PlaythroughDO`, one per playthrough |
| AI | DeepSeek (`deepseek-flash` for play, `deepseek-v4-pro` for processing) |
| Sign-in | Google OAuth, restricted to an email allowlist |

Source layout:

```
src/shared/types.ts     API contract shared by Worker and web app
src/worker/             API routes, auth, book processing, story engine
  ingest/               text cleanup, splitting, prompts, the Workflow
  story/                beat tracking, prompt building, stream parsing, the Durable Object
src/react-app/          the web app
migrations/             D1 schema
samples/                three public-domain books used by the tests
```

## Run it locally

Requires Node 22+.

```bash
npm install
```

```bash
cp .dev.vars.example .dev.vars
```

Edit `.dev.vars` and set `DEEPSEEK_API_KEY`. Then create the local database and start the app:

```bash
npm run db:migrate:local
```

```bash
npm run dev
```

Open http://localhost:5173. With `DEV_LOGIN=1` in `.dev.vars` the sign-in page shows a development sign-in that works only on localhost; sign in as the email in `ADMIN_EMAILS` (default `admin@bookplay.test`) to get the admin page, then upload a book from `samples/`.

Other commands: `npm test` (unit tests), `npm run build`, `npm run lint`.

### Trying it without a DeepSeek key

`npm run mock:llm` starts a local stand-in for DeepSeek that returns canned replies. Set `DEEPSEEK_BASE_URL=http://127.0.0.1:8788` in `.dev.vars` and restart `npm run dev`. Uploads, processing, streaming and saving all work; the story text is placeholder. Remove the line again to use the real model, and reprocess any book that was processed against the stand-in.

## Deploy to Cloudflare

Needs the Workers Paid plan (book processing uses Workflows with many AI calls per book).

1. Sign in: `npx wrangler login`
2. Create the database and copy the printed `database_id` into `wrangler.jsonc`:
   `npx wrangler d1 create bookplay`
3. Create the file bucket: `npx wrangler r2 bucket create bookplay`
   (R2 has to be switched on once per account in the Cloudflare dashboard, under Storage & databases → R2.)
4. Apply the schema: `npm run db:migrate:remote`
5. Deploy: `npm run deploy`
6. Set the secrets (each command prompts for the value). `ADMIN_EMAILS` is the comma-separated list of Google account emails that are admins; it is a secret so the addresses stay out of the repository.
   `npx wrangler secret put DEEPSEEK_API_KEY`
   `npx wrangler secret put GOOGLE_CLIENT_ID`
   `npx wrangler secret put GOOGLE_CLIENT_SECRET`
   `npx wrangler secret put ADMIN_EMAILS`

The Worker is named `bookplay`, so the site is served at `https://bookplay.<account-subdomain>.workers.dev`.

### Google sign-in

In Google Cloud Console → APIs & Services → Credentials, create an OAuth client of type **Web application** and add these authorized redirect URIs:

- `http://localhost:5173/api/auth/google/callback`
- `https://<your-domain>/api/auth/google/callback`

Only emails in `ADMIN_EMAILS` or on the allowlist (Admin → Access) can sign in. Never set `DEV_LOGIN` in production; it is ignored anywhere but localhost regardless.

## How a book becomes playable

1. **Clean** – strip Project Gutenberg wrappers, contents lists and hard line wraps.
2. **Split** – chapter-aware parts of about 2,800 words.
3. **Analyse each part** – summary, ordered story beats (with who is present), character notes.
4. **Cast** – merge the notes into at most 20 characters with profiles; link beats to them.
5. **Story bible** – plot summary, one-line description, style notes.

Each play turn sends DeepSeek the bible, the cast, the original text of the current part, the recent turns and a short "director's note" naming the next beat. The model replies in a line-tagged format (`@narrator: …`, `@Dorothy: …`, `@state: {…}`) that is streamed to the browser message by message.
