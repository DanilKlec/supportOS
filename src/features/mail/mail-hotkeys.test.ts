// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { mailHotkey, runMailHotkey } from "./mail-hotkeys";

const key = (code: string, extra: Partial<KeyboardEvent> = {}) =>
	({
		code,
		altKey: true,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		repeat: false,
		isComposing: false,
		defaultPrevented: false,
		...extra,
	}) as KeyboardEvent;

describe("mailHotkey", () => {
	it("maps Alt shortcuts by physical key", () => {
		expect(mailHotkey(key("ArrowDown"))).toBe("next");
		expect(mailHotkey(key("ArrowUp"))).toBe("previous");
		expect(mailHotkey(key("KeyA"))).toBe("take");
		expect(mailHotkey(key("KeyR"))).toBe("reply");
		expect(mailHotkey(key("KeyT"))).toBe("transfer");
		expect(mailHotkey(key("KeyK"))).toBe("ticket");
		expect(mailHotkey(key("KeyN"))).toBe("compose");
	});

	it("ignores other modifiers, composition and repeats of one-shot actions", () => {
		expect(mailHotkey(key("KeyR", { altKey: false }))).toBeNull();
		expect(mailHotkey(key("KeyR", { ctrlKey: true }))).toBeNull();
		expect(mailHotkey(key("KeyR", { repeat: true }))).toBeNull();
		expect(mailHotkey(key("ArrowDown", { repeat: true }))).toBe("next");
		expect(mailHotkey(key("KeyR", { isComposing: true }))).toBeNull();
		expect(mailHotkey(key("Digit1"))).toBeNull();
	});
});

describe("runMailHotkey", () => {
	afterEach(() => {
		document.body.innerHTML = "";
	});

	function screen() {
		document.body.innerHTML = `
			<section id="root">
				<button data-mail-hotkey="compose">Написать</button>
				<section class="mail-list">
					<button class="mail-row" aria-pressed="false">1</button>
					<button class="mail-row" aria-pressed="true">2</button>
					<button class="mail-row" aria-pressed="false">3</button>
				</section>
				<section class="mail-thread">
					<button data-mail-hotkey="reply">Ответить</button>
					<button data-mail-hotkey="reply">Ответить</button>
					<button data-mail-hotkey="take" disabled>Взять</button>
				</section>
			</section>`;
		const root = document.getElementById("root") as HTMLElement;
		const clicks = vi.fn();
		root.addEventListener("click", (event) =>
			clicks((event.target as HTMLElement).textContent),
		);
		return { root, clicks };
	}

	it("walks the list from the open letter and stops at its ends", () => {
		const { root, clicks } = screen();
		expect(runMailHotkey(root, "next")).toBe(true);
		expect(runMailHotkey(root, "previous")).toBe(true);
		expect(clicks.mock.calls).toEqual([["3"], ["1"]]);
		for (const row of root.querySelectorAll(".mail-row"))
			row.setAttribute("aria-pressed", "false");
		root.querySelectorAll(".mail-row")[2].setAttribute("aria-pressed", "true");
		expect(runMailHotkey(root, "next")).toBe(false);
	});

	it("presses the latest enabled button of the open letter", () => {
		const { root, clicks } = screen();
		const replies = root.querySelectorAll("[data-mail-hotkey='reply']");
		replies[1].textContent = "последнее";
		expect(runMailHotkey(root, "reply")).toBe(true);
		expect(runMailHotkey(root, "take")).toBe(false);
		expect(runMailHotkey(root, "compose")).toBe(true);
		expect(clicks.mock.calls).toEqual([["последнее"], ["Написать"]]);
	});

	it("does nothing while a dialog or the letter editor is open", () => {
		for (const markup of [
			'<div aria-modal="true"></div>',
			'<div class="mail-overlay"></div>',
			"<dialog open></dialog>",
		]) {
			const { root } = screen();
			root.insertAdjacentHTML("beforeend", markup);
			expect(runMailHotkey(root, "next")).toBe(false);
			expect(runMailHotkey(root, "reply")).toBe(false);
		}
	});
});
