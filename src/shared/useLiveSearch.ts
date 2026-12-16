import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Search field that applies itself while the person types.
 *
 * `draft` is what is in the input, `search` is the trimmed text that the list
 * is filtered by. Typing applies the text after a short pause; clearing the
 * field, Enter (`flush`) and `set` apply it at once. `onApply` runs only when
 * the applied text really changes, for example to go back to the first page.
 */
export function useLiveSearch({
	delay = 300,
	initial = "",
	onApply,
}: {
	delay?: number;
	initial?: string;
	onApply?: (search: string) => void;
} = {}) {
	const [draft, setDraftState] = useState(initial);
	const [search, setSearch] = useState(initial.trim());
	const draftRef = useRef(initial);
	const applied = useRef(initial.trim());
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const callback = useRef(onApply);
	callback.current = onApply;

	const commit = useCallback((value: string) => {
		clearTimeout(timer.current);
		const next = value.trim();
		if (next === applied.current) return;
		applied.current = next;
		setSearch(next);
		callback.current?.(next);
	}, []);

	const setDraft = useCallback(
		(value: string) => {
			draftRef.current = value;
			setDraftState(value);
			clearTimeout(timer.current);
			if (!value.trim()) commit(value);
			else timer.current = setTimeout(() => commit(value), delay);
		},
		[commit, delay],
	);

	/** Puts text in the field and applies it at once, e.g. to clear it. */
	const set = useCallback(
		(value: string) => {
			draftRef.current = value;
			setDraftState(value);
			commit(value);
		},
		[commit],
	);

	/** Applies what is typed now, without waiting for the pause. */
	const flush = useCallback(() => commit(draftRef.current), [commit]);

	useEffect(() => () => clearTimeout(timer.current), []);

	return { draft, setDraft, search, set, flush };
}
