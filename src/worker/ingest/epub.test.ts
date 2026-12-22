import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js/lib/zip-core-custom.js";
import { describe, expect, it } from "vitest";
import { bookFileProblem, isEpub, MAX_EPUB_BYTES, MAX_TEXT_BYTES } from "../../shared/bookUpload";
import { extractEpub } from "./epub";
import { normalizeBook } from "./normalize";
import { splitIntoParts } from "./split";

async function archive(files: Record<string, string>) {
	const zip = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
	for (const [path, content] of Object.entries(files)) {
		await zip.add(path, new TextReader(content), { level: path === "mimetype" ? 0 : 6 });
	}
	return zip.close();
}

const container = '<container><rootfiles><rootfile full-path="OPS/Book/package.opf"/></rootfiles></container>';
const chapter = (body: string) => `<html><head><title>Not the title</title></head><body>${body}</body></html>`;
const opf = `<opf:package xmlns:opf="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">
	<opf:metadata>
		<dc:title> The Wind &amp; the Sea </dc:title><dc:title>Subtitle</dc:title>
		<dc:creator>A. Writer</dc:creator><dc:creator>B. Author</dc:creator>
	</opf:metadata>
	<opf:manifest>
		<opf:item id="two" href="second.xhtml" media-type="application/xhtml+xml"/>
		<opf:item id="one" href="../Text/part%201.xhtml#start" media-type="application/xhtml+xml"/>
		<opf:item id="toc" href="contents.xhtml" media-type="application/xhtml+xml" properties="nav"/>
		<opf:item id="appendix" href="extra.xhtml" media-type="application/xhtml+xml"/>
	</opf:manifest>
	<opf:spine>
		<opf:itemref idref="toc"/><opf:itemref idref="one"/>
		<opf:itemref idref="appendix" linear="no"/><opf:itemref idref="two"/>
	</opf:spine>
</opf:package>`;
const files = {
	mimetype: "application/epub+zip",
	"META-INF/container.xml": container,
	"OPS/Book/package.opf": opf,
	"OPS/Book/second.xhtml": chapter("<h2>Chapter II</h2><p>At last, the <i>shore</i>!</p>"),
	"OPS/Book/contents.xhtml": chapter("<nav>Contents</nav>"),
	"OPS/Book/extra.xhtml": chapter("<p>Extra</p>"),
	"OPS/Text/part 1.xhtml": chapter(`
		<script>alert(1)</script><style>.p{color:red}</style><nav><p>Index</p></nav>
		<h1>Chapter I</h1><p>The <em>wind</em>&nbsp;&amp; waves. <span hidden>Aside</span></p>
		<p>On the <b>high</b> seas!<br/>夜深了。</p><span epub:type="pagebreak">34</span>
		<p aria-hidden="true">Hidden text</p><span style="display: none">Secret</span><svg><text>Art</text></svg>`),
};

describe("EPUB upload", () => {
	it("recognizes the extension or MIME type and checks the correct size limit", () => {
		for (const file of [new File(["x"], "story.EPUB"), new File(["x"], "book", { type: "application/epub+zip" })]) {
			expect(isEpub(file)).toBe(true);
			expect(bookFileProblem(file)).toBeNull();
		}
		expect(bookFileProblem(new File(["abc"], "story.txt"))).toBeNull();
		expect(bookFileProblem(new File([], "empty.epub"))).toMatch(/empty/);
		expect(bookFileProblem(new File(["abc"], "story.pdf"))).toMatch(/\.epub/);
		expect(bookFileProblem({ name: "book.epub", size: MAX_EPUB_BYTES + 1 } as File)).toMatch(/16 MB/);
		expect(bookFileProblem({ name: "book.txt", size: MAX_TEXT_BYTES + 1 } as File)).toMatch(/8 MB/);
	});

	it("follows the spine, keeps prose and breaks, and feeds the existing book splitter", async () => {
		const book = await extractEpub(await archive(files));
		expect(book.title).toBe("The Wind & the Sea");
		expect(book.author).toBe("A. Writer, B. Author");
		expect(book.text).toBe("Chapter I\n\nThe wind & waves.\n\nOn the high seas!\n夜深了。\n\nChapter II\n\nAt last, the shore!");
		const parts = splitIntoParts(normalizeBook(book.text).paragraphs);
		expect(parts[0].title).toBe("Chapter I … Chapter II");
		expect(parts[0].text).toContain("At last, the shore!");
	});

	it("skips EPUB 2 guide pages and allows obfuscated fonts without reading them", async () => {
		const book = await extractEpub(await archive({
			...files,
			"META-INF/encryption.xml": '<encryption><enc:CipherReference URI="OPS/font.otf"/></encryption>',
			"OPS/Book/contents.xhtml": chapter("<p>List of chapters</p>"),
			"OPS/Book/package.opf": opf.replace('properties="nav"', "").replace("</opf:package>",
				'<guide><reference type="toc" href="contents.xhtml"/></guide></opf:package>'),
		}));
		expect(book.text).toMatch(/^Chapter I/);
	});

	it("keeps prose in a single-document book that also includes the navigation", async () => {
		const book = await extractEpub(await archive({
			...files,
			"OPS/Book/package.opf": opf.replace(/<opf:spine>[\s\S]*?<\/opf:spine>/,
				'<opf:spine><opf:itemref idref="toc"/></opf:spine>'),
			"OPS/Book/contents.xhtml": chapter("<nav>Go to chapter</nav><section><p>The fog lifted.</p></section>"),
		}));
		expect(book.text).toBe("The fog lifted.");
	});

	it("rejects invalid archives, missing chapters, and encrypted text", async () => {
		await expect(extractEpub(new Blob(["plain text"]))).rejects.toMatchObject({ status: 400 });
		await expect(extractEpub(await archive({ "notes.txt": "This is a ZIP" }))).rejects.toMatchObject({ status: 400 });
		await expect(extractEpub(await archive({
			...files, "OPS/Book/package.opf": opf.replace("second.xhtml", "absent.xhtml"),
		}))).rejects.toThrow(/chapter is missing/);
		await expect(extractEpub(await archive({
			...files, "META-INF/encryption.xml": '<encryption><enc:CipherReference URI="OPS/Text/part%201.xhtml"/></encryption>',
		}))).rejects.toThrow(/encrypted/);
	});

	it.each(["https://example.org/book.xhtml", "../../../outside.xhtml", "%ZZ.xhtml"])("rejects an invalid resource path %s", async (path) => {
		const file = await archive({ ...files, "OPS/Book/package.opf": opf.replace("second.xhtml", path) });
		await expect(extractEpub(file)).rejects.toMatchObject({ status: 400 });
	});

	it("rejects image-only books and bounds decompression of XML indexes", async () => {
		await expect(extractEpub(await archive({
			...files, "OPS/Text/part 1.xhtml": chapter('<img src="p1.png"/>'), "OPS/Book/second.xhtml": chapter(""),
		}))).rejects.toThrow(/No readable text/);
		await expect(extractEpub(await archive({
			...files, "META-INF/container.xml": container + " ".repeat(1024 * 1024),
		}))).rejects.toThrow(/too much text or markup/);
	});
});
