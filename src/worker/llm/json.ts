import { LlmError } from "./types";

/**
 * Reads a JSON object out of a model reply. Providers with a JSON response mode
 * return the bare object; others may wrap it in a code fence or add a sentence
 * before or after, so those are peeled off before giving up.
 */
export function parseJsonReply<T>(reply: string, who: string): T {
	const text = reply.trim();
	if (text === "") throw new LlmError(`${who} returned an empty JSON reply.`, 502);

	const candidates = [text];
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
	if (fenced) candidates.push(fenced[1].trim());
	const first = text.indexOf("{");
	const last = text.lastIndexOf("}");
	if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1));

	for (const candidate of candidates) {
		try {
			const value: unknown = JSON.parse(candidate);
			if (value && typeof value === "object" && !Array.isArray(value)) return value as T;
		} catch {
			// try the next shape
		}
	}
	throw new LlmError(`${who}'s reply was not a JSON object.`, 502);
}
