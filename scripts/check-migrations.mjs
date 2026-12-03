// Compares supabase/migrations with the migration history of the live project.
//
//   SUPABASE_ACCESS_TOKEN=... node scripts/check-migrations.mjs
//
// Read-only: it runs one SELECT through the Supabase Management API.
// Fails when the project has a migration the repository lacks, or when a
// migration's SQL differs from what was applied (comments and whitespace are
// ignored). Repository migrations not yet applied are listed but allowed,
// because a pull request adds its migration before it is applied.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

const projectRef = process.env.SUPABASE_PROJECT_REF || "exijfprfwmyplggayrpt";
const token = process.env.SUPABASE_ACCESS_TOKEN;
const directory = new URL("../supabase/migrations/", import.meta.url);

// Keep in step with the SQL below: drop -- comments, whitespace and semicolons.
const fingerprint = (sql) =>
	createHash("md5")
		.update(sql.replace(/--[^\n]*/g, "").replace(/[\s;]/g, ""))
		.digest("hex");

if (!token) {
	console.log("SUPABASE_ACCESS_TOKEN is not set: skipping the live migration check.");
	process.exit(0);
}

const local = new Map();
for (const file of (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort()) {
	local.set(file.slice(0, -4), fingerprint(await readFile(new URL(file, directory), "utf8")));
}

const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
	method: "POST",
	headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
	body: JSON.stringify({
		query: `select version || '_' || name as id,
  md5(regexp_replace(regexp_replace(array_to_string(statements, ''), '--[^\\n]*', '', 'g'), '[\\s;]', '', 'g')) as fingerprint
from supabase_migrations.schema_migrations order by version`,
		read_only: true,
	}),
	signal: AbortSignal.timeout(30_000),
});
if (!response.ok) {
	console.error(`Supabase Management API answered ${response.status}: ${await response.text()}`);
	process.exit(1);
}
const remote = new Map((await response.json()).map((row) => [row.id, row.fingerprint]));

const missing = [...remote.keys()].filter((id) => !local.has(id));
// A migration applied without recorded SQL (null) cannot be compared.
const changed = [...remote].filter(([id, hash]) => hash && local.has(id) && local.get(id) !== hash).map(([id]) => id);
const pending = [...local.keys()].filter((id) => !remote.has(id));

for (const id of pending) console.log(`not applied yet: ${id}`);
for (const id of missing) console.error(`applied to the project but missing in supabase/migrations: ${id}`);
for (const id of changed) console.error(`SQL differs from what was applied: ${id}`);
if (missing.length || changed.length) process.exit(1);
console.log(`${remote.size} applied migrations match the repository.`);
