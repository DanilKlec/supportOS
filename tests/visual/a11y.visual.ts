import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixture";

// Main screens of a signed-in admin. Each must load with no serious or
// critical axe violation against WCAG 2.1 A/AA.
const screens = [
	"/",
	"/binds",
	"/inbox",
	"/mail",
	"/tickets",
	"/admin#users",
	"/qc",
	"/project-emails",
	"/assistant",
	"/settings",
	"/bonuses",
	"/bonuses#calculator",
];

for (const path of screens) {
	test(`has no serious accessibility violations on ${path}`, async ({
		page,
		network: _network,
	}) => {
		// The bonus page loads live currency rates from public APIs.
		await page.route(
			/^https:\/\/(api\.frankfurter\.dev|open\.er-api\.com)\//,
			(route) =>
				route.fulfill({
					json: {
						base: "USD",
						date: "2026-01-01",
						result: "success",
						rates: { USD: 1, EUR: 0.9, BRL: 5, CAD: 1.35 },
					},
				}),
		);
		await page.goto(path);
		await page.waitForLoadState("networkidle");
		await expect(page.locator("main, [role='main']").first()).toBeVisible();

		const { violations } = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
			.analyze();

		const problems = violations
			.filter((violation) =>
				["serious", "critical"].includes(violation.impact ?? ""),
			)
			.map((violation) => ({
				...violation,
				// A tree item is named by its own label; its visible text also
				// includes the nested items, which is not a mismatch.
				nodes: violation.nodes.filter(
					(node) =>
						!(
							violation.id === "label-content-name-mismatch" &&
							node.html.startsWith('<div role="treeitem"')
						),
				),
			}))
			.filter((violation) => violation.nodes.length > 0)
			.map(
				(violation) =>
					`${violation.id} (${violation.impact}): ${violation.help}\n${violation.nodes
						.slice(0, 5)
						.map((node) => `  ${node.target.join(" ")}`)
						.join("\n")}`,
			);

		expect(problems, problems.join("\n\n")).toEqual([]);
	});
}
