import {
	createContext,
	type Dispatch,
	type ReactNode,
	type SetStateAction,
	useCallback,
	useContext,
	useState,
	useSyncExternalStore,
} from "react";

function draftStore() {
	const values = new Map<string, unknown>();
	const listeners = new Set<() => void>();
	let revision = 0;
	return {
		values,
		revision: () => revision,
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		update: (key: string, value: unknown, present: boolean) => {
			if (!present && !values.has(key)) return;
			if (present && Object.is(values.get(key), value)) return;
			if (present) values.set(key, value);
			else values.delete(key);
			revision++;
			for (const listener of listeners) listener();
		},
	};
}

type DraftStore = ReturnType<typeof draftStore>;
const TicketDrafts = createContext<DraftStore | null>(null);
const emptySubscribe = () => () => {};
const initialRevision = () => 0;

/** Local to the authenticated tickets screen. Never writes message text to browser storage. */
export function TicketDraftProvider({ children }: { children: ReactNode }) {
	const [store] = useState(draftStore);
	return (
		<TicketDrafts.Provider value={store}>{children}</TicketDrafts.Provider>
	);
}

export function useHasTicketDraft() {
	const cache = useContext(TicketDrafts);
	useSyncExternalStore(
		cache?.subscribe ?? emptySubscribe,
		cache?.revision ?? initialRevision,
	);
	return (ticketId: string) =>
		Boolean(
			cache &&
				[...cache.values.keys()].some(
					(key) => key.startsWith(`${ticketId}|`) && !key.endsWith("|sending"),
				),
		);
}

function readValue<T>(cache: DraftStore, key: string, initial: T) {
	return cache.values.has(key) ? (cache.values.get(key) as T) : initial;
}

export function useTicketDraftValue<T>(
	key: string | undefined,
	initial: T,
	present: (value: T) => boolean,
): [T, Dispatch<SetStateAction<T>>] {
	const cache = useContext(TicketDrafts);
	const [local, setLocal] = useState(initial);
	const snapshot = useCallback(
		() => (key && cache ? readValue(cache, key, initial) : local),
		[cache, initial, key, local],
	);
	const value = useSyncExternalStore(
		key && cache ? cache.subscribe : emptySubscribe,
		snapshot,
	);
	const setValue = useCallback<Dispatch<SetStateAction<T>>>(
		(updater) => {
			if (!key || !cache) {
				setLocal(updater);
				return;
			}
			const current = readValue(cache, key, initial);
			const next =
				typeof updater === "function"
					? (updater as (prev: T) => T)(current)
					: updater;
			cache.update(key, next, present(next));
		},
		[cache, initial, key, present],
	);
	return [value, setValue];
}

export function useTicketSendLock(id?: string) {
	const cache = useContext(TicketDrafts);
	const key = id ? `${id}|sending` : undefined;
	const [pending, setPending] = useTicketDraftValue<boolean>(
		key,
		false,
		Boolean,
	);
	return {
		pending,
		begin: () => {
			if (cache && key && cache.values.get(key)) return false;
			setPending(true);
			return true;
		},
		end: () => setPending(false),
	};
}
