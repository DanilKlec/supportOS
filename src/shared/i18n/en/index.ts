import { access } from "./access";
import { common } from "./common";

/** English interface strings keyed by their Russian source text. */
export const en: Record<string, string> = {
	...common,
	...access,
};
