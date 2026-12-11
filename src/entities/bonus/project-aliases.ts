export const B2C_BONUS_PROJECTS = [
	"stelario",
	"winlegends",
	"smokace",
	"windetta",
	"hexabet",
	"betflare",
	"megarich",
	"casabet",
	"rioace",
	"lollyspins",
	"corsaza",
	"spinmills",
	"velwins",
	"crixcasino",
	"spinko",
	"dionyx",
	"kairosbet",
	"nikaspin",
	"spartibet",
	"olymposwin",
	"spinfyre",
	"vibespins",
	"winserra",
	"casikora",
	"spintado",
	"rollizor",
	"betnaro",
	"7oasis",
	"winbandits",
	"spintitans",
];

export { BONUS_PROJECT_ALIASES } from "../../../shared/bonus-project-aliases.js";

export const KNOWN_SHORT_PROJECT_KEYS = new Set(["rl", "jb", "cj", "cb"]);

export const SHORT_PROJECT_CURRENCY_TABLE_NAME = "Currency RL,CJ,JB,CB";

export const PROJECT_CURRENCY_TABLE_OVERRIDES: Record<string, string> = {
	// short aliases
	rl: SHORT_PROJECT_CURRENCY_TABLE_NAME,
	jb: SHORT_PROJECT_CURRENCY_TABLE_NAME,
	cj: SHORT_PROJECT_CURRENCY_TABLE_NAME,
	cb: SHORT_PROJECT_CURRENCY_TABLE_NAME,

	// exact project names
	rollino: SHORT_PROJECT_CURRENCY_TABLE_NAME,
	jettbet: SHORT_PROJECT_CURRENCY_TABLE_NAME,
	casinojoy: SHORT_PROJECT_CURRENCY_TABLE_NAME,
	casperbets: SHORT_PROJECT_CURRENCY_TABLE_NAME,
};
