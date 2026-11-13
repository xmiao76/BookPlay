import type { ContentfulStatusCode } from "hono/utils/http-status";

/** An error that should reach the client as `{ error }` with the given status. */
export class ApiFault extends Error {
	constructor(
		readonly status: ContentfulStatusCode,
		message: string,
	) {
		super(message);
		this.name = "ApiFault";
	}
}

export const badRequest = (message: string) => new ApiFault(400, message);
export const notFound = (message = "Not found.") => new ApiFault(404, message);
export const forbidden = (message = "You are not allowed to do that.") => new ApiFault(403, message);
export const conflict = (message: string) => new ApiFault(409, message);

/** Reads a JSON body, turning malformed input into a 400 instead of a 500. */
export async function readJson<T>(request: Request): Promise<T> {
	try {
		return (await request.json()) as T;
	} catch {
		throw badRequest("The request body must be JSON.");
	}
}
