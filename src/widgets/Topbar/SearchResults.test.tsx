// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bind } from "@/entities/bind";
import { Highlight, SearchResults } from "./SearchResults";
import type { CatalogResult } from "./search-catalog";

afterEach(cleanup);

function result(patch: Partial<CatalogResult> = {}): CatalogResult {
	const base: Bind = {
		id: "b1",
		slug: "welcome",
		categoryId: "c1",
		folderId: "f2",
		tags: [],
		translations: [
			{ language: "en", title: "Welcome bonus", content: "", updatedAt: "" },
			{
				language: "ru",
				title: "Приветственный бонус",
				content: "",
				updatedAt: "",
			},
		],
		favorite: false,
		archived: false,
		createdAt: "",
		updatedAt: "",
	};

	return { ...base, ...patch };
}

const folders = [
	{ id: "f1", name: "Финансы", categoryId: "c1" },
	{ id: "f2", name: "Бонусы", categoryId: "c1", parentId: "f1" },
] as ComponentProps<typeof SearchResults>["folders"];
const categories = [{ id: "c1", name: "Бинды игроков" }] as ComponentProps<
	typeof SearchResults
>["categories"];

function renderResults(
	props: Partial<ComponentProps<typeof SearchResults>> = {},
) {
	const handlers = {
		onActiveIndexChange: vi.fn(),
		onOpen: vi.fn(),
	};

	render(
		<div role="listbox">
			<SearchResults
				results={[result()]}
				query="бонус"
				language="ru"
				categories={categories}
				folders={folders}
				activeIndex={0}
				hasNavigationResults={false}
				{...handlers}
				{...props}
			/>
		</div>,
	);

	return handlers;
}

describe("Highlight", () => {
	it("marks every query word, longest first, ignoring case", () => {
		const { container } = render(
			<Highlight text="Bonus for bonuses" query="bonus  BONUSES" />,
		);

		expect(
			Array.from(container.querySelectorAll("mark")).map((m) => m.textContent),
		).toEqual(["Bonus", "bonuses"]);
		expect(container.textContent).toBe("Bonus for bonuses");
	});

	it("treats regular-expression characters in the query as text", () => {
		const { container } = render(
			<Highlight text="1+1 (EUR)" query="(EUR) 1+1" />,
		);

		expect(
			Array.from(container.querySelectorAll("mark")).map((m) => m.textContent),
		).toEqual(["1+1", "(EUR)"]);
	});
});

describe("SearchResults", () => {
	it("asks for a query and reports when nothing matched", () => {
		renderResults({ query: " " });
		expect(screen.getByText(/Введите команду/)).toBeTruthy();
		cleanup();

		renderResults({ results: [], query: " депозит " });
		expect(
			screen.getByText("Ничего не найдено по запросу «депозит»."),
		).toBeTruthy();
		cleanup();

		const { container } = render(
			<SearchResults
				results={[]}
				query="x"
				language="ru"
				categories={[]}
				folders={[]}
				activeIndex={0}
				hasNavigationResults
				onActiveIndexChange={vi.fn()}
				onOpen={vi.fn()}
			/>,
		);
		expect(container.innerHTML).toBe("");
	});

	it("shows the title in the chosen language with its category and folder path", () => {
		renderResults();

		const option = screen.getByRole("option", {
			name: "Приветственный бонус, Бинды игроков / Финансы / Бонусы, ru",
		});
		expect(option.getAttribute("aria-selected")).toBe("true");
		expect(option.querySelectorAll("mark")).toHaveLength(2);
	});

	it("labels project emails and bonuses by kind and project", () => {
		renderResults({
			results: [
				result({ id: "e1", resultKind: "email", projectName: "Vavada" }),
				result({ id: "p1", resultKind: "bonus", projectName: "Bet Star" }),
			],
			language: "de",
			activeIndex: 1,
		});

		const [email, bonus] = screen.getAllByRole("option");
		expect(email?.getAttribute("aria-label")).toBe(
			"Приветственный бонус, Почты · Vavada, ru",
		);
		expect(email?.getAttribute("aria-selected")).toBe("false");
		expect(bonus?.getAttribute("aria-label")).toBe(
			"Приветственный бонус, Бонусы · Bet Star, ru",
		);
	});

	it("opens on click and tracks the hovered row", () => {
		const handlers = renderResults({
			results: [result(), result({ id: "b2" })],
		});
		const [, second] = screen.getAllByRole("option");

		fireEvent.mouseEnter(second as HTMLElement);
		fireEvent.click(second as HTMLElement);

		expect(handlers.onActiveIndexChange).toHaveBeenCalledWith(1);
		expect(handlers.onOpen).toHaveBeenCalledWith(
			expect.objectContaining({ id: "b2" }),
		);
	});
});
