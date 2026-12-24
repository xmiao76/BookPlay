import { afterEach, describe, expect, it, vi } from "vitest";
import { buildParams, createAnthropicModel, toAnthropicMessages, toUsage as anthropicUsage } from "./anthropic";
import { coverArtMode, coverReasoning, describeModels, resolveImageModel, resolveModel } from "./config";
import { buildImageBody, generateImage, sniffImage } from "./image";
import { parseJsonReply } from "./json";
import { buildBody, createOpenAiModel, readStream } from "./openai-chat";
import { type ChatOptions, LlmError, type ModelConfig, OutputLimitError } from "./types";

/** What production has today: the DeepSeek names only. */
const LEGACY = {
	DEEPSEEK_BASE_URL: "https://api.deepseek.com",
	DEEPSEEK_API_KEY: "sk-deepseek",
	MODEL_PLAY: "deepseek-flash",
	MODEL_INGEST: "deepseek-v4-pro",
};

const config = (overrides: Partial<ModelConfig> = {}): ModelConfig => ({
	job: "play",
	protocol: "openai",
	baseUrl: "https://api.deepseek.com",
	host: "api.deepseek.com",
	apiKey: "sk-test",
	model: "deepseek-flash",
	dialect: "deepseek",
	jsonMode: "native",
	extraBody: {},
	...overrides,
});

const options = (overrides: Partial<ChatOptions> = {}): ChatOptions => ({
	messages: [
		{ role: "system", content: "Rules." },
		{ role: "user", content: "Hello." },
	],
	maxTokens: 900,
	temperature: 0.85,
	...overrides,
});

const sse = (...chunks: string[]): ReadableStream<Uint8Array> => {
	const encoder = new TextEncoder();
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
			controller.close();
		},
	});
};

const collect = async (text: AsyncGenerator<string, void, void>): Promise<string> => {
	let all = "";
	for await (const piece of text) all += piece;
	return all;
};

/** Shape of the network stubs: the adapters call `fetch(url, init)`. */
type FetchStub = (input: unknown, init?: RequestInit) => Promise<Response>;

afterEach(() => vi.unstubAllGlobals());

