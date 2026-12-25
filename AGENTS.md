# BookPlay

BookPlay turns EPUB and plain-text books into interactive stories. Readers choose a book and a character or bring their own persona. An AI narrator sets the scene and the cast responds in character.

This directory contains the Git repository, `package.json` and `wrangler.jsonc`. Run npm and Wrangler here with Node 22 or later. Read [README.md](README.md) before changing setup, deployment or model settings.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the app at http://localhost:5173 |
| `npm test` | Run Vitest, including the three public-domain fixtures under `samples/` |
| `npm run lint` | Run ESLint |
| `npm run build` | Type-check and build the app and Worker |
| `npm run check` | Build and run a Wrangler deployment dry run |
| `npm run mock:llm` | Serve canned model responses at http://127.0.0.1:8788 |
| `npm run db:migrate:local` | Apply D1 migrations to the local database |
| `npm run cf-typegen` | Regenerate `worker-configuration.d.ts` from the bindings |

For a fresh checkout, install dependencies, copy `.dev.vars.example` to `.dev.vars` if absent and apply local migrations. For keyless testing, point `LLM_BASE_URL` at the running mock and restart Vite. Local sign-in requires `DEV_LOGIN=1` on localhost. The example admin is `admin@bookplay.test`.

## Product decisions

Keep these choices unless the user requests a change.

- The public library is the home page. Visitors can browse books, covers and characters. Require Google sign-in when starting or continuing a story. Only admins can open the admin page and upload `.txt` or DRM-free `.epub` books to the shared library.
- Preserve the behavior of [Character.ai Labs Books](https://labs.character.ai/books) where the flows match. **All books** opens **Play**. **In progress** opens **Your playthroughs**. Keep BookPlay's visual design, branding and artwork original.
- **Book arc** follows ordered beats. Nudge stalled scenes forward, handle detours in-world and let the reader control their own character. **Go off script** lets the player lead in the same setting with the same cast. Defer Alt Universes and keep `variant_id` reserved. The owner declined a per-reader spending cap.
- The app accepts any Google account with `SIGN_IN` set to `open`. Setting it to `approved` or omitting it restricts access to Admin → Access and `ADMIN_EMAILS`. Only `ADMIN_EMAILS` grants admin privileges. Google OAuth's publishing status can independently limit sign-in.
- The public leaderboard at `/leaderboard` ranks the top 100 readers by **distinct books finished in Book arc**. Ties share rank. Go off script has no ending. Keep masking in `src/worker/lib/leaderboard.ts` on the server. Only the viewer sees their own email in full. Omit user IDs and names, and keep the sign-in disclosure in sync. Ask before making any identity public.

## Where to work

| Path | Responsibility |
| --- | --- |
| `src/shared/types.ts` | API contract shared by the Worker and the browser |
| `src/react-app/` | React 19, Vite and Tailwind 4 pages, components and client helpers |
| `src/worker/index.ts`, `src/worker/routes/`, `src/worker/auth/` | Hono API, Google OAuth, sessions, library, admin and playthroughs |
| `src/worker/db/` and `migrations/` | Cloudflare D1 queries and schema, including saved play history |
| `src/worker/ingest/` | Cloudflare Workflow `IngestBookWorkflow` bound as `INGEST`, text processing and covers |
| `src/worker/story/` | One `PlaythroughDO` per playthrough via `PLAYTHROUGH`, beat tracking, prompts and streams |
| `src/worker/llm/` | Provider configuration, protocol adapters and images |

The Worker serves static assets and handles `/api/*` first, including the OAuth callback. R2 stores uploaded text and covers.

### Book processing and play

The admin upload route extracts EPUB text in spine order before queuing the same workflow as plain text. Store only the source text in R2. Admin overrides take precedence over EPUB title and author metadata.

Keep ingestion within the Workers Free allowance. Each Workflow instance handles up to eight missing analyses and starts a successor. An instance with no missing analyses handles the cast, story bible and cover with a fresh request allowance. The current instance ID uses the book ID and `books.attempt`. A saved part summary marks completed analysis. Retry resumes unfinished parts.

1. Strip Gutenberg wrappers, contents lists and hard wraps. Split at chapter boundaries where possible, targeting 2,800 words per part.
2. Extract summaries, ordered beats, participants and character notes. Merge profiles into a cast of at most 20 and link the beats to the cast. Large books and truncated single cast replies use `cast-workflow.ts` and `roster.ts` to select identities and write profiles in small groups.
3. Build the story bible with a plot summary, one-line description and style notes. A failed cover must leave the book playable with a typeset fallback.
4. For each turn, send the bible, cast, current part's original text, recent turns and a director's note about the next beat. Stream tagged lines such as `@narrator:`, `@Dorothy:` and `@state:`. Preserve the distinction between actions in asterisks and spoken dialogue.

Keep `src/worker/story/prompt.ts` concise. Target at most about 95 words per regular turn, with 35–55 words of narration and usually one or two character lines of 8–30 words each. Opening narration runs 60–110 words. Ask before increasing these lengths.

### Models and covers

- Route model calls through `src/worker/llm/`. The official DeepSeek API uses `deepseek-flash` for play and ingestion. Covers inherit the ingestion model unless `MODEL_COVER` overrides it.
- `LLM_PROTOCOL` supports OpenAI Chat Completions (`openai`) and Anthropic Messages (`anthropic`). Keep both adapters. DeepSeek has been tested end to end on both. Other providers and the image adapter have unit and mock coverage only.
- Change provider settings in `wrangler.jsonc` and redeploy to apply them. Admin → Models displays and tests the configuration. Job-specific `PLAY_`, `INGEST_` and `COVER_` settings override `LLM_` defaults. Never forward a key to another host.
- With `COVER_ART` set to `svg`, a text model draws the cover. Always rebuild its output using the shape and attribute allowlist in `src/worker/ingest/svg.ts` and display only through `<img>`. The optional image adapter uses `COVER_ART` set to `image`.

## Production and secrets

- Keep the Worker name `bookplay` and [production URL](https://bookplay.xmiao76.workers.dev) stable. The D1 database and R2 bucket are both named `bookplay`. Cloudflare reported Workers Free on December 22, 2026. Confirm the plan before relying on paid limits or recovery windows.
- `npm run db:migrate:remote` changes production D1. `npm run deploy` builds and publishes the Worker. Worker secrets persist across deployments.
- Keep secret values in ignored `.dev.vars` locally and Worker secrets in production. These include `LLM_API_KEY` (legacy DeepSeek fallback `DEEPSEEK_API_KEY`), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `ADMIN_EMAILS`. Keep admin addresses out of version control.
- Never print credentials or ask for them in chat. Have the owner enter them in `.dev.vars` or via `npx wrangler secret put <NAME>`. Never enable `DEV_LOGIN` in production.
