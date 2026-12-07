import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { measure } from "./measure";
import { installMocks, type Log } from "./mocks";

// Primary buttons that sit in hidden panels and dialogs, which the page walk
// does not reach: mail folder order and the mailbox icon dialog in the admin.
// Each must keep readable text in every theme and palette (Save was dark on
// dark glass before). P_COMBOS=theme:palette,... picks the combinations.
const OUT = process.env.P_OUT ?? "test-results/contrast-audit";
mkdirSync(OUT, { recursive: true });
const combos = (process.env.P_COMBOS ?? "dark:glass,light:glass,dark:slate,dark:neutral,dark:contrast,light:contrast").split(",");
for (const combo of combos) for (const vp of ["desktop", "mobile"]) {
	const [theme, palette] = combo.split(":");
	test(`contrast ${theme} ${palette} ${vp}`, async ({ browser }) => {
		const mobile = vp === "mobile";
		const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 2, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
		await installMocks(context, "creator", { unknown: new Set(), writes: new Set() } as Log);
		await context.addInitScript((a) => { for (const [k, v] of Object.entries(a)) localStorage.setItem(k, v); }, { "supportos-theme-mode": theme, "supportos-palette:v2": palette });
		const page = await context.newPage();
		const report = async (name: string, p: Page, sel: string) => {
			await p.locator(sel).first().evaluate((b) => b.removeAttribute("disabled"), null, { timeout: 10000 });
			await p.waitForTimeout(300);
			await p.screenshot({ path: `${OUT}/${name}-${theme}-${palette}-${vp}.png` });
			const m = await measure(p, mobile);
			const btn = await p.locator(sel).first().evaluate((b) => { const s = getComputedStyle(b); return `${s.color} / ${s.backgroundColor} ${s.backgroundImage.slice(0, 60)}`; });
			const low = m.issues.filter((i) => i.kind === "low-contrast-control");
			console.log(name, theme, palette, vp, btn, JSON.stringify(low));
			expect.soft(low, `${name} ${theme} ${palette} ${vp}`).toEqual([]);
		};
		await page.goto("/mail");
		await page.waitForTimeout(1500);
		if (mobile) await page.locator(".mail-folder-order-trigger").first().evaluate((b) => (b as HTMLElement).click(), null, { timeout: 10000 }).catch(() => {});
		else await page.locator(".mail-folder-order-trigger").first().dispatchEvent("click", undefined, { timeout: 10000 });
		await page.waitForTimeout(500);
		await report("mail-order", page, ".mail-folder-order-actions button[data-primary]");
		await page.goto("/admin#mailboxes");
		await page.waitForTimeout(1500);
		await page.getByRole("button", { name: /Настроить значок/ }).first().click({ timeout: 10000 });
		await page.waitForTimeout(500);
		await report("admin-mailbox-icon", page, "dialog button[data-primary], [role=dialog] button[data-primary]");
		await context.close();
	});
}
