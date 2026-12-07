import type { Page } from "@playwright/test";

export const CLICKABLE = 'button, a[href], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"], summary, select, input[type="checkbox"], [role="button"]';

// All measurements run in the page. `scope` limits checks to an overlay.
export async function measure(page: Page, mobile: boolean, scope?: string) {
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
		// Text contrast against the real backdrop: background colours and gradients
		// of the element and its ancestors, composited, with ancestor opacity.
		const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
		const rgba = (css: string): [number, number, number, number] | null => {
			if (!ctx) return null;
			ctx.clearRect(0, 0, 1, 1);
			ctx.fillStyle = "#000";
			ctx.fillStyle = css;
			ctx.fillRect(0, 0, 1, 1);
			const d = ctx.getImageData(0, 0, 1, 1).data;
			return [d[0], d[1], d[2], d[3] / 255];
		};
		const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
		const layers = (s: CSSStyleDeclaration) => {
			const out: number[][] = [];
			if (/url\(/.test(s.backgroundImage)) return null; // text over a picture: skip
			// Each gradient layer becomes its alpha-weighted mean colour; first layer is on top.
			const grads: string[] = [];
			let depth = 0, cur = "";
			for (const ch of s.backgroundImage === "none" ? "" : s.backgroundImage) {
				if (ch === "(") depth++;
				if (ch === ")") depth--;
				if (ch === "," && depth === 0) { grads.push(cur); cur = ""; } else cur += ch;
			}
			if (cur.trim()) grads.push(cur);
			for (const g of grads) {
				const cs = ((g.match(/(rgba?|oklch|oklab|lab|lch|hsla?|color)\([^()]*\)|#[0-9a-f]{3,8}\b|transparent/gi) ?? []).map(rgba).filter(Boolean)) as number[][];
				if (!cs.length) continue;
				const a = cs.reduce((t, c) => t + c[3], 0);
				if (a === 0) continue;
				out.push([0, 1, 2].map((i) => cs.reduce((t, c) => t + c[i] * c[3], 0) / a).concat(a / cs.length));
			}
			const bg = rgba(s.backgroundColor);
			if (bg && bg[3] > 0) out.push(bg);
			return out;
		};
		const backdrop = (el: Element) => {
			const stack: number[][] = [];
			let opacity = 1;
			for (let p: Element | null = el; p; p = p.parentElement) {
				const s = getComputedStyle(p);
				opacity *= Number(s.opacity);
				const l = layers(s);
				if (l == null) return null;
				stack.push(...l);
				if (l.some((c) => c[3] >= 0.99)) break;
			}
			let base = [255, 255, 255, 1];
			for (const c of stack.reverse()) base = over(c, base);
			return { base, opacity };
		};
		const lum = (c: number[]) => {
			const [r, g, b] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};
		const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
		const lowContrast: { ratio: number; fg: string; bg: string; control: boolean; disabled: boolean; el: string }[] = [];
		for (const el of all) {
			if (!visible(el) || el.closest("svg")) continue;
			if (!Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim())) continue;
			const s = getComputedStyle(el);
			if (/text/.test(s.backgroundClip + (s as unknown as { webkitBackgroundClip?: string }).webkitBackgroundClip)) continue;
			const fg = rgba(s.color);
			const b = backdrop(el);
			if (!fg || !b) continue;
			const text = over([fg[0], fg[1], fg[2], fg[3] * b.opacity], b.base);
			const r = ratio(text, b.base);
			const control = el.closest(CLICKABLE);
			const disabled = !!el.closest(":disabled, [aria-disabled=true]");
			// Disabled controls only need to stay legible; active text needs WCAG AA for large text.
			if (r < (disabled ? 1.8 : 3)) {
				const hex = (c: number[]) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
				lowContrast.push({ ratio: Math.round(r * 100) / 100, fg: hex(text), bg: hex(b.base), control: !!control, disabled, el: describe(control ?? el) });
				issues.push({ kind: control ? "low-contrast-control" : "low-contrast-text", detail: `${r.toFixed(2)}:1 ${hex(text)} on ${hex(b.base)}${disabled ? " (disabled)" : ""}`, el: describe(control ?? el) });
			}
		}
		return { issues, fonts, heights, radii, seen, title: document.querySelector("main h1, h1")?.textContent?.trim() ?? "" };
	}, { mobile, scope, CLICKABLE });
}

