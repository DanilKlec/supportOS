import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type Page, test } from "@playwright/test";
import { installMocks, type Log } from "./mocks";

const BASE_ROUTES = [
	"/", "/admin", "/archive", "/assistant", "/binds", "/bonus-tools", "/bonuses", "/content", "/favorites", "/health",
	"/import/google-sheets", "/inbox", "/mail", "/manual", "/project-emails", "/qc", "/recent", "/settings",
	"/settings/ai", "/settings/translator", "/settings/users", "/shared-binds", "/sports-betting", "/team", "/tickets",
	"/translator", "/ai/assistant", "/ai/knowledge", "/ai/translator", "/people/00000000-0000-4000-8000-000000000003",
];
const ROUTES: string[] = process.env.AUDIT_STATES ? JSON.parse(readFileSync(process.env.AUDIT_STATES, "utf8")) : BASE_ROUTES;
const ROLES = (process.env.AUDIT_ROLES ?? "support,shift,qc,admin,creator").split(",");
const CLICK_ROLES = (process.env.AUDIT_CLICK ?? "creator").split(",");
const OUT = process.env.AUDIT_OUT ?? "test-results/audit-report";
mkdirSync(OUT, { recursive: true });

const CLICKABLE = 'button, a[href], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"], [role="option"], summary, input[type="checkbox"], select';

type Finding = { role: string; url: string; target?: string; kind: string; detail: string };

function watch(page: Page) {
	const problems: string[] = [];
	page.on("pageerror", (e) => problems.push(`pageerror: ${e.message.slice(0, 300)}`));
	page.on("console", (m) => {
		if (m.type() !== "error") return;
		const text = m.text();
		if (/Failed to load resource|404 \(Not Found\)|ERR_BLOCKED_BY_CLIENT|ERR_FAILED|WebSocket/.test(text)) return;
		problems.push(`console: ${text.slice(0, 300)}`);
	});
	page.on("dialog", (d) => { problems.push(`native dialog: ${d.type()} ${d.message().slice(0, 100)}`); void d.dismiss(); });
	return problems;
}

async function settle(page: Page) {
	await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
	await page.waitForTimeout(300);
}

async function crashed(page: Page) {
	return page.getByText("Не удалось открыть страницу").count().then((n) => n > 0).catch(() => false);
}

async function listTargets(page: Page) {
	return page.evaluate((sel) => {
		const out: { i: number; label: string }[] = [];
		const all = Array.from(document.querySelectorAll<HTMLElement>(sel));
		all.forEach((el, i) => {
			const r = el.getBoundingClientRect();
			const style = getComputedStyle(el);
			if (r.width === 0 || r.height === 0 || style.visibility === "hidden") return;
			if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return;
			if (el.tagName === "A" && (el as HTMLAnchorElement).target === "_blank") return;
			const label = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || el.tagName).trim().replace(/\s+/g, " ").slice(0, 60);
			out.push({ i, label: `${el.tagName.toLowerCase()}:${label}` });
		});
		return out;
	}, CLICKABLE);
}

const OVERLAY = '[role="dialog"], [role="menu"], [role="listbox"], dialog[open], [role="alertdialog"]';
async function overlays(page: Page) {
	return page.evaluate((sel) => Array.from(document.querySelectorAll(sel)).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length, OVERLAY);
}
// Clickables inside the newest visible overlay, as indexes into the page-wide list.
async function overlayTargets(page: Page) {
	return page.evaluate(({ sel, ov }) => {
		const layers = Array.from(document.querySelectorAll(ov)).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
		const top = layers[layers.length - 1];
		if (!top) return [];
		const all = Array.from(document.querySelectorAll<HTMLElement>(sel));
		return all.map((el, i) => ({ el, i })).filter(({ el }) => top.contains(el) && !(el as HTMLButtonElement).disabled && el.getBoundingClientRect().width > 0)
			.map(({ el, i }) => ({ i, label: `${el.tagName.toLowerCase()}:${(el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60)}` }));
	}, { sel: CLICKABLE, ov: OVERLAY });
}

for (const role of ROLES) {
	test(`load ${role}`, async ({ browser }) => {
		const findings: Finding[] = [];
		const log: Log = { unknown: new Set(), writes: new Set() };
		const context = await browser.newContext();
		await installMocks(context, role, log);
		const page = await context.newPage();
		const problems = watch(page);
		const access: Record<string, string> = {};
		for (const route of ROUTES) {
			problems.length = 0;
			await page.goto(route).catch((e) => findings.push({ role, url: route, kind: "goto", detail: String(e).split("\n")[0] }));
			await settle(page);
			const final = new URL(page.url()).pathname + new URL(page.url()).hash;
			const heading = await page.locator("main h1, h1").first().textContent({ timeout: 1500 }).catch(() => "");
			access[route] = `${final} | ${heading?.trim()}`;
			if (await crashed(page)) findings.push({ role, url: route, kind: "crash", detail: "ApplicationError shown" });
			for (const p of problems) findings.push({ role, url: route, kind: "error", detail: p });
			await page.screenshot({ path: `${OUT}/load-${role}${route.replace(/\//g, "_")}.png` });
		}
		const nav = await page.goto("/").catch(() => {}).then(() => settle(page)).then(() => page.locator("nav a, aside a").allTextContents());
		writeFileSync(`${OUT}/load-${role}.json`, JSON.stringify({ findings, access, nav: nav.map((t) => t.trim()).filter(Boolean), unknown: [...log.unknown], writes: [...log.writes] }, null, 1));
		await context.close();
	});
}

