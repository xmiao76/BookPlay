/**
 * A stand-in for a model provider, for exercising the whole app offline and for free.
 *
 *   node scripts/mock-llm.mjs            (listens on http://127.0.0.1:8788)
 *
 * Point the app at it in .dev.vars:
 *   LLM_BASE_URL=http://127.0.0.1:8788                    OpenAI format (the default)
 *   LLM_PROTOCOL=anthropic   (same address)               Anthropic format
 *   COVER_ART=image + IMAGE_BASE_URL=http://127.0.0.1:8788 + IMAGE_MODEL=mock-image
 *
 * It speaks all three protocols the app can use:
 *   POST .../chat/completions      OpenAI Chat Completions, streamed or not
 *   POST .../v1/messages           Anthropic Messages, streamed or not
 *   POST .../images/generations    OpenAI Images (a tiny PNG, inline)
 *
 * and answers every kind of call the app makes with canned but structurally
 * valid content: part analysis, cast, story bible and memory (JSON), the cover
 * drawing (SVG), and play turns (the line-tagged turn format).
 *
 * Play-turn behaviour, so the engine's rules can be tested by hand:
 *   - normally completes the current beat named in the director's notes;
 *   - if the player's message contains "wait", completes nothing (a stalled turn);
 *   - always writes one line as the first cast member, to check that lines for
 *     the player's own character are dropped.
 *
 * The cover drawing deliberately arrives wrapped in a code fence with a script,
 * an event handler, text and an outside link in it, so the app's sanitizer is
 * exercised every time. Set MOCK_COVER=bad to get a reply with no drawing at
 * all (the book must still become ready, with its typeset cover).
 *
 * Request headers are never read or logged.
 */
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_LLM_PORT ?? 8788);
const BAD_COVER = process.env.MOCK_COVER === "bad";
const CAST = ["Alice", "White Rabbit", "Queen of Hearts"];

function partAnalysis(userText) {
	const match = /This is part (\d+) of (\d+)/.exec(userText);
	const part = match ? Number(match[1]) : 1;
	const beats = Array.from({ length: 3 }, (_, i) => ({
		text: `Alice reaches moment ${i + 1} of part ${part}.`,
		// The Rabbit is in every other beat; the Queen only appears late in the book.
		characters: ["Alice", ...(i % 2 === 0 ? ["the White Rabbit"] : []), ...(part >= 9 ? ["the Queen"] : [])],
		location: `Place ${part}.${i + 1}`,
	}));
	return {
		summary: `Mock summary of part ${part}: Alice wanders through three moments and meets curious creatures.`,
		beats,
		characters: [
			{ name: "Alice", aliases: [], importance: "major", description: "A curious, polite girl who talks to herself." },
			{ name: "White Rabbit", aliases: ["the Rabbit"], importance: "supporting", description: "An anxious rabbit with a waistcoat and a watch." },
			...(part >= 9 ? [{ name: "Queen of Hearts", aliases: ["the Queen"], importance: "major", description: "A furious queen who orders beheadings." }] : []),
		],
	};
}

const castList = () => ({
	characters: [
		{
			name: "Alice",
			aliases: [],
			category: "Protagonist",
			summary: "A curious girl who follows a rabbit into a world that makes no sense.",
			appearance: "A young girl in a pinafore.",
			personality: "Curious, polite, stubborn.",
			abilities: "Changes size at inconvenient moments.",
			background: "Was sitting on a riverbank with her sister.",
			role: "The traveller through Wonderland.",
			arc: "From bewildered to defiant.",
			goals: "To get into the garden, then to get home.",
			relationships: "Chases the White Rabbit; defies the Queen.",
			speech_style: "Earnest and precise, often correcting herself.",
		},
		{
			name: "White Rabbit",
			aliases: ["the Rabbit", "the White Rabbit"],
			category: "Major Supporting",
			summary: "A harried rabbit in a waistcoat, forever late.",
			speech_style: "Breathless and fretful: 'Oh dear! Oh dear!'",
		},
		{
			name: "Queen of Hearts",
			aliases: ["the Queen"],
			category: "Antagonist",
			summary: "A tyrant with one answer to everything: 'Off with their heads!'",
			speech_style: "Shouted commands.",
		},
	],
});

const bible = () => ({
	title: "Alice's Adventures in Wonderland",
	author: "Lewis Carroll",
	published_year: "1865",
	description: "A girl follows a hurried rabbit down a hole and into a world where nothing behaves.",
	plot_summary: "Mock plot: Alice falls down a rabbit-hole, changes size, meets odd creatures, plays croquet with a furious Queen, and wakes.",
	style_notes: "Mock style: brisk, dry, playful narration; nonsense delivered with a straight face.",
});

