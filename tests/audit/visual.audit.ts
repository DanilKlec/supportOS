import { mkdirSync, writeFileSync } from "node:fs";
import { type Page, test } from "@playwright/test";
import { CLICKABLE, measure } from "./measure";
import { installMocks, type Log } from "./mocks";

// Visual quality pass: every page and every tab of it, per role and viewport.
// Takes a screenshot and measures layout problems in the DOM: horizontal
// overflow, clipped text, small touch targets, tiny text, and a census of
// font sizes, control heights, radii and paddings to spot inconsistencies.
// With AUDIT_OVERLAYS=1 it also opens every dialog/menu/popover on the page.

const ROUTES = process.env.AUDIT_ROUTES ? process.env.AUDIT_ROUTES.split(",") : [
	"/", "/admin", "/archive", "/assistant", "/binds", "/bonus-tools", "/bonuses", "/content", "/favorites", "/health",
	"/import/google-sheets", "/inbox", "/mail", "/manual", "/project-emails", "/qc", "/recent", "/settings",
	"/settings/ai", "/settings/translator", "/settings/users", "/shared-binds", "/sports-betting", "/team", "/tickets",
	"/translator", "/ai/knowledge", "/people/00000000-0000-4000-8000-000000000003",
];
const ROLES = (process.env.AUDIT_ROLES ?? "support,shift,qc,admin,creator").split(",");
const VIEWPORTS = (process.env.AUDIT_VIEWPORTS ?? "desktop,mobile").split(",");
const SIZES: Record<string, { width: number; height: number }> = {
	desktop: { width: 1440, height: 900 },
	laptop: { width: 1280, height: 720 },
	mobile: { width: 390, height: 844 },
};
const OUT = process.env.AUDIT_OUT ?? "test-results/visual-audit";
// Appearance: AUDIT_THEME=light|dark, AUDIT_PALETTE=glass|slate|neutral|contrast, AUDIT_ACCENT=#hex.
const APPEARANCE: Record<string, string> = {
	...(process.env.AUDIT_THEME ? { "supportos-theme-mode": process.env.AUDIT_THEME } : {}),
	...(process.env.AUDIT_PALETTE ? { "supportos-palette:v2": process.env.AUDIT_PALETTE } : {}),
	...(process.env.AUDIT_ACCENT ? { "supportos-accent:v3": process.env.AUDIT_ACCENT } : {}),
};
mkdirSync(`${OUT}/shots`, { recursive: true });

const OVERLAY = '[role="dialog"], [role="menu"], [role="listbox"], dialog[open], [role="alertdialog"], [data-radix-popper-content-wrapper], [role="tooltip"]';

async function settle(page: Page) {
	await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
	await page.waitForTimeout(350);
}

type Shot = { role: string; vp: string; route: string; state: string; file: string; m: Awaited<ReturnType<typeof measure>> };