const SKIP = /^(a|button):(Выйти|SupportOS|Главная|Почты|Бонусы|Калькулятор|Бинды|Почта|Тикеты|Чаты|Контроль качества|Администрирование|Настройки|Мануал)$/;
for (const role of CLICK_ROLES) {
	for (const start of ROUTES) {
		test(`click ${role} ${start}`, async ({ browser }) => {
			const findings: Finding[] = [];
			const log: Log = { unknown: new Set(), writes: new Set() };
			const context = await browser.newContext();
			await installMocks(context, role, log);
			const page = await context.newPage();
			const problems = watch(page);
			const states = new Set<string>();
			let clicks = 0;
			const open = async () => {
				await page.goto("about:blank").catch(() => {});
				await page.goto(start).catch(() => {});
				await settle(page);
			};
			const click = async (i: number, label: string) => {
				const el = page.locator(CLICKABLE).nth(i);
				const tag = await el.evaluate((e) => e.tagName).catch(() => "");
				if (tag === "SELECT") {
					const opts = await el.locator("option").evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
					if (opts.length > 1) await el.selectOption(opts[opts.length - 1]);
				} else await el.click({ timeout: 3000 });
				clicks++;
				void label;
			};
			const check = async (target: string) => {
				if (await crashed(page)) findings.push({ role, url: start, target, kind: "crash", detail: "ApplicationError shown" });
				for (const p of problems) findings.push({ role, url: start, target, kind: "error", detail: p });
				problems.length = 0;
				const next = new URL(page.url());
				if (next.origin === "http://127.0.0.1:4173") states.add(next.pathname + next.hash);
			};
			await open();
			const targets = (await listTargets(page)).filter((t) => !SKIP.test(t.label));
			for (const t of targets.slice(0, 90)) {
				problems.length = 0;
				await open();
				const now = await listTargets(page);
				const match = now.find((n) => n.i === t.i && n.label === t.label) ?? now.find((n) => n.label === t.label);
				if (!match) continue;
				const before = await overlays(page);
				try { await click(match.i, t.label); } catch (e) {
					findings.push({ role, url: start, target: t.label, kind: "click-failed", detail: String(e).split("\n")[0].slice(0, 200) });
					continue;
				}
				await settle(page);
				await check(t.label);
				const after = await overlays(page);
				if (after <= before) continue;
				if (process.env.AUDIT_SHOTS) await page.screenshot({ path: `${OUT}/ov-${role}${start.replace(/[/#?=]/g, "_")}-${t.i}.png` });
				const inner = (await overlayTargets(page)).slice(0, 25);
				await page.keyboard.press("Escape");
				await page.waitForTimeout(250);
				const closed = await overlays(page);
				if (closed >= after) findings.push({ role, url: start, target: t.label, kind: "escape", detail: `overlay not closed by Escape (${before}->${after}->${closed})` });
				for (const it of inner) {
					await open();
					const again = await listTargets(page);
					const m = again.find((n) => n.i === match.i && n.label === t.label) ?? again.find((n) => n.label === t.label);
					if (!m) continue;
					try { await click(m.i, t.label); } catch { continue; }
					await settle(page);
					const nowInner = await overlayTargets(page);
					const mi = nowInner.find((n) => n.i === it.i && n.label === it.label) ?? nowInner.find((n) => n.label === it.label);
					if (!mi) { findings.push({ role, url: start, target: `${t.label} > ${it.label}`, kind: "unstable", detail: "inner control not found after reopening" }); continue; }
					try { await click(mi.i, it.label); } catch (e) {
						findings.push({ role, url: start, target: `${t.label} > ${it.label}`, kind: "click-failed", detail: String(e).split("\n")[0].slice(0, 200) });
						continue;
					}
					await settle(page);
					await check(`${t.label} > ${it.label}`);
				}
			}
			writeFileSync(`${OUT}/click-${role}${start.replace(/[/#?=]/g, "_")}.json`, JSON.stringify({ clicks, states: [...states], findings, unknown: [...log.unknown], writes: [...log.writes] }, null, 1));
			await context.close();
		});
	}
}