/** A rabbit-hole under a night sky, plus things the sanitizer must remove. */
function coverReply() {
	if (BAD_COVER) return "I'm sorry, I can't produce a drawing for this book.";
	return [
		"Here is the cover illustration:",
		"",
		"```svg",
		'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 600 900" onload="alert(1)">',
		"  <script>alert('mock')</script>",
		"  <style>.x{fill:red}</style>",
		"  <defs>",
		'    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16264a"/><stop offset="1" stop-color="#d98b5f"/></linearGradient>',
		'    <radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff3c4"/><stop offset="1" stop-color="#fff3c4" stop-opacity="0"/></radialGradient>',
		"  </defs>",
		'  <rect width="600" height="900" fill="url(#sky)"/>',
		'  <circle cx="455" cy="150" r="120" fill="url(#glow)"/>',
		'  <circle cx="455" cy="150" r="46" style="fill:#fff3c4"/>',
		'  <path d="M0 560 Q150 470 300 540 T600 520 V900 H0 Z" fill="#2f5d46"/>',
		'  <path d="M0 640 Q200 560 380 640 T600 620 V900 H0 Z" fill="#234836"/>',
		'  <ellipse cx="300" cy="760" rx="150" ry="52" fill="#120d0a"/>',
		'  <ellipse cx="300" cy="752" rx="118" ry="36" fill="#000"/>',
		'  <g fill="#f4efe6">',
		'    <ellipse cx="300" cy="640" rx="36" ry="46"/>',
		'    <circle cx="300" cy="582" r="26"/>',
		'    <path d="M286 566 Q272 500 290 498 Q302 520 298 566 Z"/>',
		'    <path d="M308 566 Q318 500 334 504 Q332 530 318 568 Z"/>',
		"  </g>",
		'  <circle cx="330" cy="650" r="13" fill="#c9a24a" stroke="#3a2b12" stroke-width="2"/>',
		'  <image xlink:href="https://example.com/tracker.png" width="1" height="1"/>',
		'  <text x="300" y="120" text-anchor="middle">MOCK TITLE</text>',
		"</svg>",
		"```",
	].join("\n");
}

function turnReply(system, last) {
	const hasState = system.includes("@state:");
	const beat = /Current beat, to make happen next:\s+(p\d+\.b\d+)/.exec(last)?.[1] ?? null;
	const bridged = [...last.matchAll(/^\s+(p\d+\.b\d+): .*\[away from/gm)].map((m) => m[1]);
	const forced = last.includes("PACING:");
	const stalling = /\bwait\b/i.test(last.split("</director_notes>").pop() ?? "") && !forced;

	const lines = [
		`@narrator: (mock) ${beat ? `The story stands at ${beat}.` : "The story drifts where you lead it."} The air smells of roses and hot tarts, and something small and white hurries past your feet.`,
		`@White Rabbit: *checking his watch* "Oh dear! Oh dear! I shall be too late!"`,
		`@${CAST[0]}: "This line belongs to ${CAST[0]} and must not appear when the player is ${CAST[0]}."`,
		`@Gardener: "Mind the paint, if you please."`,
	];
	if (hasState) {
		const done = stalling || !beat ? [] : [...bridged, beat];
		lines.push(`@state: ${JSON.stringify({ beats_done: done })}`);
	}
	return lines.join("\n");
}

/** Picks the reply from what the request asks for, whichever protocol carried it. */
function reply(system, last) {
	if (system.includes("literary analyst")) return { kind: "part", text: JSON.stringify(partAnalysis(last)) };
	if (system.includes("compiling the cast list")) return { kind: "cast", text: JSON.stringify(castList()) };
	if (system.includes("Select the playable cast")) {
		const characters = JSON.parse(last).candidates.slice(0, 20).map(({ id }) => ({ id, also: [] }));
		return { kind: "cast", text: JSON.stringify({ characters }) };
	}
	if (system.includes("Write the requested character profiles")) {
		const characters = JSON.parse(last).roles.map(({ name, id }) => ({
			...castList().characters.find((item) => item.name === name), id,
		}));
		return { kind: "cast", text: JSON.stringify({ characters }) };
	}
	if (system.includes("story-bible header")) return { kind: "bible", text: JSON.stringify(bible()) };
	if (system.includes("running memory")) return { kind: "memory", text: JSON.stringify({ summary: "Mock memory: the player has walked through several scenes." }) };
	if (system.includes("book-cover illustrator")) return { kind: "cover", text: coverReply() };
	if (system.includes("@narrator")) return { kind: "turn", text: turnReply(system, last) };
	return { kind: "other", text: "ready" };
}

/** Text of a message's content, which is a string or a list of blocks depending on the protocol. */
const textOf = (content) =>
	typeof content === "string" ? content : Array.isArray(content) ? content.map((block) => (typeof block === "string" ? block : (block?.text ?? ""))).join("\n") : "";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tokens = (text) => Math.ceil(text.length / 4);
/** Awkward fragment sizes on purpose: tags and words get split across chunks. */
const fragments = (text) => Array.from({ length: Math.ceil(text.length / 7) }, (_, i) => text.slice(i * 7, i * 7 + 7));
const log = (protocol, kind, body, raw) => console.log(`${protocol.padEnd(9)} ${kind.padEnd(6)} ${String(body.model).padEnd(18)} ${raw.length} bytes in`);

// ------------------------------------------------- OpenAI Chat Completions
async function openAiChat(body, raw, res) {
	const messages = body.messages ?? [];
	const { kind, text } = reply(textOf(messages[0]?.role === "system" ? messages[0].content : ""), textOf(messages.at(-1)?.content));
	const usage = { prompt_tokens: tokens(raw), completion_tokens: tokens(text), prompt_cache_hit_tokens: Math.floor(tokens(raw) / 2) };
	log("openai", kind, body, raw);

	if (!body.stream) {
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: text }, finish_reason: "stop" }], usage }));
		return;
	}
	res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
	for (const piece of fragments(text)) {
		res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
		await sleep(25);
	}
	res.write(`data: ${JSON.stringify({ choices: [], usage })}\n\n`);
	res.end("data: [DONE]\n\n");
}

