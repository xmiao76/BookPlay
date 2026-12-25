# BookPlay

Turn an EPUB or plain-text book into a story you can play. A reader picks a book, chooses a character or brings their own persona, and plays the story turn by turn. An AI narrator sets each scene and the book's characters answer in their own voices.

**Live site:** https://bookplay.xmiao76.workers.dev

## About

BookPlay is inspired by the [Books](https://labs.character.ai/books) feature of Character.ai Labs. Character.ai offers only a limited number of books, so I built this application to turn English ebooks in EPUB or plain-text format into books you can play.

Everyone is welcome to sign in with a Google account to read and play these books.

Please contact me if you would like me to upload new books for you, or if you would like to become a book admin and upload your own books to play with. My email address is xmiao76@gmail.com.

Thank you.

## Features

- **The library is public.** Anyone can browse the books, their covers and characters. Signing in with Google is asked for only when someone starts or continues a story, and for the admin page.
- **Reading timer** shows **Reading** or **Paused** and the elapsed active time for the current visit to a story. It pauses when you switch away or stop interacting for two minutes by default.
- **Leaderboard** (`/leaderboard`, linked from the library) ranks readers by how many different books they have finished in Book arc mode. It also shows total tracked reading time across both modes, including unfinished stories. The server masks email addresses (`jo•••@gmail.com`) and shows the signed-in reader their own address in full.

- **Book arc** follows the book's plot. The engine tracks story beats, nudges the story on when it stalls, and answers detours in-world.
- **Go off script** keeps the world and cast but lets the player lead.
- Admins can upload a `.txt` or `.epub` file or paste text. A background job turns the book into parts, story beats, a cast and a cover picture.
- The AI models are swappable: any provider that speaks the OpenAI or Anthropic chat format works (see [Switching models](#switching-models)).

## Stack

| Piece | What |
|---|---|
| Web app | React + Vite + Tailwind, served as Cloudflare Worker static assets |
| API | Hono on the same Worker (`/api/*`) |
| Database | Cloudflare D1 (`migrations/`) |
| Files | Cloudflare R2 (uploaded book text, cover pictures) |
| Book processing | Cloudflare Workflow `IngestBookWorkflow` |
| Play turns | Durable Object `PlaythroughDO`, one per playthrough |
| AI | Set in `wrangler.jsonc`. By default DeepSeek's `deepseek-flash` for play, book processing and covers |
| Sign-in | Google OAuth; any Google account, or approved emails only (`SIGN_IN`) |

Source layout:

```
src/shared/types.ts     API contract shared by Worker and web app
src/worker/             API routes, auth, book processing, story engine
  ingest/               text cleanup, splitting, prompts, cover sanitizing, the Workflow
  story/                beat tracking, prompt building, stream parsing, the Durable Object
  llm/                  the model layer: settings, OpenAI and Anthropic adapters, images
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

Edit `.dev.vars` and set `LLM_API_KEY` to your DeepSeek key. Then create the local database and start the app:

```bash
npm run db:migrate:local
```

```bash
npm run dev
```

Open http://localhost:5173. With `DEV_LOGIN=1` in `.dev.vars` the sign-in page shows a development sign-in that works only on localhost; sign in as the email in `ADMIN_EMAILS` (default `admin@bookplay.test`) to get the admin page, then upload a book from `samples/`.

Other commands: `npm test` (unit tests), `npm run build`, `npm run lint`.

### Trying it without a model key

`npm run mock:llm` starts a local stand-in for a model provider that returns canned replies. Set `LLM_BASE_URL=http://127.0.0.1:8788` in `.dev.vars` and restart `npm run dev`. Uploads, processing, covers, streaming and saving all work; the story text is placeholder. Remove the line again to use the real model, and reprocess any book that was processed against the stand-in.

The stand-in speaks every protocol the app can use, so the other adapters can be tried the same way: add `LLM_PROTOCOL=anthropic` for the Anthropic format, or `COVER_ART=image`, `IMAGE_BASE_URL=http://127.0.0.1:8788` and `IMAGE_MODEL=mock-image` for an image model.

## Reading time

The timer estimates attention while a story is visible and focused. It counts quiet reading, thinking, typing and waiting for the narrator until the idle deadline. A reader gesture or a new reply resets that deadline. Automatic scrolling and background replies do not extend it. Reopening a book starts a fresh session clock and keeps the saved total.

Set these whole-second values in the `vars` section of `wrangler.jsonc` and redeploy. Invalid or missing settings use the defaults.

| Setting | Default | Range | Purpose |
| --- | ---: | ---: | --- |
| `READING_IDLE_TIMEOUT_SECONDS` | 120 | 1–3600 | Pause after this much inactivity |
| `READING_SYNC_INTERVAL_SECONDS` | 30 | 1–300 | Save active time periodically |

The browser also reports starts, pauses and exits. It renews the active status by the previous idle deadline if needed. A monotonic clock measures elapsed time. The Worker returns its current time on saves and interval validation errors, letting the browser correct clock drift and retry. The Worker tolerates a clock up to ten seconds ahead and caps credit at the current server time.

**Retrying save…** means that the browser has queued unsaved intervals. BookPlay tries again on the next update, when the connection returns and periodically while paused. Reopening the same story in the same tab can recover queued intervals for up to 24 hours if session storage is available. **Some time unsaved** means an interval expired or failed validation after retry. Closing the tab before synchronization or reading on a different device while offline can still lose time.

Reports contain timestamps only. The Worker checks playthrough ownership and credits only time past the latest recorded instant, so overlapping tabs and retries cannot multiply the total. The browser sends queued intervals in order and keeps idle gaps separate.

D1 stores one `reading_time_daily` row per reader per UTC day. Sum `active_ms` for cumulative time. The most recent status is active while `active_until` exceeds the current epoch time in milliseconds. No time is inferred from messages before the feature was installed. Readers can accumulate time before their first Book arc completion, which is still required to appear on the public leaderboard.

For an existing installation, apply `0002_reading_time_daily.sql` with `npm run db:migrate:local` for development and `npm run db:migrate:remote` before deploying the updated Worker to production.

## Deploy to Cloudflare

Book processing runs in batches to stay within the [Workers Free subrequest limit](https://developers.cloudflare.com/workflows/reference/limits/). Leave `limits.subrequests` unset on Free. Your model provider charges separately for AI calls.

1. Sign in: `npx wrangler login`
2. Create the database and copy the printed `database_id` into `wrangler.jsonc`:
   `npx wrangler d1 create bookplay`
3. Create the file bucket: `npx wrangler r2 bucket create bookplay`
   (R2 has to be switched on once per account in the Cloudflare dashboard, under Storage & databases → R2.)
4. Apply the schema: `npm run db:migrate:remote`
5. Deploy: `npm run deploy`
6. Set the secrets (each command prompts for the value). `ADMIN_EMAILS` is the comma-separated list of Google account emails that are admins; it is a secret so the addresses stay out of the repository.
   `npx wrangler secret put LLM_API_KEY`
   `npx wrangler secret put GOOGLE_CLIENT_ID`
   `npx wrangler secret put GOOGLE_CLIENT_SECRET`
   `npx wrangler secret put ADMIN_EMAILS`

The Worker is named `bookplay`, so the site is served at `https://bookplay.<account-subdomain>.workers.dev`.

### Google sign-in

In Google Cloud Console → APIs & Services → Credentials, create an OAuth client of type **Web application** and add these authorized redirect URIs:

- `http://localhost:5173/api/auth/google/callback`
- `https://<your-domain>/api/auth/google/callback`

Who may sign in is the `SIGN_IN` setting in `wrangler.jsonc`:

- `"open"` (as shipped): any Google account. The first sign-in creates the reader's account.
- `"approved"`, or no setting at all: only emails in `ADMIN_EMAILS` or on the allowlist (Admin → Access).

Either way the library, book pages and covers are public; reading a story needs an account, and the admin page needs an email in `ADMIN_EMAILS`.

For `"open"` to work for everyone, the Google OAuth consent screen must be published: while it is in **Testing**, only the test users listed there can sign in. Set it to **In production** under APIs & Services → OAuth consent screen. The site asks only for basic email and profile access.

Never set `DEV_LOGIN` in production; it is ignored anywhere but localhost regardless.

## How a book becomes playable

In **Admin → Add a book**, choose a plain-text file (up to 8 MB) or a DRM-free EPUB 2 or 3 (up to 16 MB). EPUBs need selectable text. Image-only scans and encrypted chapters cannot be processed. Leave the title and author blank to use the EPUB metadata, or enter your own values.

The Worker reads EPUB chapters in the book's reading order, skips navigation and images, and stores the extracted text in R2 as `source.txt`. The original archive stays out of storage. BookPlay generates a new cover during processing. The extracted text is limited to 8 MB, with a 16 MB limit on the combined uncompressed markup read from the book.

Each workflow instance analyzes up to eight parts, four at a time. D1 stores the results before the next instance starts. If an import fails, use **Admin → Books → Retry** to resume the unfinished parts. Uploading a second copy starts a new book and repeats the model calls.

Once all parts are saved, a fresh workflow instance assembles the cast, writes the story bible and draws the cover. **Retry** skips part analysis when all summaries are saved. The usage log includes cut-off calls when the provider reports token counts.

For large books, BookPlay ranks recurring names by how often and how prominently they appear. The model chooses up to 20 characters from a shortlist of up to 100 names, then writes profiles in groups of up to five using notes from across each character's story. A cut-off group splits into two smaller requests. Smaller books normally need just one cast call and switch to the same group process if that reply is cut off.

Part analysis and the story bible start at 6,000 and 16,000 output tokens respectively. The workflow discards an incomplete reply and doubles the relevant limit once within the four attempts.

1. **Clean** – strip Project Gutenberg wrappers, contents lists and hard line wraps.
2. **Split** – chapter-aware parts of about 2,800 words.
3. **Analyse each part** – summary, ordered story beats (with who is present), character notes.
4. **Cast** – merge the notes into at most 20 characters with profiles; link beats to them.
5. **Story bible** – plot summary, one-line description, style notes.
6. **Cover** – a picture for the front of the book. This step is optional: if it fails, the book is still made ready with a typeset cover, and the admin page says why. Admin → Books → **New cover** draws another at any time.

Each play turn sends the model the bible, the cast, the original text of the current part, the recent turns and a short "director's note" naming the next beat. The model replies in a line-tagged format (`@narrator: …`, `@Dorothy: …`, `@state: {…}`) that is streamed to the browser message by message.

### Covers

With `COVER_ART` set to `svg` (the default) the cover model, a text model, writes the illustration as SVG: flat, poster-style vector art. That works with any provider, including ones with no image model. On DeepSeek a cover takes about a minute and costs a cent or two; it is drawn after the book is already playable, so nobody waits for it. The drawing is never trusted as it arrives: `src/worker/ingest/svg.ts` rebuilds it from an allowlist of shapes and attributes, so scripts, styles, text, links and anything unrecognised cannot reach the stored file, and it is only ever shown through `<img>`.

With `COVER_ART` set to `image`, an image model makes the picture instead (see below). Either way the title and author are typeset by the site on a label over the picture, so they are always sharp and correctly spelled.

## Switching models

Every call to a model goes through `src/worker/llm/`, which speaks two wire protocols:

- **OpenAI Chat Completions** (`LLM_PROTOCOL: "openai"`): DeepSeek, OpenAI, Gemini, Mistral, OpenRouter, Groq, Ollama and most others.
- **Anthropic Messages** (`LLM_PROTOCOL: "anthropic"`): Claude, and other providers that offer this format (DeepSeek does).

Models are chosen in `wrangler.jsonc` under `vars`, keys are Worker secrets, and a change takes effect on the next `npm run deploy`. Admin → **Models** shows what is in force and has a **Test models** button that sends each model one tiny request.

| Setting | Meaning | Default |
|---|---|---|
| `LLM_PROTOCOL` | `openai` or `anthropic` | `openai` |
| `LLM_BASE_URL` | The provider's address, including any version segment it wants | DeepSeek for `openai`, Anthropic for `anthropic` |
| `LLM_API_KEY` (secret) | The provider's key | For DeepSeek addresses, the older `DEEPSEEK_API_KEY` |
| `MODEL_PLAY` | Narrates turns and keeps the story's memory. Wants to be fast | |
| `MODEL_INGEST` | Reads uploaded books. Wants to be thorough | |
| `MODEL_COVER` | Draws covers when `COVER_ART` is `svg` | `MODEL_INGEST` |
| `LLM_DIALECT` | Provider habits within a protocol: `auto`, `deepseek`, `openai`, `claude`, `generic` | `auto` (from the address) |
| `LLM_JSON_MODE` | `native`, or `prompt` for providers without a JSON response mode | `native` |
| `LLM_EXTRA_BODY` | A JSON object merged into every request; `null` removes a field | |
| `COVER_ART` | `svg`, `image` or `off` | `svg` |
| `COVER_REASONING` | `on` lets the cover model reason before it draws. On DeepSeek that took five minutes instead of one per cover, for no visible gain | `off` |
| `IMAGE_BASE_URL`, `IMAGE_MODEL`, `IMAGE_API_KEY` (secret) | The image model, for `COVER_ART: "image"`. OpenAI Images format (`POST <base>/images/generations`) | |
| `IMAGE_SIZE`, `IMAGE_EXTRA_BODY` | Optional picture size (for example `1024x1536`) and extra request fields | |

Any job can use a different provider: prefix a setting with `PLAY_`, `INGEST_` or `COVER_` in place of `LLM_` (`PLAY_PROTOCOL`, `PLAY_BASE_URL`, `PLAY_API_KEY`, `PLAY_DIALECT`, `PLAY_JSON_MODE`, `PLAY_EXTRA_BODY`). The cover job follows the ingest job unless it has settings of its own.

A key is only ever sent to the provider it was set for. If you point a job, or everything, at a new address and forget its key, the calls fail with "No API key is set for …" rather than sending another provider's key there.

### Examples

OpenAI, for everything:

```jsonc
"LLM_PROTOCOL": "openai",
"LLM_BASE_URL": "https://api.openai.com/v1",
"MODEL_PLAY": "<a fast model>",
"MODEL_INGEST": "<a capable model>"
```

```bash
npx wrangler secret put LLM_API_KEY
```

Current OpenAI models reason before they answer. Add `"PLAY_EXTRA_BODY": "{\"reasoning_effort\":\"low\"}"` (or the lowest setting your model takes) to keep turns quick.

Claude, for everything:

```jsonc
"LLM_PROTOCOL": "anthropic",
"MODEL_PLAY": "claude-opus-5-5",
"MODEL_INGEST": "claude-opus-5-5"
```

On Anthropic's own API the adapter follows the current Claude rules: it sends no temperature, sets thinking depth by effort (low for turns and book processing, high for covers), marks the large fixed part of each turn for prompt caching, and asks for server-side refusal fallback on the models that support it. To change any of that, use `LLM_EXTRA_BODY`; for example `{"fallbacks":null}` turns the fallback off and `{"output_config":{"effort":"medium"}}` raises the effort.

Other OpenAI-format providers differ only in the address:

| Provider | `LLM_BASE_URL` |
|---|---|
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` |
| OpenRouter | `https://openrouter.ai/api/v1` |
| Ollama on this machine (no key needed) | `http://localhost:11434/v1` |

DeepSeek for books, another provider for play:

```jsonc
"LLM_BASE_URL": "https://api.deepseek.com",
"MODEL_INGEST": "deepseek-v4-pro",
"PLAY_BASE_URL": "https://openrouter.ai/api/v1",
"MODEL_PLAY": "<model id at that provider>"
```

```bash
npx wrangler secret put PLAY_API_KEY
```

An image model for covers:

```jsonc
"COVER_ART": "image",
"IMAGE_BASE_URL": "https://api.openai.com/v1",
"IMAGE_MODEL": "<an image model>",
"IMAGE_SIZE": "1024x1536"
```

```bash
npx wrangler secret put IMAGE_API_KEY
```

### What has been tried

DeepSeek is exercised end to end through both protocols (`https://api.deepseek.com` and `https://api.deepseek.com/anthropic`). The other providers above, the Claude-specific rules and the image adapter are covered by unit tests and the local stand-in, but have not been run against the real services. If a provider rejects a request, its error is shown by **Test models** and in the book's row on the admin page; `LLM_DIALECT`, `LLM_JSON_MODE` and `LLM_EXTRA_BODY` are the levers for adjusting what is sent.

Switching the play model takes effect at once for every playthrough. Books already processed keep their story data and covers; reprocess a book (delete and upload again) only if you want a new model's reading of it.
