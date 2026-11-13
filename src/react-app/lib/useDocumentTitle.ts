import { useEffect } from "react";
import { APP_NAME } from "./format";

/** Sets the tab title to "<title> · BookPlay", or just the app name. */
export function useDocumentTitle(title: string | null | undefined): void {
	useEffect(() => {
		document.title = title ? `${title} · ${APP_NAME}` : APP_NAME;
	}, [title]);
}
