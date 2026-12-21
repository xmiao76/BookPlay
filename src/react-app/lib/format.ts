import type { BookStatus, PlaythroughStatus, StoryMode } from "../../shared/types";

export const APP_NAME = "BookPlay";

export const MODE_LABEL: Record<StoryMode, string> = {
	arc: "Book arc",
	sandbox: "Off script",
};

export const PLAYTHROUGH_STATUS_LABEL: Record<PlaythroughStatus, string> = {
	active: "In progress",
	completed: "Completed",
};

export const BOOK_STATUS_LABEL: Record<BookStatus, string> = {
	queued: "Queued",
	processing: "Processing",
	ready: "Ready",
	failed: "Failed",
};

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const integer = new Intl.NumberFormat();

/** Epoch milliseconds → "12 Nov 2026, 14:32" in the reader's locale. */
export function formatDateTime(ms: number): string {
	return dateTime.format(new Date(ms));
}

export function formatDate(ms: number): string {
	return dateOnly.format(new Date(ms));
}

export function formatNumber(value: number): string {
	return integer.format(value);
}

export function formatSessionTime(seconds: number): string {
	const minutes = Math.floor(seconds / 60);
	const hours = Math.floor(minutes / 60);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${hours ? hours + ":" : ""}${pad(minutes % 60)}:${pad(seconds % 60)}`;
}

export function formatReadingTime(seconds: number): string {
	if (seconds < 60) return seconds > 0 ? "<1m" : "0m";
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function clamp01(value: number): number {
	if (Number.isNaN(value)) return 0;
	return Math.min(1, Math.max(0, value));
}

/** A 0..1 fraction → "42%". */
export function formatPercent(fraction: number): string {
	return `${Math.round(clamp01(fraction) * 100)}%`;
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
	return `${formatNumber(count)} ${count === 1 ? singular : plural}`;
}

/** Up to two initials for a monogram: "Mad Hatter" → "MH", "Alice" → "A". */
export function initials(name: string): string {
	const words = name.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return "?";
	const first = Array.from(words[0])[0] ?? "";
	const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? "") : "";
	return (first + last).toUpperCase();
}

/** "Lewis Carroll · First published 1865", with whichever parts are known. */
export function bookByline(author: string | null, publishedYear: string | null): string {
	const parts: string[] = [];
	if (author) parts.push(author);
	if (publishedYear) parts.push(`First published ${publishedYear}`);
	return parts.join(" · ");
}

/** The sign-in page, set to come back to `returnTo` (a same-site path) afterwards. */
export function signInPath(returnTo: string): string {
	const target = safeRedirect(returnTo);
	return target === "/" ? "/login" : `/login?redirect=${encodeURIComponent(target)}`;
}

/** Only same-site paths are accepted as post-login destinations. */
export function safeRedirect(raw: string | null): string {
	if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
	if (raw === "/login" || raw.startsWith("/login?") || raw.startsWith("/api/")) return "/";
	return raw;
}