describe("resolveModel", () => {
	it("keeps today's production settings working unchanged", () => {
		expect(resolveModel(LEGACY, "play")).toMatchObject({
			protocol: "openai",
			baseUrl: "https://api.deepseek.com",
			host: "api.deepseek.com",
			apiKey: "sk-deepseek",
			model: "deepseek-flash",
			dialect: "deepseek",
			jsonMode: "native",
		});
		expect(resolveModel(LEGACY, "ingest").model).toBe("deepseek-v4-pro");
	});

	it("uses the ingest model and provider for covers unless told otherwise", () => {
		expect(resolveModel(LEGACY, "cover").model).toBe("deepseek-v4-pro");
		expect(resolveModel({ ...LEGACY, MODEL_COVER: "deepseek-flash" }, "cover").model).toBe("deepseek-flash");
		const moved = { ...LEGACY, INGEST_BASE_URL: "https://openrouter.ai/api/v1", INGEST_API_KEY: "sk-or" };
		expect(resolveModel(moved, "cover")).toMatchObject({ host: "openrouter.ai", apiKey: "sk-or", dialect: "generic" });
		expect(resolveModel(moved, "play")).toMatchObject({ host: "api.deepseek.com", apiKey: "sk-deepseek" });
	});

	it("prefers LLM_API_KEY to the older DeepSeek name", () => {
		expect(resolveModel({ ...LEGACY, LLM_API_KEY: "sk-new" }, "play").apiKey).toBe("sk-new");
	});

	it("never sends a key to a host it was not set for", () => {
		// Default provider moved to OpenAI but its key was forgotten: the DeepSeek key stays home.
		const moved = { ...LEGACY, DEEPSEEK_BASE_URL: undefined, LLM_BASE_URL: "https://api.openai.com/v1" };
		expect(resolveModel(moved, "play")).toMatchObject({ host: "api.openai.com", apiKey: undefined, dialect: "openai" });

		// One job moved elsewhere: the default provider's key is not inherited.
		const split = { ...LEGACY, LLM_API_KEY: "sk-default", PLAY_BASE_URL: "https://api.groq.com/openai/v1" };
		expect(resolveModel(split, "play")).toMatchObject({ host: "api.groq.com", apiKey: undefined });
		expect(resolveModel({ ...split, PLAY_API_KEY: "sk-groq" }, "play").apiKey).toBe("sk-groq");
		expect(resolveModel(split, "ingest").apiKey).toBe("sk-default");
	});

	it("lets a job on the same host share the default key", () => {
		const env = { ...LEGACY, LLM_API_KEY: "sk-default", PLAY_PROTOCOL: "anthropic", PLAY_BASE_URL: "https://api.deepseek.com/anthropic/" };
		expect(resolveModel(env, "play")).toMatchObject({
			protocol: "anthropic",
			baseUrl: "https://api.deepseek.com/anthropic",
			apiKey: "sk-default",
			dialect: "deepseek",
		});
	});

	it("does not reuse an address written for another protocol", () => {
		const env = { ...LEGACY, LLM_API_KEY: "sk-default", PLAY_PROTOCOL: "anthropic" };
		expect(resolveModel(env, "play")).toMatchObject({
			protocol: "anthropic",
			baseUrl: "https://api.anthropic.com",
			apiKey: undefined,
			dialect: "claude",
		});
		expect(resolveModel({ LLM_PROTOCOL: "anthropic", LLM_API_KEY: "sk-ant", MODEL_PLAY: "claude-opus-5-5", MODEL_INGEST: "claude-opus-5-5" }, "cover")).toMatchObject({
			host: "api.anthropic.com",
			apiKey: "sk-ant",
			dialect: "claude",
		});
	});

	it("reads dialect, JSON mode and extra body, most specific first", () => {
		const env = {
			...LEGACY,
			LLM_DIALECT: "generic",
			LLM_EXTRA_BODY: '{"seed":1}',
			PLAY_EXTRA_BODY: '{"reasoning_effort":"low","temperature":null}',
			PLAY_JSON_MODE: "prompt",
		};
		expect(resolveModel(env, "play")).toMatchObject({
			dialect: "generic",
			jsonMode: "prompt",
			extraBody: { reasoning_effort: "low", temperature: null },
		});
		expect(resolveModel(env, "ingest")).toMatchObject({ jsonMode: "native", extraBody: { seed: 1 } });
	});

	it("rejects settings that cannot work", () => {
		const fails = (env: object, job: "play" | "ingest" | "cover" = "play") => {
			try {
				resolveModel(env, job);
			} catch (error) {
				expect(error).toBeInstanceOf(LlmError);
				expect((error as LlmError).retryable).toBe(false);
				return (error as Error).message;
			}
			throw new Error("expected resolveModel to throw");
		};
		expect(fails({ ...LEGACY, LLM_BASE_URL: "http://127.0.0.1:8788" })).toContain("DEEPSEEK_BASE_URL");
		expect(fails({ ...LEGACY, LLM_PROTOCOL: "gemini" })).toContain("LLM_PROTOCOL");
		expect(fails({ ...LEGACY, PLAY_EXTRA_BODY: "[1]" })).toContain("PLAY_EXTRA_BODY");
		expect(fails({ ...LEGACY, LLM_BASE_URL: undefined, DEEPSEEK_BASE_URL: "not a url" })).toContain("not a valid model address");
		expect(fails({ ...LEGACY, MODEL_PLAY: "" })).toContain("MODEL_PLAY");
		expect(fails({ ...LEGACY, LLM_JSON_MODE: "strict" })).toContain("LLM_JSON_MODE");
	});

	it("needs no key for a model server on this machine", () => {
		const local = resolveModel({ MODEL_PLAY: "m", MODEL_INGEST: "m", LLM_BASE_URL: "http://127.0.0.1:8788" }, "play");
		expect(local).toMatchObject({ host: "127.0.0.1", apiKey: undefined, dialect: "generic" });
		expect(describeModels({ MODEL_PLAY: "m", MODEL_INGEST: "m", LLM_BASE_URL: "http://localhost:11434/v1" })[0].problem).toBeNull();
	});
});