const slug = (s: string) => s.replace(/^\//, "").replace(/[^a-zA-Zа-яА-Я0-9]+/g, "_").slice(0, 60) || "home";

for (const vp of VIEWPORTS) {
	for (const role of ROLES) {
		test(`visual ${vp} ${role}`, async ({ browser }) => {
			test.setTimeout(3_600_000);
			const mobile = vp === "mobile";
			const shots: Shot[] = [];
			const log: Log = { unknown: new Set(), writes: new Set() };
			const context = await browser.newContext({ viewport: SIZES[vp], deviceScaleFactor: 1, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
			await installMocks(context, role, log);
			await context.addInitScript((a) => { for (const [k, v] of Object.entries(a)) localStorage.setItem(k, v); }, APPEARANCE);
			const page = await context.newPage();
			page.on("dialog", (d) => void d.dismiss().catch(() => {}));
			const deadline = (ms: number) => Date.now() + ms;
			const seenRoutes = new Set<string>();
			const snap = async (route: string, state: string, scope?: string) => {
				const file = `shots/${vp}-${role}-${slug(route)}${state ? `-${slug(state)}` : ""}.png`;
				await page.screenshot({ path: `${OUT}/${file}`, fullPage: !scope && !mobile ? false : !scope });
				shots.push({ role, vp, route, state, file, m: await measure(page, mobile, scope) });
			};
			for (const route of ROUTES) {
				await page.goto(route).catch(() => {});
				await settle(page);
				const final = new URL(page.url()).pathname;
				if (seenRoutes.has(final) && final !== route) continue; // redirected to a page already covered
				seenRoutes.add(final);
				await snap(route, "");
				// Each tab of the page.
				const tabs = await page.locator('[role="tab"]:visible').allTextContents().catch(() => [] as string[]);
				for (const [i, label] of tabs.slice(0, 14).entries()) {
					if (i === 0) continue;
					const tab = page.locator('[role="tab"]:visible').nth(i);
					if (!(await tab.isEnabled().catch(() => false))) continue;
					await tab.click({ timeout: 2000 }).catch(() => {});
					await settle(page);
					await snap(route, `tab ${label.trim() || i}`);
				}
				// Sections of admin, QC and library workspaces (side navigation, or the select on phones).
				if (process.env.AUDIT_SECTIONS) {
					const select = page.locator(".ops-mobile-nav select:visible");
					if (await select.count()) {
						const values = await select.locator("option").evaluateAll((o) => o.map((x) => [(x as HTMLOptionElement).value, x.textContent ?? ""]));
						for (const [value, label] of values.slice(1, 30)) {
							await select.selectOption(value).catch(() => {});
							await settle(page);
							await snap(route, `sec ${label}`);
						}
					} else {
						const navs = await page.locator(".ops-sidebar .ops-nav:visible").allTextContents().catch(() => [] as string[]);
						for (const [i, label] of navs.slice(0, 30).entries()) {
							if (i === 0) continue;
							await page.locator(".ops-sidebar .ops-nav:visible").nth(i).click({ timeout: 2000 }).catch(() => {});
							await settle(page);
							await snap(route, `sec ${label.trim()}`);
						}
					}
				}
				writeFileSync(`${OUT}/${vp}-${role}.json`, JSON.stringify(shots, null, 1));
				if (!(process.env.AUDIT_OVERLAYS ?? "").split(",").includes(role)) continue;
				const until = deadline(90_000);
				// Dialogs, menus and popovers opened from the page.
				await page.goto(route).catch(() => {});
				await settle(page);
				const count = await page.locator(CLICKABLE).count();
				const labels: string[] = [];
				for (let i = 0; i < Math.min(count, 120) && Date.now() < until; i++) {
					const el = page.locator(CLICKABLE).nth(i);
					const popup = await el.evaluate((e) => e.getAttribute("aria-haspopup") || e.getAttribute("aria-expanded") !== null || /(Создать|Добавить|Новый|Новая|Изменить|Настро|Фильтр|Ещё|Еще|Действия|Удалить|Импорт|Экспорт|Пригласить|Подробнее)/.test((e as HTMLElement).innerText + (e.getAttribute("aria-label") ?? ""))).catch(() => false);
					if (!popup) continue;
					const label = await el.evaluate((e) => (e.getAttribute("aria-label") || (e as HTMLElement).innerText || "").trim().replace(/\s+/g, " ").slice(0, 40)).catch(() => "");
					if (!label || labels.includes(label) || /Выйти/.test(label)) continue;
					labels.push(label);
					if (!(await el.isVisible().catch(() => false))) continue;
					await el.click({ timeout: 1500, noWaitAfter: true }).catch(() => {});
					await page.waitForTimeout(400);
					const open = await page.locator(OVERLAY).filter({ visible: true }).count().catch(() => 0);
					if (open > 0) await snap(route, `ov ${label}`, OVERLAY);
					await page.keyboard.press("Escape");
					await page.waitForTimeout(200);
					if (new URL(page.url()).pathname !== final || (await page.locator(OVERLAY).filter({ visible: true }).count().catch(() => 0)) > 0) {
						await page.goto(route).catch(() => {});
						await settle(page);
					}
				}
			}
			writeFileSync(`${OUT}/${vp}-${role}.json`, JSON.stringify(shots, null, 1));
			await context.close();
		});
	}
}
