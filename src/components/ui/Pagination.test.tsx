// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Pagination, pageSlots } from "./Pagination";

afterEach(cleanup);

it("keeps the first and last page and folds the middle into gaps", () => {
	expect(pageSlots(1, 3)).toEqual([1, 2, 3]);
	expect(pageSlots(1, 20)).toEqual([1, 2, 3, 4, 5, "gap-end", 20]);
	expect(pageSlots(10, 20)).toEqual([1, "gap-start", 9, 10, 11, "gap-end", 20]);
	expect(pageSlots(20, 20)).toEqual([1, "gap-start", 16, 17, 18, 19, 20]);
	expect(pageSlots(2, 3, true)).toEqual([1, 2, 3, "more"]);
});

it("shows the range, the page count and jumps to a page", () => {
	const change = vi.fn();
	render(
		<Pagination
			label="Страницы"
			page={1}
			pageSize={30}
			total={68}
			onPageChange={change}
		/>,
	);
	expect(screen.getByText("1–30 из 68")).toBeTruthy();
	expect(screen.getByText("Страница 1 из 3")).toBeTruthy();
	expect(
		screen
			.getByRole("button", { name: "Страница 1" })
			.getAttribute("aria-current"),
	).toBe("page");
	expect(
		(
			screen.getByRole("button", {
				name: "Предыдущая страница",
			}) as HTMLButtonElement
		).disabled,
	).toBe(true);
	fireEvent.click(screen.getByRole("button", { name: "Страница 3" }));
	expect(change).toHaveBeenCalledWith(3);
	fireEvent.click(screen.getByRole("button", { name: "Следующая страница" }));
	expect(change).toHaveBeenCalledWith(2);
});

it("changes the page size", () => {
	const size = vi.fn();
	render(
		<Pagination
			label="Страницы"
			page={2}
			pageSize={30}
			total={68}
			pageSizeOptions={[30, 50, 100]}
			onPageSizeChange={size}
			onPageChange={vi.fn()}
		/>,
	);
	expect(screen.getByText("31–60 из 68")).toBeTruthy();
	fireEvent.change(screen.getByLabelText("Показывать по"), {
		target: { value: "100" },
	});
	expect(size).toHaveBeenCalledWith(100);
});

it("lists the pages seen so far when only the next page is known", () => {
	const change = vi.fn();
	render(
		<Pagination
			label="Страницы"
			page={2}
			pageSize={25}
			itemCount={25}
			hasMore
			onPageChange={change}
		/>,
	);
	expect(screen.getByText("Записи 26–50")).toBeTruthy();
	expect(screen.getByText("Страница 2")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Страница 3" }));
	expect(change).toHaveBeenCalledWith(3);
	fireEvent.click(screen.getByRole("button", { name: "Страница 1" }));
	expect(change).toHaveBeenCalledWith(1);
});

it("hides the page controls when everything fits on one page", () => {
	render(
		<Pagination
			label="Страницы"
			page={1}
			pageSize={30}
			total={12}
			onPageChange={vi.fn()}
		/>,
	);
	expect(screen.getByText("1–12 из 12")).toBeTruthy();
	expect(screen.queryByRole("navigation")).toBeNull();
});