describe("describeModels", () => {
	it("reports where each job goes without revealing a key", () => {
		const report = describeModels({ ...LEGACY, PLAY_BASE_URL: "https://api.openai.com/v1" });
		expect(report.map((row) => row.job)).toEqual(["play", "ingest", "cover"]);
		expect(report[0]).toMatchObject({ host: "api.openai.com", keySet: false, problem: "No API key is set for api.openai.com." });
		expect(report[1]).toMatchObject({ protocol: "openai", host: "api.deepseek.com", model: "deepseek-v4-pro", keySet: true, problem: null });
		expect(JSON.stringify(report)).not.toContain("sk-deepseek");
	});

	it("reports a broken setting instead of throwing", () => {
		expect(describeModels({ ...LEGACY, COVER_PROTOCOL: "soap" })[2]).toMatchObject({ job: "cover", host: null, problem: expect.stringContaining("COVER_PROTOCOL") });
	});
});

describe("OpenAI-format request body", () => {
	it("is what DeepSeek was sent before the model layer became switchable", () => {
		expect(buildBody(config(), options(), "stream")).toEqual({
			model: "deepseek-flash",
			messages: options().messages,
			max_tokens: 900,
			thinking: { type: "disabled" },
			temperature: 0.85,
			stream: true,
			stream_options: { include_usage: true },
		});
		expect(buildBody(config(), options({ temperature: 0.2 }), "json")).toEqual({
			model: "deepseek-flash",
			messages: options().messages,
			max_tokens: 900,
			thinking: { type: "disabled" },
			temperature: 0.2,
			response_format: { type: "json_object" },
		});
	});

	it("turns DeepSeek reasoning on with room for it and no temperature", () => {
		const body = buildBody(config(), options({ reasoning: true, maxTokens: 12000 }), "text");
		expect(body.thinking).toEqual({ type: "enabled" });
		expect(body.max_tokens).toBe(28000);
		expect(body).not.toHaveProperty("temperature");
		expect(body).not.toHaveProperty("response_format");
	});

	it("follows OpenAI's own conventions for the openai dialect", () => {
		const body = buildBody(config({ dialect: "openai", model: "gpt-5" }), options(), "json");
		expect(body).toMatchObject({ max_completion_tokens: 8000, response_format: { type: "json_object" } });
		expect(body).not.toHaveProperty("max_tokens");
		expect(body).not.toHaveProperty("temperature");
		expect(body).not.toHaveProperty("thinking");
	});

	it("sends only standard fields to other providers", () => {
		expect(buildBody(config({ dialect: "generic" }), options(), "text")).toEqual({
			model: "deepseek-flash",
			messages: options().messages,
			max_tokens: 900,
			temperature: 0.85,
		});
	});

	it("leaves out the JSON response mode when asked to rely on the prompt", () => {
		expect(buildBody(config({ jsonMode: "prompt" }), options(), "json")).not.toHaveProperty("response_format");
	});

	it("merges the extra body last, and null removes a field", () => {
		const body = buildBody(config({ dialect: "generic", extraBody: { temperature: null, reasoning_effort: "low", max_tokens: 50 } }), options(), "text");
		expect(body).toMatchObject({ reasoning_effort: "low", max_tokens: 50 });
		expect(body).not.toHaveProperty("temperature");
	});
});

