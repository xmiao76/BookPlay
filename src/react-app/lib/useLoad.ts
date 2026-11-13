import { useCallback, useEffect, useRef, useState } from "react";
import { toApiError, type ApiRequestError } from "./api";

interface Slot<T> {
	key: string;
	data: T | null;
	error: ApiRequestError | null;
}

export interface Loaded<T> {
	data: T | null;
	error: ApiRequestError | null;
	/** Nothing has arrived yet for the current key. */
	loading: boolean;
	/** Throw away what we have and load again, showing the loading state. */
	reload: () => void;
	/** Fetch again quietly, keeping the current data on screen until it lands. */
	refresh: () => Promise<void>;
	/** Patch the loaded data after a local change (create, edit, delete). */
	mutate: (update: (current: T) => T) => void;
}

/**
 * Loads `loader()` whenever `key` changes and aborts the request if the key
 * changes or the component unmounts first. "Loading" is derived from whether
 * the stored result belongs to the current key, so a stale result is never shown.
 */
export function useLoad<T>(
	key: string,
	loader: (signal: AbortSignal) => Promise<T>,
): Loaded<T> {
	const [slot, setSlot] = useState<Slot<T> | null>(null);
	const [attempt, setAttempt] = useState(0);
	const slotKey = `${key}#${attempt}`;

	// The loader closes over the caller's props; keep the latest one without
	// making it a dependency (callers pass a fresh arrow each render).
	const loaderRef = useRef(loader);
	const keyRef = useRef(slotKey);
	useEffect(() => {
		loaderRef.current = loader;
		keyRef.current = slotKey;
	});

	useEffect(() => {
		const controller = new AbortController();
		loaderRef.current(controller.signal).then(
			(data) => {
				if (!controller.signal.aborted) setSlot({ key: slotKey, data, error: null });
			},
			(err: unknown) => {
				if (!controller.signal.aborted) {
					setSlot({ key: slotKey, data: null, error: toApiError(err) });
				}
			},
		);
		return () => controller.abort();
	}, [slotKey]);

	const reload = useCallback(() => setAttempt((n) => n + 1), []);

	const refresh = useCallback(async () => {
		const forKey = keyRef.current;
		try {
			const data = await loaderRef.current(new AbortController().signal);
			if (keyRef.current === forKey) setSlot({ key: forKey, data, error: null });
		} catch {
			// A failed background refresh keeps whatever is on screen.
		}
	}, []);

	const mutate = useCallback((update: (current: T) => T) => {
		setSlot((current) =>
			current && current.data !== null ? { ...current, data: update(current.data) } : current,
		);
	}, []);

	const current = slot && slot.key === slotKey ? slot : null;
	return {
		data: current?.data ?? null,
		error: current?.error ?? null,
		loading: current === null,
		reload,
		refresh,
		mutate,
	};
}
