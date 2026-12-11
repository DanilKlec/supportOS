// Share the existing Vercel function. Each handler still checks its own permissions.
import bonusCatalog from "../../server/bonus-catalog/index.js";
import projects from "../../server/projects/index.js";

export default function handler(req, res) {
 const url = new URL(req.url ?? "/", "http://localhost");
 if (url.pathname === "/api/bonus-catalog" || url.searchParams.get("surface") === "bonus-catalog" || req.query?.surface === "bonus-catalog") {
  return bonusCatalog(req, res);
 }
 return projects(req, res);
}
