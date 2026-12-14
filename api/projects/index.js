// Share the existing Vercel function. Each handler still checks its own access.
import bonusCatalog from "../../server/bonus-catalog/index.js";
import bonusSlack, { pollSlackBonus } from "../../server/bonus-catalog/slack.js";
import projects from "../../server/projects/index.js";

export default function handler(req, res) {
 const url = new URL(req.url ?? "/", "http://localhost");
 const surface = url.searchParams.get("surface") ?? req.query?.surface;
 if (url.pathname === "/api/slack/bonus" || surface === "bonus-slack") return bonusSlack(req, res);
 if (url.pathname === "/api/slack/bonus-poll" || surface === "bonus-slack-poll") return pollSlackBonus(req, res);
 if (url.pathname === "/api/bonus-catalog" || surface === "bonus-catalog") return bonusCatalog(req, res);
 return projects(req, res);
}
