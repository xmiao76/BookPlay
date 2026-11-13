/**
 * A stand-in for the DeepSeek API, for exercising the whole app offline and for free.
 *
 *   node scripts/mock-llm.mjs            (listens on http://127.0.0.1:8788)
 *
 * Point the app at it by setting DEEPSEEK_BASE_URL=http://127.0.0.1:8788 in
 * .dev.vars. It answers the four kinds of call the app makes with canned but
 * structurally valid content: part analysis, cast, story bible and memory (JSON
 * mode), and play turns (streamed, in the line-tagged turn format).
 *
 * Play-turn behaviour, so the engine's rules can be tested by hand:
 *   - normally completes the current beat named in the director's notes;
 *   - if the player's message contains "wait", completes nothing (a stalled turn);
 *   - always writes one line as the first cast member, to check that lines for
 *     the player's own character are dropped.
 *
 * Request headers are never read or logged.
 */
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_LLM_PORT ?? 8788);
const CAST = ["Alice", "White Rabbit", "Queen of Hearts"];

const usage = (prompt, completion) => ({
	prompt_tokens: prompt,
	completion_tokens: completion,
	prompt_cache_hit_tokens: Math.floor(prompt / 2),
});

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

function jsonReply(body) {
	const system = body.messages?.[0]?.content ?? "";
	const user = body.messages?.[body.messages.length - 1]?.content ?? "";
	if (system.includes("literary analyst")) return partAnalysis(user);
	if (system.includes("compiling the cast list")) return castList();
	if (system.includes("story-bible header")) return bible();
	if (system.includes("running memory")) return { summary: "Mock memory: the player has walked through several scenes." };
	return { note: "mock-llm: unrecognised JSON request" };
}

function turnReply(body) {
	const last = body.messages?.[body.messages.length - 1]?.content ?? "";
	const hasState = (body.messages?.[0]?.content ?? "").includes("@state:");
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = createServer(async (req, res) => {
	if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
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

	if (!body.stream) {
		const content = JSON.stringify(jsonReply(body));
		console.log(`json  ${String(body.model).padEnd(16)} ${raw.length} bytes in`);
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: usage(Math.ceil(raw.length / 4), Math.ceil(content.length / 4)) }));
		return;
	}

	const text = turnReply(body);
	console.log(`turn  ${String(body.model).padEnd(16)} ${raw.length} bytes in, ${body.messages.length} messages`);
	res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
	// Awkward fragment sizes on purpose: tags and words get split across chunks.
	for (let i = 0; i < text.length; i += 7) {
		res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 7) } }] })}\n\n`);
		await sleep(25);
	}
	res.write(`data: ${JSON.stringify({ choices: [], usage: usage(Math.ceil(raw.length / 4), Math.ceil(text.length / 4)) })}\n\n`);
	res.end("data: [DONE]\n\n");
});

server.listen(PORT, "127.0.0.1", () => console.log(`mock-llm listening on http://127.0.0.1:${PORT}`));
