// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { previousOption, VipIdentityDialog } from "./VipIdentityDialog";

afterEach(cleanup);

const options = [
	{ id: null, name: "Основное имя" },
	{ id: "42", name: "Анна" },
	{ id: 7, name: "Мария" },
];

describe("previousOption", () => {
	it("matches by saved id, then by name", () => {
		expect(previousOption(options, { conversationId: 1, profileId: 7 })).toBe(
			7,
		);
		expect(
			previousOption(options, { conversationId: 1, profileId: null }),
		).toBeNull();
		expect(previousOption(options, { conversationId: 1, name: " анна " })).toBe(
			"42",
		);
		expect(
			previousOption(options, { conversationId: 1, profileId: 99 }),
		).toBeUndefined();
		expect(
			previousOption(options, { conversationId: 1, name: "Ольга" }),
		).toBeUndefined();
		expect(previousOption(options, undefined)).toBeUndefined();
	});
});

function renderDialog(previous?: { conversationId: number; name?: string }) {
	render(
		<QueryClientProvider client={new QueryClient()}>
			<VipIdentityDialog
				conversationId={21}
				profiles={[
					{ id: "42", name: "Анна", teamId: 7 },
					{ id: "43", name: "Мария", teamId: 7 },
				]}
				primaryProfile={{ name: "Основное имя" }}
				previous={previous}
				onClose={vi.fn()}
			/>
		</QueryClientProvider>,
	);
}

describe("VipIdentityDialog", () => {
	it("preselects and marks the profile the client already knows", () => {
		renderDialog({ conversationId: 18, name: "Анна" });
		expect(
			screen.getByText("В чате #18 игрок общался с вами как «Анна»."),
		).toBeTruthy();
		expect(screen.getByText("Игрок знает вас так")).toBeTruthy();
		const radios = screen.getAllByRole("radio") as HTMLInputElement[];
		expect(radios.map((radio) => radio.checked)).toEqual([false, true, false]);
	});

	it("says when the earlier name is no longer a profile and selects nothing", () => {
		renderDialog({ conversationId: 18, name: "Ольга" });
		expect(
			screen.getByText(/как «Ольга»\. Такого профиля сейчас нет в списке\./),
		).toBeTruthy();
		expect(
			(screen.getAllByRole("radio") as HTMLInputElement[]).some(
				(radio) => radio.checked,
			),
		).toBe(false);
	});

	it("selects a profile with digit keys", () => {
		renderDialog();
		const radios = screen.getAllByRole("radio") as HTMLInputElement[];
		fireEvent.keyDown(radios[0], { code: "Digit3", key: "3" });
		expect(radios[2].checked).toBe(true);
	});
});
