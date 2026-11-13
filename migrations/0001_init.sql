-- BookPlay initial schema.
-- Timestamps are Unix epoch milliseconds. JSON columns hold serialized arrays/objects.

-- ---------------------------------------------------------------- accounts
CREATE TABLE users (
	id TEXT PRIMARY KEY,
	google_sub TEXT UNIQUE,
	email TEXT NOT NULL UNIQUE,
	name TEXT NOT NULL,
	avatar_url TEXT,
	role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
	created_at INTEGER NOT NULL,
	last_login_at INTEGER
);

-- id is the SHA-256 of the cookie token, so a leaked database cannot be replayed as cookies.
CREATE TABLE sessions (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions (user_id);

-- Google accounts allowed to sign in, in addition to ADMIN_EMAILS.
CREATE TABLE allowed_emails (
	email TEXT PRIMARY KEY,
	added_by TEXT,
	created_at INTEGER NOT NULL
);

-- ------------------------------------------------------------------- books
CREATE TABLE books (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	author TEXT,
	-- 1 when an admin typed the value, so processing must not replace it.
	title_locked INTEGER NOT NULL DEFAULT 0,
	author_locked INTEGER NOT NULL DEFAULT 0,
	description TEXT,
	published_year TEXT,
	language TEXT NOT NULL DEFAULT 'en',
	status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
	stage TEXT,
	progress INTEGER NOT NULL DEFAULT 0,
	error TEXT,
	attempt INTEGER NOT NULL DEFAULT 0,
	word_count INTEGER NOT NULL DEFAULT 0,
	part_count INTEGER NOT NULL DEFAULT 0,
	plot_summary TEXT,
	style_notes TEXT,
	cover_key TEXT,
	source_key TEXT NOT NULL,
	created_by TEXT,
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);

-- One row per ~3,000-word slice of the book.
-- beats_json: [{ "id": "p3.b2", "text": "...", "characters": ["dorothy"], "location": "..." }]
CREATE TABLE book_parts (
	book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
	idx INTEGER NOT NULL,
	title TEXT,
	text TEXT NOT NULL,
	word_count INTEGER NOT NULL DEFAULT 0,
	summary TEXT,
	beats_json TEXT,
	characters_json TEXT,
	PRIMARY KEY (book_id, idx)
);

-- Canonical cast. id is "<book_id>:<slug>" so reprocessing a book keeps ids stable.
CREATE TABLE characters (
	id TEXT PRIMARY KEY,
	book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
	slug TEXT NOT NULL,
	name TEXT NOT NULL,
	aliases_json TEXT NOT NULL DEFAULT '[]',
	category TEXT NOT NULL DEFAULT 'Minor',
	sort_order INTEGER NOT NULL DEFAULT 0,
	profile_json TEXT NOT NULL DEFAULT '{}',
	first_part_idx INTEGER NOT NULL DEFAULT 0,
	first_beat_idx INTEGER NOT NULL DEFAULT 0,
	UNIQUE (book_id, slug)
);
CREATE INDEX idx_characters_book ON characters (book_id, sort_order);

-- -------------------------------------------------------------------- play
CREATE TABLE personas (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL
);
CREATE INDEX idx_personas_user ON personas (user_id);

-- part_idx/beat_idx point at the next story beat still to happen (Book arc mode).
-- player_name/player_description are snapshots, so deleting a persona never breaks a playthrough.
-- presence_slug is the cast slug used to tell which beats the player is present for;
-- NULL means "always present" (custom personas, and cast members no beat mentions).
-- variant_id is reserved for Alt Universes.
CREATE TABLE playthroughs (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
	variant_id TEXT,
	character_id TEXT,
	persona_id TEXT,
	player_name TEXT NOT NULL,
	player_description TEXT NOT NULL DEFAULT '',
	presence_slug TEXT,
	mode TEXT NOT NULL CHECK (mode IN ('arc', 'sandbox')),
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed')),
	part_idx INTEGER NOT NULL DEFAULT 0,
	beat_idx INTEGER NOT NULL DEFAULT 0,
	stall_turns INTEGER NOT NULL DEFAULT 0,
	turn_count INTEGER NOT NULL DEFAULT 0,
	memory_summary TEXT NOT NULL DEFAULT '',
	memory_upto_turn INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	last_message_at INTEGER NOT NULL
);
CREATE INDEX idx_playthroughs_user_book ON playthroughs (user_id, book_id, last_message_at);

-- speaker_id: 'player' | 'narrator' | a character slug (book cast or an ad-hoc walk-on).
CREATE TABLE messages (
	id TEXT PRIMARY KEY,
	playthrough_id TEXT NOT NULL REFERENCES playthroughs (id) ON DELETE CASCADE,
	turn INTEGER NOT NULL,
	seq INTEGER NOT NULL,
	role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
	speaker_id TEXT NOT NULL,
	speaker_name TEXT NOT NULL,
	content TEXT NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE INDEX idx_messages_playthrough ON messages (playthrough_id, turn, seq);

-- Which story beats each turn completed. Lets earlier turns be replayed to the
-- model exactly as it wrote them, state line included.
CREATE TABLE turns (
	playthrough_id TEXT NOT NULL REFERENCES playthroughs (id) ON DELETE CASCADE,
	turn INTEGER NOT NULL,
	beats_done_json TEXT NOT NULL DEFAULT '[]',
	created_at INTEGER NOT NULL,
	PRIMARY KEY (playthrough_id, turn)
);

-- ------------------------------------------------------------------- usage
-- One row per DeepSeek call, so cost can be traced to a user or a book.
CREATE TABLE usage_log (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id TEXT,
	book_id TEXT,
	playthrough_id TEXT,
	kind TEXT NOT NULL,
	model TEXT NOT NULL,
	prompt_tokens INTEGER NOT NULL DEFAULT 0,
	cached_tokens INTEGER NOT NULL DEFAULT 0,
	completion_tokens INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
);
CREATE INDEX idx_usage_created ON usage_log (created_at);
