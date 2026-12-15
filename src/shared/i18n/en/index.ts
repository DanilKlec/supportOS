import { access } from "./access";
import { admin } from "./admin";
import { auth } from "./auth";
import { chats } from "./chats";
import { common } from "./common";
import { mail } from "./mail";
import { mailCases } from "./mailCases";
import { productivity } from "./productivity";
import { profile } from "./profile";
import { server } from "./server";
import { workspace } from "./workspace";
import { zammad } from "./zammad";

export const en = {
	...server,
	...common,
	...admin,
	...chats,
	...mail,
	...mailCases,
	...workspace,
	...access,
	...auth,
	...profile,
	...zammad,
	...productivity,
};
