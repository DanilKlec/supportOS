import { access } from "./access";
import { admin } from "./admin";
import { auth } from "./auth";
import { chats } from "./chats";
import { common } from "./common";
import { mail } from "./mail";
import { profile } from "./profile";
import { server } from "./server";
import { workspace } from "./workspace";
import { productivity } from "./productivity";
import { zammad } from "./zammad";

export const en = {
	...server,
	...common,
	...admin,
	...chats,
	...mail,
	...workspace,
	...access,
	...auth,
	...profile,
	...zammad,
	...productivity,
};
