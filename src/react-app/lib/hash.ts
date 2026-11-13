/**
 * FNV-1a (32-bit). Deterministic, so a given title always gets the same cover
 * and a given name always gets the same avatar colour.
 */
export function hashString(input: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

/** Hash that ignores case and surrounding whitespace. */
export function hashName(input: string): number {
	return hashString(input.trim().toLowerCase());
}
