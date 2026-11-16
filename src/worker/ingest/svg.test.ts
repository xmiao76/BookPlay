import { describe, expect, it } from "vitest";
import { sanitizeSvg } from "./svg";

/** Five plain shapes, so a drawing passes the "is anything there" gate. */
const FILLER = '<rect width="600" height="900" fill="#123"/><circle cx="1" cy="1" r="1"/><circle cx="2" cy="2" r="1"/><circle cx="3" cy="3" r="1"/><circle cx="4" cy="4" r="1"/>';
const drawing = (inner: string, root = 'viewBox="0 0 600 900"') => `<svg xmlns="http://www.w3.org/2000/svg" ${root}>${FILLER}${inner}</svg>`;

const clean = (reply: string): string => {
	const result = sanitizeSvg(reply);
	if (!result.ok) throw new Error(`expected a usable drawing, got: ${result.reason}`);
	return result.svg;
};
const reason = (reply: string): string => {
	const result = sanitizeSvg(reply);
	if (result.ok) throw new Error("expected the drawing to be refused");
	return result.reason;
};

/** A browser shows the cover through <img>, which parses it as XML: every tag must balance. */
function isWellFormed(svg: string): boolean {
	const open: string[] = [];
	const tags = svg.match(/<[^>]*>/g) ?? [];
	if (svg.replace(/<[^>]*>/g, "") !== "") return false;
	for (const tag of tags) {
		const parsed = /^<(\/?)([A-Za-z]+)((?:\s[A-Za-z][A-Za-z0-9-]*="[^"<&]*(?:&(?:amp|lt|gt|quot);[^"<&]*)*")*)(\/?)>$/.exec(tag);
		if (!parsed) return false;
		const [, closing, name, , selfClosing] = parsed;
		if (closing) {
			if (open.pop() !== name) return false;
		} else if (!selfClosing) {
			open.push(name);
		}
	}
	return open.length === 0;
}

describe("sanitizeSvg", () => {
	it("finds the drawing inside a chatty, fenced reply", () => {
		const svg = clean(`Here is your cover:\n\n\`\`\`svg\n${drawing('<path d="M0 0 L10 10 Z" fill="#fff"/>')}\n\`\`\`\nI hope you like it!`);
		expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900" preserveAspectRatio="xMidYMid slice">')).toBe(true);
		expect(svg.endsWith("</svg>")).toBe(true);
		expect(svg).toContain('<path d="M0 0 L10 10 Z" fill="#fff"/>');
		expect(isWellFormed(svg)).toBe(true);
	});

	it("drops anything that could run, load or link", () => {
		const svg = clean(
			drawing(
				[
					'<script>alert(1)</script>',
					'<script href="https://evil.example/x.js"/>',
					'<style>@import url(https://evil.example/x.css); rect{fill:red}</style>',
					'<foreignObject><iframe src="https://evil.example"></iframe></foreignObject>',
					'<image href="https://evil.example/pixel.png" width="1" height="1"/>',
					'<a href="javascript:alert(1)"><rect width="5" height="5"/></a>',
					'<use href="https://evil.example/sprite.svg#x"/>',
					'<text x="10" y="10">HACKED</text>',
					'<animate attributeName="href" to="javascript:alert(1)"/>',
					'<set attributeName="onload" to="alert(1)"/>',
					'<svg onload="alert(1)"><rect width="1" height="1"/></svg>',
					'<filter id="f"><feImage href="https://evil.example/a.png"/></filter>',
					'<rect id="kept" x="1" y="2" width="3" height="4" onclick="alert(1)" onload="alert(2)" class="c" data-x="1" filter="url(#f)" xmlns:xlink="http://www.w3.org/1999/xlink"/>',
				].join(""),
			),
		);
		for (const banned of ["script", "style", "foreignObject", "iframe", "image", "<a", "use", "text", "HACKED", "animate", "<set", "filter", "evil.example", "javascript", "alert", "onclick", "onload", "class", "data-x", "xlink"]) {
			expect(svg).not.toContain(banned);
		}
		expect(svg).toContain('<rect id="kept" x="1" y="2" width="3" height="4"/>');
		expect(svg.match(/<svg/g)).toHaveLength(1);
		expect(isWellFormed(svg)).toBe(true);
	});

	it("refuses unsafe values inside allowed attributes", () => {
		const svg = clean(
			drawing(
				[
					'<rect id="a" width="1" height="1" fill="url(https://evil.example/x.svg#p)"/>',
					'<rect id="b" width="1" height="1" fill="url(javascript:alert(1))"/>',
					'<rect id="c" width="1" height="1" fill="red;background:url(x)" stroke="expression(alert(1))"/>',
					'<rect id="d" width="1" height="1" transform="translate(1,2) rotate(45)" clip-path="url(https://evil.example/#c)"/>',
					'<rect id="e" width="1" height="1" transform="matrix(1 0 0 1 0 0);alert(1)"/>',
					'<path id="f" d="M0 0 L5 5&#x3C;script&#x3E;"/>',
					'<rect id="g" width="calc(100% - 1px)" height="1" fill="&#35;fff"/>',
					'<rect id="h&quot;x" width="1" height="1"/>',
				].join(""),
			),
		);
		expect(svg).toContain('<rect id="a" width="1" height="1"/>');
		expect(svg).toContain('<rect id="b" width="1" height="1"/>');
		expect(svg).toContain('<rect id="c" width="1" height="1"/>');
		expect(svg).toContain('<rect id="d" width="1" height="1" transform="translate(1,2) rotate(45)"/>');
		expect(svg).toContain('<rect id="e" width="1" height="1"/>');
		expect(svg).toContain('<path id="f"/>');
		expect(svg).toContain('<rect id="g" height="1"/>');
		expect(svg).toContain('<rect width="1" height="1"/>');
		expect(isWellFormed(svg)).toBe(true);
	});

	it("keeps colours written as a style attribute", () => {
		const svg = clean(drawing('<path d="M1 1 L2 2" fill="blue" style="fill: #FAE6B1; stroke:rgb(10, 20, 30) !important; stroke-width: 2.5; background: url(https://evil.example); font-family: x"/>'));
		expect(svg).toContain('<path d="M1 1 L2 2" fill="#FAE6B1" stroke="rgb(10, 20, 30)" stroke-width="2.5"/>');
	});

	it("writes element and attribute names in the case XML needs", () => {
		const svg = clean(
			drawing(
				'<DEFS><LINEARGRADIENT ID="sky" GRADIENTUNITS="userSpaceOnUse" X1="0" Y1="0" X2="0" Y2="900"><STOP OFFSET="0%" STOP-COLOR="#024"/><stop offset="1" stop-color="hsl(30 80% 60%)" stop-opacity=".5"/></LINEARGRADIENT><CLIPPATH id="c" clipPathUnits="userSpaceOnUse"><circle cx="5" cy="5" r="5"/></CLIPPATH></DEFS><RECT WIDTH="100%" HEIGHT="100%" FILL="url(#sky)" CLIP-PATH="url(#c)"/>',
				'VIEWBOX="0 0 300 450"',
			),
		);
		expect(svg).toContain('viewBox="0 0 300 450"');
		expect(svg).toContain(
			'<defs><linearGradient id="sky" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="900"><stop offset="0%" stop-color="#024"/><stop offset="1" stop-color="hsl(30 80% 60%)" stop-opacity=".5"/></linearGradient><clipPath id="c" clipPathUnits="userSpaceOnUse"><circle cx="5" cy="5" r="5"/></clipPath></defs>',
		);
		expect(svg).toContain('<rect width="100%" height="100%" fill="url(#sky)" clip-path="url(#c)"/>');
		expect(isWellFormed(svg)).toBe(true);
	});

	it("lets a gradient inherit from another in the same drawing, and nothing else link", () => {
		const svg = clean(
			drawing(
				'<defs><linearGradient id="a"><stop offset="0" stop-color="red"/></linearGradient><linearGradient id="b" xlink:href="#a"/><radialGradient id="c" href="https://evil.example/#a"/><radialGradient id="d" href="#missing"/></defs><rect width="1" height="1" href="#a"/>',
			),
		);
		expect(svg).toContain('<linearGradient id="b" href="#a"/>');
		expect(svg).toContain('<radialGradient id="c"/>');
		expect(svg).toContain('<radialGradient id="d"/>');
		expect(svg).toContain('<rect width="1" height="1"/>');
	});

	it("drops references to things that are not in the drawing", () => {
		const svg = clean(
			drawing('<defs><linearGradient id="real"/><filter id="blur"><feGaussianBlur stdDeviation="3"/></filter></defs><rect id="p" width="1" height="1" fill="url(#real)" stroke="url(#gone)" clip-path="url(#blur)"/>'),
		);
		expect(svg).toContain('<rect id="p" width="1" height="1" fill="url(#real)"/>');
	});

	it("ignores comments, CDATA, processing instructions and a DOCTYPE with entity tricks", () => {
		const hostile = `<?xml version="1.0"?>
<!DOCTYPE svg [ <!ENTITY a "aaaaaaaaaa"> <!ENTITY b "&a;&a;&a;&a;"> <!ENTITY x SYSTEM "file:///etc/passwd"> ]>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900">
  <!-- <script>alert(1)</script> --> ${FILLER}
  <![CDATA[ <script>alert(2)</script> ]]>
  <?php echo "<rect/>"; ?>
  <rect id="last" width="2" height="2" fill="&b;"/> &x; plain text 1 < 2
</svg>`;
		const svg = clean(hostile);
		expect(svg).not.toMatch(/script|alert|ENTITY|DOCTYPE|passwd|php|plain text|&b;|&x;/);
		expect(svg).toContain('<rect id="last" width="2" height="2"/>');
		expect(isWellFormed(svg)).toBe(true);
	});

	it("closes what the model left open and ignores stray closing tags", () => {
		const svg = clean(drawing('</g></path><g fill="none"><g opacity=".5"><path d="M0 0 H5"><circle cx="9" cy="9" r="1">'));
		expect(svg).toContain('<g fill="none"><g opacity=".5"><path d="M0 0 H5"/><circle cx="9" cy="9" r="1"/></g></g></svg>');
		expect(isWellFormed(svg)).toBe(true);
	});

	it("falls back to a sensible viewBox", () => {
		expect(clean(drawing("", 'width="300" height="450"'))).toContain('viewBox="0 0 300 450"');
		expect(clean(drawing("", 'viewBox="0,0,400,600"'))).toContain('viewBox="0 0 400 600"');
		expect(clean(drawing("", 'viewBox="0 0 0 900"'))).toContain('viewBox="0 0 600 900"');
		expect(clean(drawing("", 'viewBox="0 0 1e99 5" width="100%" height="100%"'))).toContain('viewBox="0 0 600 900"');
		expect(clean(drawing("", 'viewBox="x onload=alert(1)"'))).toContain('viewBox="0 0 600 900"');
	});

	it("refuses a reply with no usable drawing", () => {
		expect(reason("I'm sorry, I can't draw that.")).toContain("no <svg>");
		expect(reason(`<svg viewBox="0 0 600 900">${FILLER}<path d="M0 0`)).toContain("cut off");
		expect(reason('<svg viewBox="0 0 600 900"><rect width="1" height="1"/><text>Title</text></svg>')).toContain("only 1 shapes");
		expect(reason('<svg viewBox="0 0 600 900"><defs><clipPath id="c"><rect/><rect/><rect/><rect/><rect/><rect/></clipPath></defs></svg>')).toContain("only 0 shapes");
		expect(reason(`<svg>${"<rect/>".repeat(1501)}</svg>`)).toContain("too many elements");
		expect(reason(`<svg>${FILLER}<!-- ${"x".repeat(400_000)} --></svg>`)).toContain("too large");
		expect(sanitizeSvg("<svg/>").ok).toBe(false);
		expect(sanitizeSvg("").ok).toBe(false);
	});

	it("drops elements nested too deeply rather than failing", () => {
		const svg = clean(drawing(`${"<g>".repeat(40)}<rect id="deep" width="1" height="1"/>${"</g>".repeat(40)}<rect id="after" width="1" height="1"/>`));
		expect(svg).not.toContain("deep");
		expect(svg).toContain('<rect id="after" width="1" height="1"/>');
		expect(isWellFormed(svg)).toBe(true);
	});

	it("gives the same result when run on its own output", () => {
		const once = clean(
			drawing('<defs><radialGradient id="g" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#fed"/></radialGradient></defs><g transform="translate(10 20)"><ellipse cx="5" cy="5" rx="4" ry="2" style="fill:url(#g)"/></g><polygon points="0,0 10,0 5,8" fill="gold" stroke="black" stroke-linejoin="round"/>'),
		);
		expect(clean(once)).toBe(once);
	});
});
