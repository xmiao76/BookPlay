/** EPUBs can contain illustrations. Only their extracted text goes into storage. */
export const MAX_TEXT_BYTES = 8 * 1024 * 1024;
export const MAX_EPUB_BYTES = 16 * 1024 * 1024;

export function isEpub(file: File): boolean {
	return /\.epub$/i.test(file.name) || file.type === "application/epub+zip";
}

export function bookFileProblem(file: File): string | null {
	if (!file.size) return "That file is empty. Choose a book with text.";
	if (isEpub(file)) return file.size > MAX_EPUB_BYTES ? "That EPUB is larger than 16 MB." : null;
	if (!/\.(txt|text|md)$/i.test(file.name) && file.type !== "text/plain") {
		return "Choose a plain-text (.txt) or EPUB (.epub) file.";
	}
	return file.size > MAX_TEXT_BYTES ? "That text file is larger than 8 MB." : null;
}
