import { mkdirSync, writeFileSync } from "node:fs";
import { type Page, test } from "@playwright/test";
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
mkdirSync(`${OUT}/shots`, { recursive: true });

const OVERLAY = '[role="dialog"], [role="menu"], [role="listbox"], dialog[open], [role="alertdialog"], [data-radix-popper-content-wrapper], [role="tooltip"]';
const CLICKABLE = 'button, a[href], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"], summary, select, input[type="checkbox"], [role="button"]';

async function settle(page: Page) {
	await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
	await page.waitForTimeout(350);
}

// All measurements run in the page. `scope` limits checks to an overlay.
async function measure(page: Page, mobile: boolean, scope?: string) {
	return page.evaluate(({ mobile, scope, CLICKABLE }) => {
		const root: ParentNode = scope ? (Array.from(document.querySelectorAll(scope)).filter((e) => e.getBoundingClientRect().width > 0).at(-1) ?? document) : document;
		const vw = window.innerWidth;
		const issues: { kind: string; detail: string; el: string }[] = [];
		const describe = (el: Element) => {
			const cls = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 3).join(".");
			const text = (el.getAttribute("aria-label") || (el as HTMLElement).innerText || "").trim().replace(/\s+/g, " ").slice(0, 50);
			return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${text ? ` «${text}»` : ""}`;
		};
		const visible = (el: Element) => {
			const r = el.getBoundingClientRect();
			if (r.width < 2 || r.height < 2) return false;
			const s = getComputedStyle(el);
			return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
		};
		const scrollsX = (el: Element | null) => {
			for (let p = el?.parentElement; p; p = p.parentElement) {
				const s = getComputedStyle(p);
				if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
				if (/(hidden|clip)/.test(s.overflowX)) return "clipped";
			}
			return false;
		};
		if (!scope && document.documentElement.scrollWidth > vw + 1) issues.push({ kind: "page-overflow-x", detail: `page is ${document.documentElement.scrollWidth}px wide at ${vw}px`, el: "html" });
		const all = Array.from(root.querySelectorAll("body *")).length ? Array.from(root.querySelectorAll("*")) : [];
		const fonts: Record<string, number> = {};
		const heights: Record<string, number> = {};
		const radii: Record<string, number> = {};
		let seen = 0;
		for (const el of all) {
			if (!visible(el)) continue;
			if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
			seen++;
			const r = el.getBoundingClientRect();
			const s = getComputedStyle(el);
			// Off-screen to the right without a scrolling parent.
			if (r.right > vw + 2 && r.left < vw && !scrollsX(el) && s.position !== "fixed") issues.push({ kind: "past-viewport", detail: `right edge at ${Math.round(r.right)} > ${vw}`, el: describe(el) });
			// Text that does not fit and is cut without an ellipsis.
			const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim());
			if (ownText && el.scrollWidth > el.clientWidth + 2 && /(hidden|clip)/.test(s.overflowX) && s.textOverflow !== "ellipsis") issues.push({ kind: "clipped-text", detail: `${el.scrollWidth} in ${el.clientWidth}px`, el: describe(el) });
			if (ownText && el.scrollHeight > el.clientHeight + 3 && /(hidden|clip)/.test(s.overflowY) && !s.webkitLineClamp?.match(/\d/) && el.clientHeight > 0 && s.textOverflow !== "ellipsis") issues.push({ kind: "clipped-text-y", detail: `${el.scrollHeight} in ${el.clientHeight}px`, el: describe(el) });
			if (ownText) {
				const fs = Number.parseFloat(s.fontSize);
				fonts[`${fs}px/${s.fontWeight}`] = (fonts[`${fs}px/${s.fontWeight}`] ?? 0) + 1;
				if (fs < 11) issues.push({ kind: "tiny-text", detail: `${fs}px`, el: describe(el) });
			}
			if (el.matches(CLICKABLE)) {
				const h = Math.round(r.height);
				if (el.matches("button, [role=button], select")) heights[h] = (heights[h] ?? 0) + 1;
				radii[s.borderRadius] = (radii[s.borderRadius] ?? 0) + 1;
				const min = mobile ? 40 : 24;
				if ((r.width < min || r.height < min) && !el.matches("a:not([class])") && el.closest("[aria-hidden=true]") == null) issues.push({ kind: "small-target", detail: `${Math.round(r.width)}×${h}`, el: describe(el) });
			}
			// Overlapping text blocks: a text element covered by a sibling.
			if (ownText && r.width > 0 && !el.matches("kbd")) {
				const cx = r.left + Math.min(r.width / 2, 8), cy = r.top + r.height / 2;
				if (cx > 0 && cy > 0 && cx < vw && cy < window.innerHeight) {
					const top = document.elementFromPoint(cx, cy);
					if (top && top !== el && !el.contains(top) && !top.contains(el) && !top.closest(scope ?? "#__none") && !(scope && !top.closest(scope))) {
						const ts = getComputedStyle(top);
						if (ts.pointerEvents !== "none" && !top.matches("[role=dialog] *, [role=dialog]") ) issues.push({ kind: "covered-text", detail: `covered by ${describe(top)}`, el: describe(el) });
					}
				}
			}
		}
		return { issues, fonts, heights, radii, seen, title: document.querySelector("main h1, h1")?.textContent?.trim() ?? "" };
	}, { mobile, scope, CLICKABLE });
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
