import { access } from "./access";
import { chats } from "./chats";
import { common } from "./common";
import { workspace } from "./workspace";

/** English interface strings keyed by their Russian source text. */
export const en: Record<string, string> = {
	...common,
	...chats,
	...workspace,
	...access,
};
