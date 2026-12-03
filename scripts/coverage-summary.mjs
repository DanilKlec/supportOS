// Prints a Markdown coverage table, overall and per area, from the
// json-summary report. CI appends it to the job summary.
import { readFile } from "node:fs/promises";
import { relative } from "node:path";

const summary = JSON.parse(
	await readFile(new URL("../coverage/coverage-summary.json", import.meta.url)),
);
const root = process.cwd();

function areaOf(file) {
	const parts = relative(root, file).split(/[\\/]/);
	if (parts[0] === "src" && ["features", "routes"].includes(parts[1]))
		return parts.slice(0, parts[1] === "features" ? 3 : 2).join("/");
	if (parts[0] === "server" && parts.length > 2) return parts.slice(0, 2).join("/");
	return parts.slice(0, Math.min(2, parts.length - 1)).join("/") || parts[0];
}

const areas = new Map();
for (const [file, data] of Object.entries(summary)) {
	if (file === "total") continue;
	const area = areaOf(file);
	const entry = areas.get(area) ?? { files: 0, covered: 0, total: 0 };
	entry.files += 1;
	entry.covered += data.lines.covered;
	entry.total += data.lines.total;
	areas.set(area, entry);
}

const percent = (covered, total) =>
	total === 0 ? "—" : `${((covered / total) * 100).toFixed(1)}%`;
const { total } = summary;
const lines = [
	"## Test coverage",
	"",
	"| Metric | Covered |",
	"|---|---|",
	...["statements", "branches", "functions", "lines"].map(
		(key) => `| ${key} | ${total[key].pct}% (${total[key].covered}/${total[key].total}) |`,
	),
	"",
	"<details><summary>Lines by area, least covered first</summary>",
	"",
	"| Area | Files | Lines |",
	"|---|---|---|",
	...[...areas.entries()]
		.filter(([, entry]) => entry.total > 0)
		.sort(([, a], [, b]) => a.covered / a.total - b.covered / b.total)
		.map(
			([area, entry]) =>
				`| \`${area}\` | ${entry.files} | ${percent(entry.covered, entry.total)} |`,
		),
	"",
	"</details>",
];
console.log(lines.join("\n"));