describe("OpenAI-format calls", () => {
	it("posts to <base>/chat/completions with the key and parses the JSON reply", async () => {
		const fetchMock = vi.fn<FetchStub>(async () =>
			Response.json({
				choices: [{ message: { content: '```json\n{"summary":"ok"}\n```' }, finish_reason: "stop" }],
				usage: { prompt_tokens: 100, completion_tokens: 7, prompt_cache_hit_tokens: 60 },
			}),
		);
		vi.stubGlobal("fetch", fetchMock);
		const result = await createOpenAiModel(config({ baseUrl: "https://api.openai.com/v1", host: "api.openai.com", dialect: "openai" })).json<{ summary: string }>(options());
		expect(result).toEqual({ data: { summary: "ok" }, usage: { promptTokens: 100, cachedTokens: 60, completionTokens: 7 } });
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe("https://api.openai.com/v1/chat/completions");
		expect(new Headers(init?.headers).get("authorization")).toBe("Bearer sk-test");
	});

	it("reads OpenAI's cached-token field too", async () => {
		vi.stubGlobal("fetch", async () =>
			Response.json({ choices: [{ message: { content: "Hi." } }], usage: { prompt_tokens: 10, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 4 } } }),
		);
		expect(await createOpenAiModel(config()).text(options())).toEqual({ text: "Hi.", usage: { promptTokens: 10, cachedTokens: 4, completionTokens: 2 } });
	});

	it("reports the provider's status so callers know whether to retry", async () => {
		vi.stubGlobal("fetch", async () => new Response("bad key", { status: 401 }));
		await expect(createOpenAiModel(config()).text(options())).rejects.toMatchObject({ status: 401, retryable: false, message: "api.deepseek.com returned 401: bad key" });
		vi.stubGlobal("fetch", async () => new Response("slow down", { status: 429 }));
		await expect(createOpenAiModel(config()).text(options())).rejects.toMatchObject({ retryable: true });
		vi.stubGlobal("fetch", async () => {
			throw new TypeError("network down");
		});
		await expect(createOpenAiModel(config()).text(options())).rejects.toMatchObject({ status: 0, retryable: true });
	});

	it.each(['{"a":', "  ", '{"a":1}'])("rejects length stops before parsing %j and retains usage", async (content) => {
		vi.stubGlobal("fetch", async () => Response.json({
			choices: [{ message: { content }, finish_reason: "length" }],
			usage: { prompt_tokens: 400, completion_tokens: 900 },
		}));
		const failed = createOpenAiModel(config()).json(options());
		await expect(failed).rejects.toBeInstanceOf(OutputLimitError);
		await expect(failed).rejects.toMatchObject({ status: 502, usage: { promptTokens: 400, completionTokens: 900 } });
	});

	it("distinguishes an empty reply from a length stop", async () => {
		vi.stubGlobal("fetch", async () => Response.json({ choices: [{ message: { content: "  " } }] }));
		const failed = createOpenAiModel(config()).text(options());
		await expect(failed).rejects.toMatchObject({ status: 502 });
		await expect(failed).rejects.not.toBeInstanceOf(OutputLimitError);
	});

	it("refuses to call a remote provider without a key", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		await expect(createOpenAiModel(config({ apiKey: undefined })).text(options())).rejects.toMatchObject({ status: 401 });
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("OpenAI-format stream", () => {
	const line = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

	it("yields text across awkward chunk boundaries and keeps the usage", async () => {
		const whole =
			": keep-alive\n\n" +
			line({ choices: [{ delta: { role: "assistant", content: "" } }] }) +
			line({ choices: [{ delta: { reasoning_content: "thinking..." } }] }) +
			line({ choices: [{ delta: { content: "@narrator: caf" } }] }) +
			line({ choices: [{ delta: { content: "é au lait" } }] }) +
			line({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 6, prompt_cache_hit_tokens: 40 } }) +
			"data: [DONE]\n\n" +
			line({ choices: [{ delta: { content: "never read" } }] });
		const bytes = new TextEncoder().encode(whole);
		// Cut inside the two-byte character and inside a line.
		const cut = bytes.indexOf(0xc3) + 1;
		const stream = readStream(
			new ReadableStream({
				start(controller) {
					controller.enqueue(bytes.slice(0, 20));
					controller.enqueue(bytes.slice(20, cut));
					controller.enqueue(bytes.slice(cut));
					controller.close();
				},
			}),
		);
		expect(await collect(stream.text)).toBe("@narrator: café au lait");
		expect(stream.usage()).toEqual({ promptTokens: 50, cachedTokens: 40, completionTokens: 6 });
	});

	it("skips lines that are not JSON", async () => {
		const stream = readStream(sse("data: {oops\n\n", line({ choices: [{ delta: { content: "ok" } }] })));
		expect(await collect(stream.text)).toBe("ok");
	});
});

describe("Anthropic-format messages", () => {
	it("moves system text out, merges same-speaker turns and opens with the user", () => {
		expect(
			toAnthropicMessages([
				{ role: "system", content: "Rules." },
				{ role: "assistant", content: "The wind rises." },
				{ role: "assistant", content: "A door bangs." },
				{ role: "user", content: "I look outside." },
				{ role: "system", content: "More rules." },
				{ role: "user", content: "And listen." },
			]),
		).toEqual({
			system: "Rules.\n\nMore rules.",
			messages: [
				{ role: "user", content: "(The story begins.)" },
				{ role: "assistant", content: "The wind rises.\n\nA door bangs." },
				{ role: "user", content: "I look outside.\n\nAnd listen." },
			],
		});
	});

	it("gives a system-only request a user turn", () => {
		expect(toAnthropicMessages([{ role: "system", content: "Rules." }]).messages).toEqual([{ role: "user", content: "(The story begins.)" }]);
	});
});

describe("Anthropic-format request", () => {
	const claude = (overrides: Partial<ModelConfig> = {}) =>
		config({ protocol: "anthropic", baseUrl: "https://api.anthropic.com", host: "api.anthropic.com", dialect: "claude", model: "claude-opus-5-5", ...overrides });

	it("follows the current Claude rules on Anthropic's own API", () => {
		const params = buildParams(claude(), options());
		expect(params).toEqual({
			model: "claude-opus-5-5",
			messages: [{ role: "user", content: "Hello." }],
			max_tokens: 16000,
			system: [{ type: "text", text: "Rules.", cache_control: { type: "ephemeral" } }],
			output_config: { effort: "low" },
			fallbacks: "default",
		});
		expect(params).not.toHaveProperty("temperature");
		expect(params).not.toHaveProperty("thinking");
	});

	it("raises effort and room for a reasoning call", () => {
		expect(buildParams(claude(), options({ reasoning: true, maxTokens: 12000 }))).toMatchObject({ max_tokens: 32000, output_config: { effort: "high" } });
		expect(buildParams(claude(), options({ reasoning: true, maxTokens: 20000 })).max_tokens).toBe(40000);
	});

	it("asks for refusal fallback only on models that support it", () => {
		for (const model of ["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"]) {
			expect(buildParams(claude({ model }), options()).fallbacks).toBe("default");
		}
		for (const model of ["claude-haiku-5-5", "claude-sonnet-5", "claude-opus-4-8", "claude-fable-5"]) {
			expect(buildParams(claude({ model }), options())).not.toHaveProperty("fallbacks");
		}
		expect(buildParams(claude({ extraBody: { fallbacks: null } }), options())).not.toHaveProperty("fallbacks");
	});

	it("uses DeepSeek's switches on DeepSeek's Anthropic-format address", () => {
		const deepseek = config({ protocol: "anthropic", baseUrl: "https://api.deepseek.com/anthropic" });
		expect(buildParams(deepseek, options())).toEqual({
			model: "deepseek-flash",
			messages: [{ role: "user", content: "Hello." }],
			max_tokens: 900,
			system: "Rules.",
			thinking: { type: "disabled" },
			temperature: 0.85,
		});
		const reasoning = buildParams(deepseek, options({ reasoning: true }));
		expect(reasoning).toMatchObject({ thinking: { type: "enabled", budget_tokens: 16000 }, max_tokens: 16900 });
		expect(reasoning).not.toHaveProperty("temperature");
	});

	it("sends plain standard fields to other providers of this format", () => {
		const other = buildParams(config({ protocol: "anthropic", dialect: "generic" }), options());
		expect(other).toMatchObject({ system: "Rules.", temperature: 0.85, max_tokens: 900 });
		expect(other).not.toHaveProperty("thinking");
		expect(other).not.toHaveProperty("output_config");
	});

	it("adds cached tokens back into the prompt total", () => {
		expect(anthropicUsage({ input_tokens: 20, output_tokens: 9, cache_read_input_tokens: 800, cache_creation_input_tokens: 30 })).toEqual({
			promptTokens: 850,
			cachedTokens: 800,
			completionTokens: 9,
		});
		expect(anthropicUsage(null)).toEqual({ promptTokens: 0, cachedTokens: 0, completionTokens: 0 });
	});
});

describe("Anthropic-format calls through the SDK", () => {
	const event = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
	const reply = (stopReason: string, textParts: string[]) =>
		new Response(
			sse(
				event("message_start", {
					message: {
						id: "msg_1",
						type: "message",
						role: "assistant",
						model: "deepseek-flash",
						content: [],
						stop_reason: null,
						stop_sequence: null,
						usage: { input_tokens: 12, output_tokens: 1, cache_read_input_tokens: 300, cache_creation_input_tokens: 0 },
					},
				}),
				event("ping", {}),
				event("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }),
				event("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "private" } }),
				event("content_block_stop", { index: 0 }),
				event("content_block_start", { index: 1, content_block: { type: "text", text: "" } }),
				...textParts.map((text) => event("content_block_delta", { index: 1, delta: { type: "text_delta", text } })),
				event("content_block_stop", { index: 1 }),
				event("message_delta", { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 25 } }),
				event("message_stop", {}),
			),
			{ status: 200, headers: { "content-type": "text/event-stream" } },
		);
	const deepseek = config({ protocol: "anthropic", baseUrl: "https://api.deepseek.com/anthropic" });

	it("streams only the visible text and maps the usage", async () => {
		const fetchMock = vi.fn<FetchStub>(async () => reply("end_turn", ["@narrator: You ", "wake."]));
		vi.stubGlobal("fetch", fetchMock);
		const stream = await createAnthropicModel(deepseek).stream(options());
		expect(await collect(stream.text)).toBe("@narrator: You wake.");
		expect(stream.usage()).toEqual({ promptTokens: 312, cachedTokens: 300, completionTokens: 25 });

		const [input, init] = fetchMock.mock.calls[0];
		expect(String(input)).toBe("https://api.deepseek.com/anthropic/v1/messages");
		// The current SDK authenticates with a bearer header, which compatible providers accept too.
		expect(new Headers(init?.headers).get("authorization")).toBe("Bearer sk-test");
		expect(JSON.parse(String(init?.body))).toMatchObject({ model: "deepseek-flash", stream: true, thinking: { type: "disabled" }, system: "Rules." });
	});

	it("returns a whole JSON reply for one-shot calls", async () => {
		vi.stubGlobal("fetch", async () => reply("end_turn", ['Here it is:\n{"summary":', '"short"}']));
		expect(await createAnthropicModel(deepseek).json<{ summary: string }>(options())).toEqual({
			data: { summary: "short" },
			usage: { promptTokens: 312, cachedTokens: 300, completionTokens: 25 },
		});
	});

	it("reports a declined request as final and a cut-off one as retryable", async () => {
		vi.stubGlobal("fetch", async () => reply("refusal", []));
		await expect(createAnthropicModel(deepseek).text(options())).rejects.toMatchObject({ status: 422, retryable: false });
		vi.stubGlobal("fetch", async () => reply("max_tokens", ['{"a":']));
		const failed = createAnthropicModel(deepseek).json(options());
		await expect(failed).rejects.toBeInstanceOf(OutputLimitError);
		await expect(failed).rejects.toMatchObject({ status: 502, retryable: true, usage: { promptTokens: 312, completionTokens: 25 } });
	});

	it("maps the SDK's errors onto statuses", async () => {
		vi.stubGlobal("fetch", async () => Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 }));
		const failed = createAnthropicModel(deepseek).text(options());
		await expect(failed).rejects.toBeInstanceOf(LlmError);
		await expect(failed).rejects.toMatchObject({ status: 401, retryable: false });

		const stream = await createAnthropicModel(deepseek).stream(options());
		await expect(collect(stream.text)).rejects.toMatchObject({ status: 401 });
	});
});