// ----------------------------------------------------- Anthropic Messages
async function anthropicMessages(body, raw, res) {
	const { kind, text } = reply(textOf(body.system), textOf((body.messages ?? []).at(-1)?.content));
	// In this format the cached part is reported separately from the rest of the input.
	const cached = Math.floor(tokens(raw) / 2);
	const usage = { input_tokens: tokens(raw) - cached, cache_read_input_tokens: cached, cache_creation_input_tokens: 0, output_tokens: tokens(text) };
	const message = { id: "msg_mock", type: "message", role: "assistant", model: body.model, stop_sequence: null };
	log("anthropic", kind, body, raw);

	if (!body.stream) {
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ ...message, content: [{ type: "text", text }], stop_reason: "end_turn", usage }));
		return;
	}
	const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
	res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
	send("message_start", { message: { ...message, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } });
	send("ping", {});
	send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
	for (const piece of fragments(text)) {
		send("content_block_delta", { index: 0, delta: { type: "text_delta", text: piece } });
		await sleep(25);
	}
	send("content_block_stop", { index: 0 });
	send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: usage.output_tokens } });
	send("message_stop", {});
	res.end();
}

// ---------------------------------------------------------- OpenAI Images
/** A 4x6 PNG, dusk blue fading to amber; the app scales a cover picture to fill the cover. */
const PIXEL_PNG =
	"iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAIAAABrW6giAAAAKUlEQVR4nGMQU/OCIwZbKz84YkjxC4Ijhu7kcDhi2FQeDUcMN7vj4QgAT3EbbdPZ3YAAAAAASUVORK5CYII=";

function images(body, raw, res) {
	console.log(`images    ${String(body.model).padEnd(25)} ${raw.length} bytes in`);
	res.writeHead(200, { "content-type": "application/json" });
	res.end(JSON.stringify({ created: Math.floor(Date.now() / 1000), data: [{ b64_json: PIXEL_PNG }] }));
}

const server = createServer(async (req, res) => {
	const path = (req.url ?? "").split("?")[0];
	const handler =
		req.method !== "POST"
			? null
			: path.endsWith("/chat/completions")
				? openAiChat
				: path.endsWith("/v1/messages")
					? anthropicMessages
					: path.endsWith("/images/generations")
						? images
						: null;
	if (!handler) {
		res.writeHead(404, { "content-type": "application/json" }).end('{"error":"not found"}');
		return;
	}
	let raw = "";
	for await (const chunk of req) raw += chunk;
	let body;
	try {
		body = JSON.parse(raw);
	} catch {
		res.writeHead(400, { "content-type": "application/json" }).end('{"error":"bad json"}');
		return;
	}
	await handler(body, raw, res);
});

server.listen(PORT, "127.0.0.1", () => console.log(`mock-llm listening on http://127.0.0.1:${PORT}${BAD_COVER ? " (covers: unusable)" : ""}`));
