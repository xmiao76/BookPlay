/**
 * OpenAI Images protocol: POST <base>/images/generations.
 *
 * Used for cover art when COVER_ART is "image". The reply carries the picture
 * either inline (`b64_json`) or as a link (`url`); both are accepted, and the
 * file type is decided from the bytes themselves, never from what the provider
 * says it is.
 */
import { type ImageConfig, isLocalHost } from "./config";
import { LlmError } from "./types";

export interface Picture {
	bytes: Uint8Array;
	contentType: "image/png" | "image/jpeg" | "image/webp";
	extension: "png" | "jpg" | "webp";
}

/** Covers are small; anything larger than this is a mistake or an attack. */
const MAX_BYTES = 12 * 1024 * 1024;

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0): boolean =>
	signature.every((byte, i) => bytes[offset + i] === byte);

/** Recognises PNG, JPEG and WebP by their first bytes. Anything else (SVG, HTML, an error page) is refused. */
export function sniffImage(bytes: Uint8Array): Pick<Picture, "contentType" | "extension"> | null {
	if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { contentType: "image/png", extension: "png" };
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { contentType: "image/jpeg", extension: "jpg" };
	if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
		return { contentType: "image/webp", extension: "webp" };
	}
	return null;
}

function decodeBase64(text: string): Uint8Array {
	const binary = atob(text.replace(/^data:[^,]*,/, "").replace(/\s+/g, ""));
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/** The request body. Exported for tests. */
export function buildImageBody(config: ImageConfig, prompt: string): Record<string, unknown> {
	const body: Record<string, unknown> = { model: config.model, prompt, n: 1 };
	if (config.size) body.size = config.size;
	for (const [key, value] of Object.entries(config.extraBody)) {
		if (value === null) delete body[key];
		else body[key] = value;
	}
	return body;
}

export async function generateImage(config: ImageConfig, prompt: string, signal?: AbortSignal): Promise<Picture> {
	if (!config.apiKey && !isLocalHost(config.host)) {
		throw new LlmError(`No API key is set for ${config.host} (IMAGE_API_KEY).`, 401);
	}

	let response: Response;
	try {
		response = await fetch(`${config.baseUrl}/images/generations`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
			},
			body: JSON.stringify(buildImageBody(config, prompt)),
			signal,
		});
	} catch (error) {
		throw new LlmError(`Could not reach ${config.host}: ${error instanceof Error ? error.message : String(error)}`, 0);
	}
	if (!response.ok) {
		const detail = (await response.text().catch(() => "")).slice(0, 400);
		throw new LlmError(`${config.host} returned ${response.status}: ${detail}`, response.status);
	}

	const payload = (await response.json().catch(() => null)) as { data?: { b64_json?: string; url?: string }[] } | null;
	const item = payload?.data?.[0];
	let bytes: Uint8Array;
	if (item?.b64_json) {
		try {
			bytes = decodeBase64(item.b64_json);
		} catch {
			throw new LlmError(`${config.host} returned a picture that could not be decoded.`, 502);
		}
	} else if (item?.url) {
		bytes = await download(item.url, config, signal);
	} else {
		throw new LlmError(`${config.host} returned no picture.`, 502);
	}

	if (bytes.length > MAX_BYTES) throw new LlmError(`${config.host} returned a picture that is too large.`, 502);
	const kind = sniffImage(bytes);
	if (!kind) throw new LlmError(`${config.host} returned something that is not a PNG, JPEG or WebP picture.`, 502);
	return { bytes, ...kind };
}

/** Fetches a picture the provider linked to. The key is not sent: the link may point anywhere. */
async function download(url: string, config: ImageConfig, signal?: AbortSignal): Promise<Uint8Array> {
	let target: URL;
	try {
		target = new URL(url);
	} catch {
		throw new LlmError(`${config.host} returned an unusable picture link.`, 502);
	}
	if (target.protocol !== "https:" && !(target.protocol === "http:" && isLocalHost(target.hostname))) {
		throw new LlmError(`${config.host} returned a picture link that is not https.`, 502);
	}
	let response: Response;
	try {
		response = await fetch(target, { signal });
	} catch (error) {
		throw new LlmError(`Could not download the picture: ${error instanceof Error ? error.message : String(error)}`, 0);
	}
	if (!response.ok) throw new LlmError(`Downloading the picture failed with ${response.status}.`, 502);
	if (Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) {
		throw new LlmError(`${config.host} returned a picture that is too large.`, 502);
	}
	return new Uint8Array(await response.arrayBuffer());
}
