import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

const { showActionToast, showErrorToast } = vi.hoisted(() => ({
	showActionToast: vi.fn(),
	showErrorToast: vi.fn(),
}));

vi.mock("./error-toasts", () => ({ showActionToast, showErrorToast }));

import { createActionMutationCache } from "./mutation-feedback";

const cache = createActionMutationCache();
const client = new QueryClient({ mutationCache: cache });
beforeEach(() => {
	cache.clear();
	vi.clearAllMocks();
});

it("reports success and a rejected action centrally", async () => {
	await cache
		.build(client, { mutationFn: async () => ({ ok: true }) })
		.execute(undefined);
	expect(showActionToast).toHaveBeenCalledWith("Готово");
	await expect(
		cache
			.build(client, {
				mutationFn: async () => {
					throw new Error("Не удалось сохранить");
				},
			})
			.execute(undefined),
	).rejects.toThrow("Не удалось сохранить");
	expect(showErrorToast).toHaveBeenCalledWith("Не удалось сохранить");
});

it("does not present a rejected invitation as success", async () => {
	await cache
		.build(client, {
			mutationFn: async () => ({
				invited: false,
				warning: "Письмо не отправлено",
			}),
		})
		.execute(undefined);
	expect(showActionToast).toHaveBeenCalledExactlyOnceWith(
		"Письмо не отправлено",
		"error",
	);
});

it("supports a specific confirmation and silent background actions", async () => {
	await cache
		.build(client, {
			mutationFn: async () => ({ ok: true }),
			meta: { actionFeedback: { success: "Сохранено" } },
		})
		.execute(undefined);
	await cache
		.build(client, {
			mutationFn: async () => ({ ok: true }),
			meta: { actionFeedback: false },
		})
		.execute(undefined);
	await cache
		.build(client, {
			mutationFn: async () => ({ ok: true }),
			meta: { actionFeedback: "error" },
		})
		.execute(undefined);
	expect(showActionToast).toHaveBeenCalledExactlyOnceWith("Сохранено");
});
