# BookPlay: original requirements and design

This document records three things:

- what BookPlay was first asked to do;
- what was learned by studying Character.ai Labs Books before any code was written;
- the design approved on 2026-11-11.

The last section lists how the design has changed since, so you can tell which parts still hold.

**Sources**

- **The original plan, approved 2026-11-11.** The plan file is reused for each round of work, so it now holds a later plan. The original survives in the Claude Code session transcript for this project.
- **The research session of 2026-11-11.** The Character.ai Books site was played in a browser, and the book data and chat requests the page uses were inspected.
- **Later plans:** the enhancements of 2026-11-15, the public library of 2026-12-01 and the leaderboard of 2026-12-03, plus the git history.

Dates are local (US Pacific). The transcript records times in UTC, so an evening session there carries the next day's date.

## 1. The original request

Asked on 2026-11-11:

- Build a website with the same function as Character.ai's playable books: only that one feature, with almost the same behaviour.
- Unlike Character.ai, it must accept new plain-text books and turn them into playable books in the same style.
- Learn how the reference works in two ways:
  - play it (The Wonderful Wizard of Oz, The Time Machine, Alice's Adventures in Wonderland);
  - read the original text of those three books, supplied in `OriginalBook/`.
- Use the DeepSeek official API for the AI, and ask for the API key during development.
- Deploy to Cloudflare, and say whether storage or a database is needed.
- Support sign-in for many users (for example with Google), so each user keeps their own stories.

### Decisions made while planning

Four questions were asked before the plan was written. The user chose the recommended option each time.

| Question | Options offered | Chosen |
|---|---|---|
| Include Alt Universes in the first version? | Core first, Alt Universes later · Alt Universes in the first version · skip Alt Universes | Core first, Alt Universes later |
| Who adds books, and who plays them? | Admin uploads, everyone plays · anyone uploads, private · anyone uploads, shared | Admin uploads, everyone plays |
| Who may sign in with Google? (The DeepSeek key pays for every turn.) | Approved emails only · anyone, with daily limits · anyone, no limits | Approved emails only (changed on 2026-12-01, see section 4) |
| Which Cloudflare plan? | Workers Paid ($5 a month) · Free | Workers Paid |

**Storage answer:** both are needed.

- **D1** (Cloudflare's SQL database) holds users, books, characters, playthroughs and messages.
- **R2** (file storage) holds the uploaded book files and covers.

## 2. What we learned from Character.ai Books

The reference at https://labs.character.ai/books was studied on 2026-11-11 while signed in with the user's account:

- browsing the library and a book page;
- two new playthroughs;
- reading the user's own earlier playthrough;
- inspecting the book data and the chat requests the page uses.

### 2.1 The library

- The headline is "Classics, now playable." The library held 43 finished books, all public-domain classics taken from Project Gutenberg.
- The shelf has three filters (All books, In-progress, My AUs), a search box, and a Request link to a form for asking for new books.
- Readers cannot add books themselves. That gap is the reason this project exists.

### 2.2 The book page

- The book page shows the cover, the title, a one-sentence description (about 27 words for Oz), the author and the year first published.
- Arrows move to the previous or next book; Esc closes the page.
- It has three tabs: **Play book**, **Your play throughs** and **Alt Universes**.
- **Your play throughs** lists each run: the character played, original book or alternate version, the mode, the date, and a Continue button.
- Opening a book from **In-progress** lands on **Your play throughs**; opening it from **All books** lands on **Play book**. The user pointed this out on 2026-11-15, and BookPlay copied it.

### 2.3 Starting a story

- **"Who do you want to play as?"** offers a custom persona or one of the book's extracted characters.
  - Oz had 19 characters, ordered by importance: Protagonist, Major Supporting, Antagonist, and so on down to Minor.
  - Some entries are groups, such as "Winkies" and "Other Creatures and Obstacles".
- **Story mode:** *Book arc* follows the book's narrative; *Go off script* is free-form roleplay.
- **Story input:** *Text* (type freely). A tap-to-choose input was marked "coming soon".
- **Dive in!** starts the story.

### 2.4 The play screen

- **Turns:** the story is a chat. Each turn the site writes:
  - a narrator passage, in italics, written in the second person ("you");
  - one to three lines from named characters, each with a name and portrait.
- **Player input:** the player types speech and actions. Actions go between asterisks, and Ctrl/Cmd+I wraps the selected text in asterisks.
- **Header and sidebar:** the header shows who you are playing, a Close book button and a menu with Report. A sidebar shows the book.
- **Notice:** a line under the chat says the replies are AI-generated fiction.

### 2.5 How the two modes behave (tested)

- **The opening depends on who you play.**
  - As Dorothy, the story opens in the Kansas cyclone.
  - As the Wicked Witch of the West, it opens in her castle with Dorothy as her captive.
  - As the Scarecrow, it opened in the Winkies' castle yard with Dorothy and the Tin Woodman.
- **Book arc keeps to the book.**
  - Playing the Scarecrow, two ordinary turns followed the book closely: Dorothy's silver whistle calls the field mice, and their Queen points the way.
  - The Scarecrow then announced he would walk off and make himself King of the Winkies. The story did not refuse. Instead Dorothy, the Tin Woodman and the Queen of the Field Mice all argued him back.
  - In the user's own run as Dorothy, "I went down to the cellar" still ended with the house lifting off, as in the book.
- **Go off script follows the player.** Playing the Witch, the player gave up being wicked, freed the Lion and proposed opening a bakery for the Winkies. The story simply went along with it.

### 2.6 How a turn is served

This was read from the page's own network requests:

- **Starting a story** creates a chat session. The request names the book, a character or persona, an optional alternate version, and a mode (`arc` or `sandbox`). The reply includes the opening.
- **Sending a message** returns at once with "processing" (HTTP 202). The page then asks for new messages about once a second until the turn is marked complete, so turns are polled, not streamed.
- **Messages:** each one records its author (the narrator or a character), its turn number and its position within the turn.
- **Turn state:** current turn, an expected length of 999 turns, a climax turn of 0, a status, and whether generation is complete. In other words, there is no visible plan for where the story should end.
- **Quotas:** daily and monthly chat quotas are checked before play.

### 2.7 How it prepares a book

The book data the library loads includes the processing output:

- **Source and model:** a Project Gutenberg book, processed by the model named "gpt-5.4" in the data, in about six minutes for Oz.
- **Parts:** the text is cut into numbered parts of about 2,800 words. The data calls them chapters, but they are not the book's own chapters.
- **Per part:**
  - a summary in sections: plot and worldbuilding, important items and abilities, mysteries and foreshadowing;
  - short notes on each character present.
- **Sections:** groups of 8 parts, each with merged character notes.
- **Whole book:**
  - a long plot summary (about 14,700 characters for Oz);
  - about 20 character profiles, each with a summary, appearance, personality, abilities, background, role, arc, goals, key relationships and a category;
  - the author, description, year first published, and processing stage.

### 2.8 Alt Universes

- A reader writes a change of up to 500 characters ("How would you change it?") or picks a suggestion such as making it a pirate adventure. The site then builds a version of the book to play.
- Building one costs "charms", the site's own currency. Published versions appear as Community AUs on the book page.
- BookPlay left this for a later phase (see the decisions above).

### 2.9 The weakness BookPlay set out to fix

The user's own Book arc run as Dorothy lasted from June to August 2026: 374 turns, 1,343 messages, marked completed.

- **Turn shape:** a turn was 2 to 6 messages, most often 4 (the narrator plus characters). The player's lines averaged 52 characters; the site's messages averaged 185.
- **Pacing drifted.** Characters spoke for the first time at these turns:

  | Character | First turn |
  |---|---|
  | Scarecrow | 19 |
  | Tin Woodman | 23 |
  | Lion | 38 |
  | Guardian of the Gates | 114 |
  | Oz | 199 |

- **The plot stalled.** The story spent about 200 turns around the Emerald City, and the Wicked Witch of the West never appeared before the end.

**Conclusion:** the reference has no real plot tracking. BookPlay would track the book's story beats explicitly and move the plot on when it stalls.

### 2.10 Turn length (measured on 2026-11-15)

The 16 Character.ai turns captured in the research above were measured against 22 of BookPlay's turns:

| Regular turn | Character.ai | BookPlay at the time |
|---|---|---|
| Narrator words | 60 to 67 (main passage 40 to 55) | 108 (81 for Oz) |
| Character lines | 1.1 to 1.6 per turn, about 23 words each | 0.8 per turn, 25 words each |
| Whole turn | 85 to 105 words | 127 (110 for Oz) |

Openings (Character.ai 168 words, BookPlay 152) and book descriptions (27 and 26 words) already matched. BookPlay's per-turn target was then cut to about 95 words.

### 2.11 What to copy and what not

- **Copy the function:**
  - the library;
  - the book page with its tabs (Alt Universes later);
  - playing as a character or a persona;
  - the two story modes and chat play;
  - saved playthroughs;
  - the navigation between them.
- **Add what the reference lacks:**
  - uploading new books;
  - explicit plot tracking.
- **Do not copy the look.** BookPlay has its own name, logo, covers and avatars, in an original "paper and ink" reading design. None of Character.ai's branding or artwork is used.

## 3. The original design (approved on 2026-11-11)

### 3.1 Architecture

One Cloudflare Worker serves everything. The code lives in the `BookPlay` git repository; `OriginalBook/` holds the sample input.

| Piece | Choice | Reason |
|---|---|---|
| Web app | React, Vite, TypeScript and Tailwind single-page app, served as Worker static assets | One deployment for the site and the API |
| API | Hono on the same Worker; `/api/*` reaches the Worker before the static assets | Without this, the Google sign-in callback would be answered with `index.html` |
| Database | D1 | Users, books, parts, characters, playthroughs, messages |
| Files | R2 | The uploaded book text and covers; a long book can be too big for a D1 row |
| Book processing | Cloudflare Workflow `IngestBookWorkflow` | Durable steps with retries; a book needs dozens of model calls, more than one request can make |
| Play turns | One Durable Object per playthrough, `PlaythroughDO` | A plain Worker can be stopped when the browser disconnects, and `waitUntil` gives only 30 seconds, less than a slow turn |
| AI | DeepSeek, OpenAI-compatible: `deepseek-flash` with thinking off for play turns, `deepseek-v4-pro` for book processing; both are settings | A fast model for turns, a stronger one for one-off processing |
| Sign-in | Hand-written Google OAuth code flow, an HttpOnly session cookie, sessions in D1, and an email allowlist | The Arctic library is deprecated, and `@hono/oauth-providers` makes fewer checks |

- **Sign-in checks:** the OAuth flow checks `state` and `nonce`, and the ID token's issuer, audience and expiry.
- **Secrets:** the DeepSeek key and the Google client ID and secret are secrets, never committed.
- **Settings:** the admin emails and the model names are settings.
- **Docs check:** the architecture was checked against Cloudflare's current documentation before approval. Three corrections came out of that check:
  - the Durable Object for turns, instead of relying on `waitUntil`;
  - no Arctic;
  - routing `/api/*` to the Worker first.

### 3.2 Data (D1 tables)

| Table | What it holds |
|---|---|
| `users`, `sessions`, `allowed_emails` | Accounts, sign-in sessions and the allowlist; the admin emails setting makes the first admins |
| `books` | Metadata; status, stage, progress and error while processing; plot summary; style notes; R2 keys |
| `book_parts` | For each part: the original text, a summary, the ordered story beats and the characters present |
| `characters` | The book's cast: profile, category, other names, and the first part and beat where each appears |
| `personas` | A user's own play-as identities (name and description) |
| `playthroughs` | User, book, character or persona, mode and status; a part/beat pointer; a stall counter; a running memory summary; `variant_id`, reserved for Alt Universes |
| `messages` | Playthrough, turn, position in the turn, speaker and text |
| `usage_log` | Tokens per model call, to show cost per user and per book |

### 3.3 Book processing (admin upload to playable book)

1. **Clean.** Decode the text and strip the Project Gutenberg header, footer and contents list. Rejoin hard-wrapped lines, read the title and author from the header, and detect the language.
2. **Split.** Make chapter-aware parts of about 2,500 to 3,500 words. Break on chapter headings, or else on paragraphs, and count characters instead of words for Chinese, Japanese or Korean text.
3. **Analyse each part,** four at a time. One JSON call per part returns:
   - a summary;
   - the ordered story beats, each with the characters involved and the place;
   - character notes.
4. **Build the cast.** Merge mentions and other names into at most about 20 characters with full profiles, a category and the first appearance. Then rewrite the beats to use those characters.
5. **Write the story bible:** a plot summary, a one-line description, the author and year, and notes on the book's narrative voice.
6. **Make a cover:** a typeset cover with colours taken from the title. AI art was left for later.
7. **Finish:** mark the book ready.

Each step is safe to repeat and is retried on failure. Failures show on the admin page with a Retry button.

Workflow rules:

- The Workflow receives only the book id, because inputs and step results are capped at 1 MiB.
- Each step writes its own output to D1 and returns a small value.
- Step names are fixed (`part-<n>`), and a retry starts a new instance (`<bookId>-<attempt>`).

Estimated cost: well under $0.50 for a novel the size of the three samples.

### 3.4 Play engine

**Starting a story.** The player picks a book, a character or persona, and a mode.

- A book character starts at their first appearance in the book; a persona starts at the beginning.
- The opening scene is written by the same turn pipeline as every other turn.

**Each turn** is one model request, streamed to the browser.

- The request is ordered from what never changes to what changes every turn. That way DeepSeek's automatic prefix cache makes the large fixed part nearly free:
  1. Rules: the game-master role, the mode's rules, never speak or act for the player, the output format.
  2. The book bible: style notes, plot summary, cast profiles.
  3. The current part: its **original text** (for the author's voice and real dialogue), its beat list, and a look at the next beats. This changes only when the story moves to the next part.
  4. Story memory: a running summary of this playthrough, including where it has left the book.
  5. The last dozen or so turns, word for word.
  6. A director's note worked out in code, then the player's input.

- **Output format.** The reply is tagged line by line, so it can be streamed one speaker at a time:

  ```
  @narrator: *The yard falls still…*
  @Dorothy: "Oh, you mustn't go off alone!"
  @state: {"beats_done":["p3.b4"],"story_complete":false}
  ```

  The server turns the stream into start, text, end and state events, then saves the messages and updates the story state.

**Plot control in Book arc lives in code, not in the model's goodwill:**

- **Beat pointer:** the pointer only moves forward. When a part's beats are done, the next part's text is loaded. After the last beat an epilogue is written and the playthrough is marked completed.
- **Stall rule:** if several turns pass without a beat completing, the director's note requires the next beat to happen this turn. The plan said three turns.
- **Absent-character rule:** if the coming beats do not involve the player's character, the narrator bridges with a short "meanwhile" and skips to that character's next beat.
- **Detours:** attempts to leave the story are answered in-world (characters object, events overtake the player), never refused.

**Go off script** uses the same world and cast with no rails. The book is reference only, and changes to the story are recorded in memory.

### 3.5 Reliability

- Each playthrough's turns run inside its own Durable Object, which:
  - holds a "generating" flag, so no turn runs twice;
  - runs the model call on its own, not driven by the browser's connection;
  - passes text to the browser while it is connected;
  - saves the finished turn to D1 either way.
- A browser that reconnects mid-turn rejoins the running turn or loads the saved messages.
- A reply in the wrong format is retried once, then shown as plain narration.
- Every 10 or so turns, a small call refreshes the memory summary.

### 3.6 API

| Area | Endpoints |
|---|---|
| Sign-in | `GET /api/auth/google/start`, `GET /api/auth/google/callback`, `POST /api/auth/logout`, `GET /api/me` |
| Library | `GET /api/books`, `GET /api/books/:id` |
| Play | `POST /api/playthroughs`, `GET /api/playthroughs?bookId=`, `GET /api/playthroughs/:id`, `POST /api/playthroughs/:id/turns`, `DELETE /api/playthroughs/:id` |
| Personas | `GET`, `POST`, `DELETE /api/personas` |
| Admin | `POST /api/admin/books` (upload a `.txt` file or paste text), the book's status, retry, edit and delete, and `GET`/`POST`/`DELETE /api/admin/allowlist` |

### 3.7 Screens

- **`/login`:** Google sign-in.
- **`/`:** the library shelf, with All and In progress filters and search.
- **`/books/:id`:** the book page, with the play setup and Your playthroughs (Continue, Delete).
- **`/play/:id`:** the play screen:
  - narration in italics, outside bubbles;
  - character bubbles with name and avatar;
  - a message box where Ctrl/Cmd+I marks an action;
  - an end-of-story card.
- **`/admin`:** upload, processing progress, the library and the allowlist.

### 3.8 Build order

1. Scaffold the Worker, the web app, and the D1, R2, Workflow and Durable Object bindings. Write the first database migration and deploy an empty shell.
2. Sign-in: Google, sessions, the allowlist, the first admins, and a development sign-in that works only on localhost.
3. Book processing: upload, the Workflow, the parsers and prompts, the three sample books, and admin progress.
4. The play engine and API: both modes, streaming, beat tracking and memory.
5. The web app: library, book page, play screen, playthroughs.
6. Polish and the production deploy: pacing, error states, phone layout, the usage log.

**Later phase:**

- Alt Universes, stored as a variant with its own plot, cast and beat outline;
- AI cover art and avatars;
- EPUB import;
- tap-to-choose replies.

### 3.9 What was asked of the user

Each item was asked for at the step that needed it:

- **DeepSeek API key.** Pasted into `.dev.vars` by the user, and set in production with `wrangler secret put`, so it never appeared in chat or git.
- **Google OAuth client.** A "Web application" client with redirect addresses for localhost and the live site.
- **Cloudflare:** `wrangler login`, Workers Paid, and the site address.
- **The admin emails.**
- **The site name.** The working name, BookPlay, stayed.

### 3.10 Planned checks

- **Unit tests:**
  - Gutenberg cleanup and chapter-aware splitting on the three sample books;
  - the stream parser with awkward chunk boundaries;
  - the beat pointer (moving forward, the stall rule, skipping when the character is absent, completion).
- **Book processing end to end:** process the three books with the real model. Check that each cast matches the reference (Dorothy, Scarecrow, Tin Woodman…; Alice, White Rabbit, Queen of Hearts…; Time Traveller, Weena, Morlocks…) and that the beats cover the whole plot in order.
- **Play in the browser:**
  - Dorothy in Book arc opens in the cyclone, a detour is pulled back, and three passive turns still move the plot.
  - The Wicked Witch opens at her first appearance.
  - In Go off script, a change is accepted and remembered.
  - After a reload, Continue restores the story, and a short book reaches its last beat and completes.
  - If the tab is closed mid-turn and reopened, the full turn is there.
- **Live check:** an approved account signs in and an unapproved one is refused; upload one book and play a few turns.

## 4. What has changed since

| Date | Change | What it replaced |
|---|---|---|
| 2026-11-13 | First deployed at https://bookplay.xmiao76.workers.dev. A character's action and speech are shown on separate lines. | (new) |
| 2026-11-15 | Opening a book from In progress lands on Your playthroughs; from All books, on Play, as on Character.ai. | Always opened on Play |
| 2026-11-15 | Per-turn narration cut to about 95 words: a narrator passage of 35 to 55 words, then one or two character lines of 8 to 30 words. Openings stay at 60 to 110 words. | A longer target of about 130 words |
| 2026-11-15 | Covers are drawn as SVG by the text model. The drawing is rebuilt from an allowlist and shown only through `<img>`; if drawing fails, the book keeps a typeset cover. Admins can redraw a cover. | A typeset cover only |
| 2026-11-15 | The model layer speaks both OpenAI Chat Completions and Anthropic Messages. Each job (play, processing, cover) can use its own provider, switched in `wrangler.jsonc` plus a redeploy; the admin page only shows and tests the settings. | A DeepSeek-only client |
| 2026-11-16 | Book processing and covers moved to `deepseek-flash`. A side-by-side test on Oz gave the same parts, beats and plot coverage at about a third of the cost. | `deepseek-v4-pro` |
| 2026-12-01 | The library is public. Sign-in is asked for only to read or for the admin page, and any Google account may sign in (`SIGN_IN: "open"`). | Everything behind sign-in, approved emails only |
| 2026-12-03 | A public leaderboard ranks readers by different books finished in Book arc, with masked emails. | (new) |
| 2026-12-21 to 12-25 | From the git history: a reading timer with daily reading time; D1 and R2 backup and local restore scripts; EPUB upload; fixes for processing large books (batched analysis and a separate cast step). | EPUB import had been in the later phase |

Smaller differences between the plan and the built engine:

- The stall rule acts after 2 turns without a beat, not 3 (`STALL_LIMIT` in `src/worker/story/state.ts`).
- The admin emails became a Worker secret, so the addresses stay out of git.

**Still not built:** Alt Universes (`variant_id` stays reserved for them) and tap-to-choose replies.
