import { admin } from "./admin";
import { chats } from "./chats";
import { common } from "./common";
import { mail } from "./mail";
import { workspace } from "./workspace";

/** English interface strings keyed by their Russian source text. */
export const en: Record<string, string> = {
	...common,
	...admin,
	...chats,
	...mail,
	...workspace,
};
