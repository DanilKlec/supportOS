import { mkdirSync, writeFileSync } from "node:fs";
import { type Page, test } from "@playwright/test";
import { CLICKABLE } from "./measure";
import { installMocks, type Log } from "./mocks";

// Jumping text: records layout shifts (PerformanceObserver "layout-shift") while
// a page loads, while it sits idle (refetches, timers), and while the pointer
// hovers each control. After a click it checks that the clicked control and
// everything above it stayed where it was. Writes
// test-results/shift-audit/<viewport>-<role>.json.

const ROUTES = process.env.AUDIT_ROUTES ? process.env.AUDIT_ROUTES.split(",") : [
	"/", "/admin", "/archive", "/assistant", "/binds", "/bonus-tools", "/bonuses", "/bonus-catalog", "/content", "/favorites", "/health",
	"/inbox", "/mail", "/manual", "/project-emails", "/qc", "/recent", "/settings", "/settings/ai", "/settings/translator",
	"/settings/users", "/shared-binds", "/tickets", "/translator", "/ai/knowledge", "/people/00000000-0000-4000-8000-000000000003",
];
const ROLES = (process.env.AUDIT_ROLES ?? "creator,support").split(",");
const VIEWPORTS = (process.env.AUDIT_VIEWPORTS ?? "desktop,mobile").split(",");
const SIZES: Record<string, { width: number; height: number }> = {
	desktop: { width: 1440, height: 900 },
	mobile: { width: 390, height: 844 },
};
const OUT = process.env.AUDIT_OUT ?? "test-results/shift-audit";
const IDLE_MS = Number(process.env.AUDIT_IDLE_MS ?? 4000);
const DELAY = Number(process.env.AUDIT_DELAY_MS ?? 400);
const CLICKS = process.env.AUDIT_CLICKS !== "0";
mkdirSync(OUT, { recursive: true });

type Finding = { route: string; phase: string; value: number; moved: string[] };

