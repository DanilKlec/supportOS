import { access } from "./access";
import { admin } from "./admin";
import { chats } from "./chats";
import { common } from "./common";
import { mail } from "./mail";
import { server } from "./server";
import { workspace } from "./workspace";

export const en = {
	...server,
	...common,
	...admin,
	...chats,
	...mail,
	...workspace,
	...access,
};