describe("parseJsonReply", () => {
	it("accepts a bare object, a fenced one, and one with words around it", () => {
		expect(parseJsonReply('{"a":1}', "x")).toEqual({ a: 1 });
		expect(parseJsonReply('```json\n{"a":1}\n```', "x")).toEqual({ a: 1 });
		expect(parseJsonReply('```\n{"a":1}\n```\nHope that helps.', "x")).toEqual({ a: 1 });
		expect(parseJsonReply('Sure. {"a":{"b":"}"}} Done.', "x")).toEqual({ a: { b: "}" } });
	});

	it("rejects anything that is not an object", () => {
		for (const reply of ["", "   ", "[1,2]", "I cannot do that.", '{"a":']) {
			expect(() => parseJsonReply(reply, "the model")).toThrow(LlmError);
		}
	});
});

describe("pictures", () => {
	const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
	const image = { baseUrl: "https://img.example/v1", host: "img.example", apiKey: "sk-img", model: "picture-1", size: undefined, extraBody: {} };
	const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

	it("recognises PNG, JPEG and WebP by their bytes and nothing else", () => {
		expect(sniffImage(png)).toEqual({ contentType: "image/png", extension: "png" });
		expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toEqual({ contentType: "image/jpeg", extension: "jpg" });
		expect(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toEqual({ contentType: "image/webp", extension: "webp" });
		expect(sniffImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
		expect(sniffImage(new TextEncoder().encode("<!doctype html>"))).toBeNull();
		expect(sniffImage(new Uint8Array())).toBeNull();
	});

	it("sends a size only when one is set", () => {
		expect(buildImageBody(image, "a house in a cyclone")).toEqual({ model: "picture-1", prompt: "a house in a cyclone", n: 1 });
		expect(buildImageBody({ ...image, size: "1024x1536", extraBody: { output_format: "webp", n: null } }, "p")).toEqual({
			model: "picture-1",
			prompt: "p",
			size: "1024x1536",
			output_format: "webp",
		});
	});

	it("accepts an inline picture", async () => {
		const fetchMock = vi.fn<FetchStub>(async () => Response.json({ data: [{ b64_json: base64(png) }] }));
		vi.stubGlobal("fetch", fetchMock);
		const picture = await generateImage(image, "p");
		expect(picture).toMatchObject({ contentType: "image/png", extension: "png" });
		expect([...picture.bytes]).toEqual([...png]);
		expect(fetchMock.mock.calls[0][0]).toBe("https://img.example/v1/images/generations");
	});

	it("downloads a linked picture without passing the key along", async () => {
		const fetchMock = vi.fn<FetchStub>(async (input, init) =>
			String(input).endsWith("/images/generations") ? Response.json({ data: [{ url: "https://cdn.example/p.png" }] }) : new Response(init?.headers ? "leak" : png),
		);
		vi.stubGlobal("fetch", fetchMock);
		expect((await generateImage(image, "p")).extension).toBe("png");
		expect(String(fetchMock.mock.calls[1][0])).toBe("https://cdn.example/p.png");
	});

	it("refuses replies that are not pictures", async () => {
		vi.stubGlobal("fetch", async () => Response.json({ data: [{ b64_json: btoa("<svg onload=alert(1)>") }] }));
		await expect(generateImage(image, "p")).rejects.toMatchObject({ status: 502 });
		vi.stubGlobal("fetch", async () => Response.json({ data: [{ url: "http://cdn.example/p.png" }] }));
		await expect(generateImage(image, "p")).rejects.toMatchObject({ status: 502 });
		vi.stubGlobal("fetch", async () => Response.json({ data: [] }));
		await expect(generateImage(image, "p")).rejects.toMatchObject({ status: 502 });
		vi.stubGlobal("fetch", async () => new Response("content policy", { status: 400 }));
		await expect(generateImage(image, "p")).rejects.toMatchObject({ status: 400, retryable: false });
	});

	it("reads the cover settings", () => {
		expect(coverReasoning({})).toBe(false);
		expect(coverReasoning({ COVER_REASONING: "On" })).toBe(true);
		expect(() => coverReasoning({ COVER_REASONING: "maybe" })).toThrow(LlmError);
		expect(coverArtMode({})).toBe("svg");
		expect(coverArtMode({ COVER_ART: "Image" })).toBe("image");
		expect(() => coverArtMode({ COVER_ART: "ascii" })).toThrow(LlmError);
		expect(() => resolveImageModel({ IMAGE_MODEL: "picture-1" })).toThrow(LlmError);
		expect(resolveImageModel({ IMAGE_BASE_URL: "https://api.openai.com/v1/", IMAGE_MODEL: "picture-1", IMAGE_API_KEY: "sk-img", IMAGE_SIZE: "1024x1536" })).toEqual({
			baseUrl: "https://api.openai.com/v1",
			host: "api.openai.com",
			apiKey: "sk-img",
			model: "picture-1",
			size: "1024x1536",
			extraBody: {},
		});
	});
});
