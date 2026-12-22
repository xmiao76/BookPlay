import { BlobReader, ZipReader, type FileEntry } from "@zip.js/zip.js/lib/zip-core-custom.js";
import { Parser } from "htmlparser2";
import { MAX_TEXT_BYTES } from "../../shared/bookUpload";
import { ApiFault, badRequest } from "../lib/http";

const INVALID = "This file could not be read as an EPUB. Choose a valid, DRM-free EPUB or upload plain text.";
const PROTECTED = "This EPUB has encrypted content. Choose a DRM-free EPUB or upload plain text.";
const TOO_LARGE = "This EPUB contains too much text or markup. Split the book or upload up to 8 MB of plain text.";
const MAX_ENTRIES = 4096;
const MAX_INDEX_BYTES = 1024 * 1024;
const MAX_MARKUP_BYTES = 16 * 1024 * 1024;

const localName = (name: string) => name.slice(name.lastIndexOf(":") + 1).toLowerCase();

/** Resolve container paths and OPF-relative links against ZIP entries only. */
function archivePath(href: string, base = ""): string {
	const path = decodeURIComponent(href.split(/[?#]/, 1)[0]);
	if (!path || /^(?:[a-z][\w+.-]*:|\/)|[\\\0]/i.test(path)) throw badRequest(INVALID);
	const parts = base.split("/").slice(0, -1);
	for (const part of path.split("/")) {
		if (part === "..") {
			if (!parts.pop()) throw badRequest(INVALID);
		} else if (part && part !== ".") {
			parts.push(part);
		}
	}
	return parts.join("/");
}

// Only read named elements. The parser never fetches DTDs or expands custom entities.
function rootPackage(container: string): string {
	let path = "";
	new Parser({
		onopentag(name, attrs) {
			if (localName(name) === "rootfile" && !path) path = attrs["full-path"];
		},
	}, { xmlMode: true }).end(container);
	if (!path) throw badRequest(INVALID);
	return archivePath(path);
}

function readPackage(xml: string, path: string) {
	const manifest = new Map<string, Record<string, string>>();
	const spine: string[] = [];
	const skip = new Set<string>();
	const authors: string[] = [];
	let title = "";
	let field = "";
	let value = "";
	new Parser({
		onopentag(name, attrs) {
			const tag = localName(name);
			if (tag === "title" || tag === "creator") {
				field = tag;
				value = "";
			} else if (tag === "item" && attrs.id) {
				manifest.set(attrs.id, attrs);
			} else if (tag === "itemref" && attrs.linear !== "no") {
				spine.push(attrs.idref);
			} else if (tag === "reference" && /^(toc|cover)$/.test(attrs.type) && attrs.href && !attrs.href.includes("#")) {
				// EPUB 2 guide. A fragment may point into a file shared with the story.
				skip.add(archivePath(attrs.href, path));
			}
		},
		ontext(text) {
			if (field) value += text;
		},
		onclosetag(name) {
			if (localName(name) !== field) return;
			const clean = value.replace(/\s+/g, " ").trim().slice(0, 200);
			if (field === "title" && !title) title = clean;
			if (field === "creator" && clean) authors.push(clean);
			field = "";
		},
	}, { xmlMode: true }).end(xml);

	if (!spine.length) throw badRequest("This EPUB has no reading order. Upload a complete EPUB or plain text.");
	const chapters = new Set<string>();
	for (const id of spine) {
		const item = manifest.get(id);
		if (!item?.href) throw badRequest("This EPUB is missing a chapter from its manifest.");
		// A single-document EPUB can keep its navigation and the entire story together.
		if (spine.length > 1 && item.properties?.split(/\s+/).includes("nav")) continue;
		if (!["application/xhtml+xml", "text/html"].includes(item["media-type"])) continue;
		const chapter = archivePath(item.href, path);
		if (!skip.has(chapter)) chapters.add(chapter);
	}
	return { title, author: authors.join(", ").slice(0, 200), chapters };
}

/** Some otherwise readable books encrypt embedded fonts. We only need the chapter text. */
function checkEncryption(xml: string, chapters: Set<string>) {
	new Parser({
		onopentag(name, attrs) {
			if (localName(name) === "cipherreference" && attrs.URI && chapters.has(archivePath(attrs.URI))) {
				throw badRequest(PROTECTED);
			}
		},
	}, { xmlMode: true }).end(xml);
}

const SKIP = new Set(["script", "style", "nav", "svg", "noscript", "template", "iframe", "audio", "video", "rt", "rp"]);
const BLOCK = new Set(["p", "div", "section", "article", "blockquote", "li", "tr", "pre", "h1", "h2", "h3", "h4", "h5", "h6"]);

/** Keep prose and paragraph boundaries without rendering any markup or loading resources. */
function chapterText(markup: string): string {
	let body = false;
	let hiddenDepth = 0;
	let paragraph = "";
	const paragraphs: string[] = [];
	function flush() {
		const clean = paragraph.replace(/[^\S\n]+/g, " ").trim();
		if (clean) paragraphs.push(clean);
		paragraph = "";
	}
	new Parser({
		onopentag(name, attrs) {
			const tag = localName(name);
			if (tag === "body") body = true;
			if (!body) return;
			if (
				hiddenDepth || SKIP.has(tag) || "hidden" in attrs || attrs["aria-hidden"] === "true" ||
				/\b(?:toc|pagebreak|landmarks|noteref)\b/.test(attrs["epub:type"] ?? "") ||
				/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attrs.style ?? "")
			) {
				hiddenDepth++;
			} else if (BLOCK.has(tag)) flush();
			else if (tag === "br") paragraph += "\n";
			else if (tag === "td" || tag === "th") paragraph += " ";
		},
		ontext(text) {
			if (body && !hiddenDepth) paragraph += text.replace(/[\r\n\t]/g, " ").replace(/\u00ad/g, "");
		},
		onclosetag(name) {
			if (!body) return;
			const tag = localName(name);
			if (hiddenDepth) hiddenDepth--;
			else if (BLOCK.has(tag)) flush();
			if (tag === "body") body = false;
		},
	}, { recognizeSelfClosing: true, recognizeCDATA: true }).end(markup);
	flush();
	return paragraphs.join("\n\n");
}

/** Read only the package and linear HTML spine, one entry at a time. Skip all images, fonts and styles. */
export async function extractEpub(file: Blob) {
	const zip = new ZipReader(new BlobReader(file), {
		useWebWorkers: false, checkCrc32: true, checkOverlappingEntry: true,
	});
	try {
		const entries = new Map<string, FileEntry>();
		let count = 0;
		for await (const entry of zip.getEntriesGenerator()) {
			if (++count > MAX_ENTRIES) throw badRequest(TOO_LARGE);
			if (entry.directory) continue;
			if (entries.has(entry.filename)) throw badRequest(INVALID);
			entries.set(entry.filename, entry);
		}

		let remaining = MAX_MARKUP_BYTES;
		async function read(path: string, limit = MAX_INDEX_BYTES): Promise<string> {
			const entry = entries.get(path);
			if (!entry) throw badRequest(INVALID);
			if (entry.encrypted) throw badRequest(PROTECTED);
			if (entry.uncompressedSize > Math.min(limit, remaining)) throw badRequest(TOO_LARGE);
			remaining -= entry.uncompressedSize;
			const bytes = new Uint8Array(await entry.arrayBuffer());
			const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
				: bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
			return new TextDecoder(encoding, { fatal: true, ignoreBOM: false }).decode(bytes);
		}

		if (entries.has("mimetype") && (await read("mimetype", 128)).trim() !== "application/epub+zip") {
			throw badRequest(INVALID);
		}
		const path = rootPackage(await read("META-INF/container.xml"));
		const { title, author, chapters } = readPackage(await read(path), path);
		if (entries.has("META-INF/encryption.xml")) checkEncryption(await read("META-INF/encryption.xml"), chapters);
		const sections: string[] = [];
		let bytes = 0;
		for (const chapter of chapters) {
			if (!entries.has(chapter)) throw badRequest("A chapter is missing from this EPUB. Choose a complete copy.");
			const section = chapterText(await read(chapter, MAX_MARKUP_BYTES));
			if (!section) continue;
			bytes += new TextEncoder().encode(section).length + (sections.length ? 2 : 0);
			if (bytes > MAX_TEXT_BYTES) throw badRequest(TOO_LARGE);
			sections.push(section);
		}
		if (!sections.length) throw badRequest("No readable text was found. Choose an EPUB with selectable text.");
		return { title, author, text: sections.join("\n\n") };
	} catch (error) {
		if (error instanceof ApiFault) throw error;
		throw badRequest(INVALID);
	} finally {
		await zip.close();
	}
}