async function installObserver(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as { __shifts: unknown[]; __describe: (n: Node | null) => string };
		w.__shifts = [];
		w.__describe = (n) => {
			const el = n instanceof Element ? n : n?.parentElement;
			if (!el) return "?";
			const cls = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 3).join(".");
			const text = ((el as HTMLElement).innerText ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
			return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${text ? ` «${text}»` : ""}`;
		};
		try {
			new PerformanceObserver((list) => {
				for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean; sources: { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] }[]) {
					if (e.hadRecentInput) continue;
					w.__shifts.push({
						value: e.value,
						moved: e.sources.map((s) => `${w.__describe(s.node)} y ${Math.round(s.previousRect.y)}→${Math.round(s.currentRect.y)} h ${Math.round(s.previousRect.height)}→${Math.round(s.currentRect.height)} x ${Math.round(s.previousRect.x)}→${Math.round(s.currentRect.x)}`),
					});
				}
			}).observe({ type: "layout-shift", buffered: true });
		} catch {}
	});
}

const take = (page: Page) => page.evaluate(() => {
	const w = window as unknown as { __shifts: { value: number; moved: string[] }[] };
	const out = w.__shifts ?? [];
	w.__shifts = [];
	return out;
}).catch(() => [] as { value: number; moved: string[] }[]);

async function settle(page: Page) {
	await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
	await page.waitForTimeout(400);
}

for (const vp of VIEWPORTS) {
	for (const role of ROLES) {
		test(`shift ${vp} ${role}`, async ({ browser }) => {
			test.setTimeout(3_600_000);
			const mobile = vp === "mobile";
			const found: Finding[] = [];
			const log: Log = { unknown: new Set(), writes: new Set() };
			const context = await browser.newContext({ viewport: SIZES[vp], deviceScaleFactor: 1, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
			await installMocks(context, role, log);
			// Slow every API answer down like production, so loaders show for real.
			if (DELAY) await context.route(/supportos-visual\.invalid|\/api\//, async (r) => { await new Promise((x) => setTimeout(x, DELAY)); await r.fallback(); });
			const page = await context.newPage();
			await installObserver(page);
			page.on("dialog", (d) => void d.dismiss().catch(() => {}));
			const push = (route: string, phase: string, list: { value: number; moved: string[] }[]) => {
				for (const s of list) if (s.value >= 0.0005) found.push({ route, phase, value: Number(s.value.toFixed(4)), moved: s.moved });
			};
			for (const route of ROUTES) {
				await page.goto(route).catch(() => {});
				await settle(page);
				push(route, "load", await take(page));
				await page.waitForTimeout(IDLE_MS);
				push(route, "idle", await take(page));
				if (mobile) {
					writeFileSync(`${OUT}/${vp}-${role}.json`, JSON.stringify(found, null, 1));
					continue;
				}
				// Hover every control: hovering must not move text.
				const count = Math.min(await page.locator(CLICKABLE).count(), 150);
				for (let i = 0; i < count; i++) {
					const el = page.locator(CLICKABLE).nth(i);
					if (!(await el.isVisible().catch(() => false))) continue;
					const label = await el.evaluate((e) => (e.getAttribute("aria-label") || (e as HTMLElement).innerText || "").trim().replace(/\s+/g, " ").slice(0, 40)).catch(() => "");
					await el.hover({ timeout: 800 }).catch(() => {});
					await page.waitForTimeout(220);
					push(route, `hover ${label}`, await take(page));
				}
				await page.mouse.move(0, 0);
				await page.waitForTimeout(200);
				await take(page);
				// Tabs, toggles and switches: the clicked control and everything above it must stay put.
				if (CLICKS) {
					const toggles = page.locator('[role="tab"], [role="switch"], [aria-pressed], [role="radio"], [role="tablist"] button, .segmented button');
					const n = Math.min(await toggles.count(), 40);
					for (let i = 0; i < n; i++) {
						const el = toggles.nth(i);
						if (!(await el.isVisible().catch(() => false))) continue;
						const before = await el.evaluate((e) => {
							const r = e.getBoundingClientRect();
							const above = Array.from(document.querySelectorAll("h1,h2,h3,[role=tab],button,label,p,span")).filter((x) => { const q = x.getBoundingClientRect(); return q.width > 0 && q.bottom <= r.top && !e.contains(x); }).slice(-12).map((x) => { (x as HTMLElement).dataset.shiftProbe = "1"; const q = x.getBoundingClientRect(); return [q.top + scrollY, q.left]; });
							return { top: r.top + scrollY, left: r.left, h: r.height, above, label: ((e as HTMLElement).innerText || e.getAttribute("aria-label") || "").trim().slice(0, 40) };
						}).catch(() => null);
						if (!before) continue;
						await el.click({ timeout: 1500, noWaitAfter: true }).catch(() => {});
						await page.waitForTimeout(450);
						const after = await el.evaluate((e) => {
							const r = e.getBoundingClientRect();
							const above = Array.from(document.querySelectorAll("[data-shift-probe]")).map((x) => { const q = x.getBoundingClientRect(); delete (x as HTMLElement).dataset.shiftProbe; return [q.top + scrollY, q.left, (x as HTMLElement).innerText?.trim().slice(0, 30) ?? ""] as const; });
							return { top: r.top + scrollY, left: r.left, h: r.height, above };
						}).catch(() => null);
						if (!after) { await page.goto(route).catch(() => {}); await settle(page); await take(page); continue; }
						const moved: string[] = [];
						if (Math.abs(after.top - before.top) >= 1 || Math.abs(after.h - before.h) >= 1) moved.push(`clicked control y ${Math.round(before.top)}→${Math.round(after.top)} h ${Math.round(before.h)}→${Math.round(after.h)}`);
						after.above.forEach(([t, , txt], j) => { const b = before.above[j]; if (b && Math.abs(t - b[0]) >= 1) moved.push(`above «${txt}» y ${Math.round(b[0])}→${Math.round(t)}`); });
						if (moved.length) found.push({ route, phase: `click ${before.label}`, value: 0, moved });
						if (new URL(page.url()).pathname !== new URL(route, "http://x").pathname) { await page.goto(route).catch(() => {}); await settle(page); }
						await page.keyboard.press("Escape").catch(() => {});
						await take(page);
					}
				}
				writeFileSync(`${OUT}/${vp}-${role}.json`, JSON.stringify(found, null, 1));
			}
			writeFileSync(`${OUT}/${vp}-${role}.json`, JSON.stringify(found, null, 1));
			await context.close();
		});
	}
}
