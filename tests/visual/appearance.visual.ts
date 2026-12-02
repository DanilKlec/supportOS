import { expect, test } from "./fixture";

test.use({ seedAppearance: false, colorScheme: "light" });

test("first visit, custom appearance and reset use the same workspace settings", async ({ page }) => {
	await page.goto("/settings#appearance");
	const root = page.locator("html");
	const silver = page.getByRole("button", { name: "Серебристый", exact: true });
	await expect(silver).toHaveCSS("border-top-color", "rgb(196, 196, 203)");
	await expect(page.getByRole("button", { name: "Шампань", exact: true })).toHaveCount(0);
	await expect(root).toHaveAttribute("data-density", "compact");
	await expect(root).toHaveAttribute("data-theme-mode", "dark");
	await expect(root).toHaveAttribute("data-radius", "rounded");
	await expect(root).toHaveAttribute("data-palette", "glass");
	await expect(root).toHaveCSS("--color-background", "#101014");
	await expect(root).toHaveCSS("--color-foreground", "#fafafc");
	await expect(root).toHaveCSS("--color-muted", "#cccdd5");
	await expect(root).toHaveCSS("--workspace-glow", "#9799a6");
	await expect(page.getByRole("button", { name: /^Графитовое стекло/ })).toBeVisible();
	await expect(page.locator(".account-page")).toHaveCSS("background-image", /radial-gradient/);
	await expect(root).toHaveCSS("font-size", "14px");

	await page.getByRole("button", { name: /^Светлая/ }).click();
	await expect(root).toHaveCSS("--color-background", "#eeeeef");
	await expect(root).toHaveCSS("--workspace-glow", "#585861");
	await expect(root).toHaveCSS("--color-accent", "#55555e");
	await page.getByRole("button", { name: /^Тёмная/ }).click();

	await page.getByRole("button", { name: "Комфортная", exact: true }).click();
	await page.getByRole("button", { name: /^Графитовый/ }).click();
	await page.getByRole("button", { name: "Изумрудный", exact: true }).click();
	await page.reload();
	await expect(root).toHaveAttribute("data-palette", "slate");
	await expect(root).toHaveAttribute("data-density", "comfortable");
	await expect(page.getByRole("button", { name: "Изумрудный", exact: true }))
		.toHaveCSS("border-top-color", "rgb(16, 185, 129)");
	await page.getByRole("button", { name: "Сбросить", exact: true }).click();
	await expect(silver).toHaveCSS("border-top-color", "rgb(196, 196, 203)");
	await expect(root).toHaveAttribute("data-palette", "glass");
	await expect(root).toHaveCSS("--color-background", "#101014");
	await expect(root).toHaveAttribute("data-density", "compact");
});
