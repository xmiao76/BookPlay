/**
 * Turns an SVG drawing written by a language model into one that is safe to
 * store and serve.
 *
 * Nothing from the input is passed through. The drawing is read into a small
 * tree of allowed elements and attributes, each value is checked against a
 * strict pattern, and a fresh document is written from that tree. Scripts,
 * styles, text, images, links, filters, animation and anything unrecognised
 * simply have no way into the output.
 *
 * The result is shown through <img>, where the browser parses it as XML: one
 * malformed tag would blank the picture. So the writer always emits well-formed
 * XML: correct element-name case, quoted and escaped attributes, every element
 * closed.
 */

export type SanitizedSvg = { ok: true; svg: string; shapes: number } | { ok: false; reason: string };

const MAX_INPUT_CHARS = 400_000;
const MAX_OUTPUT_CHARS = 200_000;
const MAX_ELEMENTS = 1500;
const MAX_DEPTH = 24;
const MAX_PATH_CHARS = 30_000;
const MAX_VALUE_CHARS = 300;
/** Fewer painted shapes than this is an empty or broken drawing. */
const MIN_SHAPES = 5;

const DEFAULT_VIEW_BOX = "0 0 600 900";

/** Allowed elements, keyed in lower case, with the spelling XML requires. */
const ELEMENTS = new Map(
	["svg", "g", "defs", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "linearGradient", "radialGradient", "stop", "clipPath"].map(
		(name) => [name.toLowerCase(), name] as const,
	),
);
const SHAPES = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);
/** Elements that never have children; treating them as empty stops an unclosed one swallowing its siblings. */
const EMPTY = new Set([...SHAPES, "stop"]);
/** Shapes inside these are definitions, not paint. */
const DEFINITIONS = new Set(["defs", "clipPath", "linearGradient", "radialGradient"]);
const GRADIENTS = new Set(["linearGradient", "radialGradient"]);

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i;
const NUMBER_LIST = /^[\d\s,.eE+-]+$/;
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz\d\s,.eE+-]+$/;
const TRANSFORM = /^(?:\s*(?:matrix|translate|scale|rotate|skewX|skewY)\s*\([\d\s,.eE+-]*\)\s*,?)+\s*$/;
const HEX_COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION_COLOUR = /^(?:rgb|rgba|hsl|hsla)\([\d\s,.%/a-z+-]*\)$/i;
/** Named colours, plus none, transparent, currentColor and inherit. */
const KEYWORD = /^[a-z]{3,24}$/i;
const ID = /^[A-Za-z_][\w.-]{0,63}$/;
const URL_REFERENCE = /^url\(\s*["']?#([A-Za-z_][\w.-]{0,63})["']?\s*\)$/;
const FRAGMENT = /^#([A-Za-z_][\w.-]{0,63})$/;

type Check = (value: string) => string | null;

const matches =
	(pattern: RegExp, max = MAX_VALUE_CHARS): Check =>
	(value) =>
		value.length <= max && pattern.test(value) ? value : null;
const oneOf =
	(...allowed: string[]): Check =>
	(value) =>
		allowed.includes(value) ? value : null;

const colour: Check = (value) => (HEX_COLOUR.test(value) || FUNCTION_COLOUR.test(value) || KEYWORD.test(value) ? value : null);
/** A colour, or a reference to a gradient in this drawing. */
const paint: Check = (value) => {
	const reference = URL_REFERENCE.exec(value);
	return reference ? `url(#${reference[1]})` : colour(value);
};
const reference: Check = (value) => {
	const found = URL_REFERENCE.exec(value);
	return found ? `url(#${found[1]})` : null;
};
const number = matches(NUMBER);

/** Presentation properties: allowed as attributes and inside a `style` attribute. */
const PRESENTATION: Record<string, Check> = {
	fill: paint,
	stroke: paint,
	"stop-color": colour,
	opacity: number,
	"fill-opacity": number,
	"stroke-opacity": number,
	"stop-opacity": number,
	"stroke-width": number,
	"stroke-miterlimit": number,
	"stroke-dashoffset": number,
	"stroke-dasharray": (value) => (value === "none" || NUMBER_LIST.test(value) ? value : null),
	"stroke-linecap": oneOf("butt", "round", "square"),
	"stroke-linejoin": oneOf("miter", "round", "bevel"),
	"fill-rule": oneOf("nonzero", "evenodd"),
	"clip-rule": oneOf("nonzero", "evenodd"),
	"clip-path": reference,
};

/** Every attribute that can appear in the output, keyed in lower case. */
const ATTRIBUTES = new Map<string, { name: string; check: Check }>([
	...Object.entries(PRESENTATION).map(([name, check]) => [name, { name, check }] as const),
	...["x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "width", "height", "offset"].map(
		(name) => [name, { name, check: number }] as const,
	),
	["id", { name: "id", check: matches(ID) }],
	["d", { name: "d", check: matches(PATH_DATA, MAX_PATH_CHARS) }],
	["points", { name: "points", check: matches(NUMBER_LIST, MAX_PATH_CHARS) }],
	["transform", { name: "transform", check: matches(TRANSFORM) }],
	["gradienttransform", { name: "gradientTransform", check: matches(TRANSFORM) }],
	["gradientunits", { name: "gradientUnits", check: oneOf("userSpaceOnUse", "objectBoundingBox") }],
	["clippathunits", { name: "clipPathUnits", check: oneOf("userSpaceOnUse", "objectBoundingBox") }],
	["spreadmethod", { name: "spreadMethod", check: oneOf("pad", "reflect", "repeat") }],
]);

interface Tag {
	kind: "open" | "close";
	name: string;
	attributes: [name: string, value: string][];
	selfClosing: boolean;
}

interface Node {
	name: string;
	attributes: Map<string, string>;
	children: Node[];
}

const isSpace = (char: string | undefined): boolean => char === " " || char === "\n" || char === "\t" || char === "\r" || char === "\f";

/**
 * Reads tags out of markup, skipping everything that is not a tag: text,
 * comments, CDATA sections, processing instructions and a DOCTYPE (with its
 * internal subset, where entity tricks live). Stops quietly at a cut-off tag.
 */
function* readTags(source: string): Generator<Tag> {
	const end = source.length;
	let at = 0;
	while (at < end) {
		const open = source.indexOf("<", at);
		if (open === -1) return;

		const skipPast = (terminator: string, from: number): boolean => {
			const found = source.indexOf(terminator, from);
			if (found === -1) return false;
			at = found + terminator.length;
			return true;
		};
		if (source.startsWith("<!--", open)) {
			if (!skipPast("-->", open + 4)) return;
			continue;
		}
		if (source.startsWith("<![CDATA[", open)) {
			if (!skipPast("]]>", open + 9)) return;
			continue;
		}
		if (source.startsWith("<?", open)) {
			if (!skipPast("?>", open + 2)) return;
			continue;
		}
		if (source.startsWith("<!", open)) {
			const close = source.indexOf(">", open);
			if (close === -1) return;
			const subset = source.indexOf("[", open);
			if (subset !== -1 && subset < close) {
				if (!skipPast("]>", subset)) return;
			} else {
				at = close + 1;
			}
			continue;
		}

		let cursor = open + 1;
		const closing = source[cursor] === "/";
		if (closing) cursor += 1;
		const name = /^[A-Za-z][\w:.-]*/.exec(source.slice(cursor, cursor + 64))?.[0];
		if (!name) {
			// A stray "<" in text.
			at = open + 1;
			continue;
		}
		cursor += name.length;

		const attributes: Tag["attributes"] = [];
		let selfClosing = false;
		for (;;) {
			while (isSpace(source[cursor])) cursor += 1;
			if (cursor >= end) return;
			if (source[cursor] === ">") {
				cursor += 1;
				break;
			}
			if (source[cursor] === "/") {
				selfClosing = true;
				cursor += 1;
				continue;
			}
			selfClosing = false;
			const attribute = /^[^\s=/>]+/.exec(source.slice(cursor, cursor + 128))?.[0];
			if (!attribute) {
				cursor += 1;
				continue;
			}
			cursor += attribute.length;
			while (isSpace(source[cursor])) cursor += 1;
			let value = "";
			if (source[cursor] === "=") {
				cursor += 1;
				while (isSpace(source[cursor])) cursor += 1;
				const quote = source[cursor];
				if (quote === '"' || quote === "'") {
					const closeQuote = source.indexOf(quote, cursor + 1);
					if (closeQuote === -1) return;
					value = source.slice(cursor + 1, closeQuote);
					cursor = closeQuote + 1;
				} else {
					value = /^[^\s>]*/.exec(source.slice(cursor, cursor + MAX_VALUE_CHARS))?.[0] ?? "";
					cursor += value.length;
				}
			}
			attributes.push([attribute, value]);
		}
		yield { kind: closing ? "close" : "open", name, attributes, selfClosing };
		at = cursor;
	}
}

/** `style="fill: #fff; stroke: red"` as checked presentation properties. */
function readStyle(style: string): [name: string, value: string][] {
	const found: [string, string][] = [];
	for (const declaration of style.split(";")) {
		const colon = declaration.indexOf(":");
		if (colon === -1) continue;
		const property = declaration.slice(0, colon).trim().toLowerCase();
		const check = PRESENTATION[property];
		const value = check?.(declaration.slice(colon + 1).replace(/!important/i, "").trim());
		if (value) found.push([property, value]);
	}
	return found;
}

function readAttributes(element: string, raw: Tag["attributes"]): Map<string, string> {
	const kept = new Map<string, string>();
	let style: string | null = null;
	for (const [rawName, rawValue] of raw) {
		const lower = rawName.toLowerCase();
		const value = rawValue.trim();
		if (lower === "style") {
			style = value;
			continue;
		}
		// Gradients may inherit from another gradient in the same drawing; nothing else may link.
		if (lower === "href" || lower === "xlink:href") {
			const fragment = FRAGMENT.exec(value);
			if (fragment && GRADIENTS.has(element) && !kept.has("href")) kept.set("href", `#${fragment[1]}`);
			continue;
		}
		const known = ATTRIBUTES.get(lower);
		if (!known || kept.has(known.name)) continue;
		const checked = known.check(value);
		if (checked !== null) kept.set(known.name, checked);
	}
	// In a browser a style declaration beats the attribute of the same name.
	if (style !== null) for (const [name, value] of readStyle(style)) kept.set(name, value);
	return kept;
}

function readViewBox(raw: Tag["attributes"]): string {
	const find = (name: string) => raw.find(([attribute]) => attribute.toLowerCase() === name)?.[1].trim();
	const sane = (value: number) => Number.isFinite(value) && Math.abs(value) <= 100_000;

	const box = (find("viewbox") ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
	if (box.length === 4 && box.every(sane) && box[2] > 0 && box[3] > 0) return box.join(" ");

	const width = Number.parseFloat(find("width") ?? "");
	const height = Number.parseFloat(find("height") ?? "");
	if (sane(width) && sane(height) && width > 0 && height > 0 && !/%/.test(`${find("width")}${find("height")}`)) return `0 0 ${width} ${height}`;
	return DEFAULT_VIEW_BOX;
}

const escapeAttribute = (value: string): string =>
	value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Attributes that point at another element; kept only when the target survived. */
function referencedId(name: string, value: string): string | null {
	if (name === "href") return value.slice(1);
	return URL_REFERENCE.exec(value)?.[1] ?? null;
}

function write(node: Node, ids: Set<string>, out: string[]): void {
	out.push(`<${node.name}`);
	for (const [name, value] of node.attributes) {
		const target = referencedId(name, value);
		if (target !== null && !ids.has(target)) continue;
		out.push(` ${name}="${escapeAttribute(value)}"`);
	}
	if (node.children.length === 0) {
		out.push("/>");
		return;
	}
	out.push(">");
	for (const child of node.children) write(child, ids, out);
	out.push(`</${node.name}>`);
}

/**
 * Finds the drawing in a model's reply (which may wrap it in a code fence or a
 * sentence) and returns a sanitized copy, or the reason it cannot be used.
 */
export function sanitizeSvg(reply: string): SanitizedSvg {
	if (reply.length > MAX_INPUT_CHARS) return { ok: false, reason: "The drawing is too large." };
	const start = reply.search(/<svg[\s>/]/i);
	if (start === -1) return { ok: false, reason: "The reply contains no <svg> drawing." };
	const finish = reply.toLowerCase().lastIndexOf("</svg>");
	if (finish < start) return { ok: false, reason: "The drawing was cut off before its closing </svg>." };
	const source = reply.slice(start, finish + "</svg>".length);

	let root: Node | null = null;
	let viewBox = DEFAULT_VIEW_BOX;
	/** Open elements, innermost last. */
	const stack: Node[] = [];
	/** Depth inside a subtree that is being dropped; 0 when not dropping. */
	let dropping = 0;
	let elements = 0;
	let shapes = 0;
	const ids = new Set<string>();

	for (const tag of readTags(source)) {
		if (dropping > 0) {
			if (tag.kind === "close") dropping -= 1;
			else if (!tag.selfClosing) dropping += 1;
			continue;
		}

		if (tag.kind === "close") {
			const name = ELEMENTS.get(tag.name.toLowerCase());
			// Close the nearest open element of that name, and anything left open inside it.
			const index = name ? stack.findLastIndex((node) => node.name === name) : -1;
			if (index === -1) continue;
			stack.length = index;
			if (stack.length === 0) break;
			continue;
		}

		const name = ELEMENTS.get(tag.name.toLowerCase());
		if (!root) {
			if (name !== "svg") continue;
			viewBox = readViewBox(tag.attributes);
			root = { name: "svg", attributes: new Map(), children: [] };
			if (tag.selfClosing) break;
			stack.push(root);
			continue;
		}

		// Unknown elements, a nested <svg>, and anything too deep are dropped whole.
		if (!name || name === "svg" || stack.length >= MAX_DEPTH) {
			if (!tag.selfClosing) dropping = 1;
			continue;
		}

		elements += 1;
		if (elements > MAX_ELEMENTS) return { ok: false, reason: "The drawing has too many elements." };

		const node: Node = { name, attributes: readAttributes(name, tag.attributes), children: [] };
		stack[stack.length - 1].children.push(node);
		const id = node.attributes.get("id");
		if (id) ids.add(id);
		if (SHAPES.has(name) && !stack.some((open) => DEFINITIONS.has(open.name))) shapes += 1;
		if (!tag.selfClosing && !EMPTY.has(name)) stack.push(node);
	}

	if (!root) return { ok: false, reason: "The reply contains no <svg> drawing." };
	if (shapes < MIN_SHAPES) return { ok: false, reason: `The drawing has only ${shapes} shapes.` };

	const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" preserveAspectRatio="xMidYMid slice">`];
	for (const child of root.children) write(child, ids, out);
	out.push("</svg>");
	const svg = out.join("");
	if (svg.length > MAX_OUTPUT_CHARS) return { ok: false, reason: "The drawing is too large." };
	return { ok: true, svg, shapes };
}
